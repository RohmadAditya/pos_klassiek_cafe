<?php

namespace App\Services;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

class BackupService
{
    public const APP_ID = 'klassiek-pos';
    public const FORMAT_VERSION = 2;
    public const BACKUP_DIR = 'backups';

    /**
     * All business tables in parent -> child dependency order.
     * Ephemeral framework tables (sessions, cache, jobs, tokens) are excluded.
     *
     * @var string[]
     */
    public const TABLES = [
        'users',
        'settings',
        'categories',
        'products',
        'product_addons',
        'raw_materials',
        'recipe_items',
        'promos',
        'suppliers',
        'chart_of_accounts',
        'cash_bank_accounts',
        'payment_methods',
        'shifts',
        'sales',
        'sale_items',
        'purchases',
        'purchase_items',
        'stock_opnames',
        'stock_opname_items',
        'warehouse_movements',
        'cash_bank_transactions',
        'ledger_entries',
        'activity_logs',
    ];

    private function hmacKey(): string
    {
        $appKey = (string) config('app.key', '');
        if (str_starts_with($appKey, 'base64:')) {
            $decoded = base64_decode(substr($appKey, 7), true);
            if ($decoded !== false) {
                $appKey = $decoded;
            }
        }

        return hash_hkdf('sha256', $appKey, 32, 'klassiek-pos-backup-integrity-v2');
    }

    public function computeSignature(array $tables): string
    {
        $encoded = json_encode($tables, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return hash_hmac('sha256', (string) $encoded, $this->hmacKey());
    }

    /**
     * Export a complete snapshot of all business tables.
     */
    public function export(): array
    {
        $tables = [];
        $counts = [];

        foreach (self::TABLES as $table) {
            if (! Schema::hasTable($table)) {
                continue;
            }
            $rows = DB::table($table)->get()->map(function ($row) use ($table) {
                $arr = (array) $row;
                if ($table === 'users') {
                    unset($arr['remember_token']);
                }
                return $arr;
            })->all();
            $tables[$table] = $rows;
            $counts[$table] = count($rows);
        }

        return [
            'app' => self::APP_ID,
            'version' => self::FORMAT_VERSION,
            'exported_at' => now()->toIso8601String(),
            'signature_algo' => 'hmac-sha256',
            'signature' => $this->computeSignature($tables),
            'counts' => $counts,
            'sales_count' => $counts['sales'] ?? 0,
            'purchases_count' => $counts['purchases'] ?? 0,
            'ledger_entries_count' => $counts['ledger_entries'] ?? 0,
            'tables' => $tables,
        ];
    }

    /**
     * Restore a full JSON backup payload atomically.
     *
     * @param  array<string, mixed>  $payload
     * @return array<string, int> Restored row counts per table.
     */
    public function restore(array $payload, ?int $preserveTokenId = null): array
    {
        if (($payload['app'] ?? null) !== self::APP_ID) {
            throw ValidationException::withMessages([
                'backup' => ['File backup tidak valid atau bukan format backup Klassiek POS v2.'],
            ]);
        }

        $incomingTables = $payload['tables'] ?? null;
        if (! is_array($incomingTables) || empty($incomingTables)) {
            throw ValidationException::withMessages([
                'backup' => ['Isi backup tidak memuat data tabel yang dapat di-restore.'],
            ]);
        }

        $providedSig = $payload['signature'] ?? null;
        if (! is_string($providedSig) || $providedSig === '') {
            throw ValidationException::withMessages([
                'backup' => ['File backup tidak memiliki tanda tangan integritas (HMAC). Restore ditolak demi keamanan.'],
            ]);
        }

        $expectedSig = $this->computeSignature($incomingTables);
        if (! hash_equals($expectedSig, $providedSig)) {
            throw ValidationException::withMessages([
                'backup' => ['Verifikasi integritas (HMAC) file backup gagal. File kemungkinan telah dimodifikasi atau berasal dari kunci aplikasi berbeda.'],
            ]);
        }

        // Validate we only touch known business tables that actually exist
        $targetTables = [];
        foreach (self::TABLES as $table) {
            if (array_key_exists($table, $incomingTables) && Schema::hasTable($table)) {
                if (! is_array($incomingTables[$table])) {
                    throw ValidationException::withMessages([
                        'backup' => ["Format data untuk tabel {$table} tidak valid."],
                    ]);
                }
                $targetTables[] = $table;
            }
        }

        if (empty($targetTables)) {
            throw ValidationException::withMessages([
                'backup' => ['Tidak ada tabel yang cocok untuk di-restore.'],
            ]);
        }

        // Ensure restoring users table keeps at least one active superadmin
        if (in_array('users', $targetTables, true)) {
            $hasActiveSuperadmin = false;
            foreach ($incomingTables['users'] as $u) {
                if (is_array($u) && ($u['role'] ?? null) === 'superadmin' && ! empty($u['is_active'])) {
                    $hasActiveSuperadmin = true;
                    break;
                }
            }
            if (! $hasActiveSuperadmin) {
                throw ValidationException::withMessages([
                    'backup' => ['Restore ditolak: tabel users pada backup harus memiliki minimal 1 akun Superadmin aktif.'],
                ]);
            }
        }

        $restoredCounts = [];

        // Disable FK constraints OUTSIDE transaction (required for SQLite PRAGMA foreign_keys = OFF)
        Schema::disableForeignKeyConstraints();

        try {
            DB::transaction(function () use ($targetTables, $incomingTables, &$restoredCounts, $preserveTokenId) {
                // Delete child -> parent (preserve existing activity_logs if incoming is empty)
                foreach (array_reverse($targetTables) as $table) {
                    if ($table === 'activity_logs' && empty($incomingTables['activity_logs'])) {
                        continue;
                    }
                    DB::table($table)->delete();
                }

                // Insert parent -> child
                foreach ($targetTables as $table) {
                    $rows = $incomingTables[$table];
                    $restoredCounts[$table] = 0;

                    if (empty($rows)) {
                        continue;
                    }

                    $columns = array_flip(Schema::getColumnListing($table));
                    $prepared = [];

                    foreach ($rows as $row) {
                        if (! is_array($row)) {
                            continue;
                        }
                        $filtered = array_intersect_key($row, $columns);
                        if (! empty($filtered)) {
                            $prepared[] = $filtered;
                        }
                    }

                    foreach (array_chunk($prepared, 200) as $chunk) {
                        DB::table($table)->insert($chunk);
                    }

                    $restoredCounts[$table] = count($prepared);
                }

                // Revoke Sanctum tokens & sessions when users table is restored to prevent cross-account token confusion
                if (in_array('users', $targetTables, true)) {
                    if (Schema::hasTable('personal_access_tokens')) {
                        $tokenQuery = DB::table('personal_access_tokens');
                        if ($preserveTokenId !== null) {
                            $tokenQuery->where('id', '!=', $preserveTokenId);
                        }
                        $tokenQuery->delete();
                    }
                    if (Schema::hasTable('sessions')) {
                        DB::table('sessions')->delete();
                    }
                }
            });

            $this->syncSequences($targetTables);
        } finally {
            Schema::enableForeignKeyConstraints();
        }

        return $restoredCounts;
    }

    /**
     * Write a full JSON backup file to disk and prune backups older than `$retentionDays`.
     */
    public function saveToDisk(int $retentionDays = 14, string $disk = 'local'): array
    {
        $payload = $this->export();
        $json = json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);

        $filename = 'klassiek-backup-' . now()->format('Y-m-d_His') . '.json';
        $path = self::BACKUP_DIR . '/' . $filename;

        $storage = Storage::disk($disk);
        $storage->put($path, $json);

        $pruned = 0;
        if ($retentionDays > 0) {
            $cutoff = now()->subDays($retentionDays)->getTimestamp();
            foreach ($storage->files(self::BACKUP_DIR) as $file) {
                if (! str_ends_with($file, '.json')) {
                    continue;
                }
                if ($storage->lastModified($file) < $cutoff) {
                    $storage->delete($file);
                    $pruned++;
                }
            }
        }

        return [
            'filename' => $filename,
            'path' => $path,
            'size_bytes' => strlen($json),
            'counts' => $payload['counts'],
            'pruned' => $pruned,
        ];
    }

    /**
     * List saved JSON backups stored on disk, newest first.
     */
    public function listSavedBackups(string $disk = 'local'): array
    {
        $storage = Storage::disk($disk);
        if (! $storage->exists(self::BACKUP_DIR)) {
            return [];
        }

        $items = [];
        foreach ($storage->files(self::BACKUP_DIR) as $file) {
            if (! str_ends_with($file, '.json')) {
                continue;
            }
            $items[] = [
                'filename' => basename($file),
                'path' => $file,
                'size_bytes' => $storage->size($file),
                'created_at' => Carbon::createFromTimestamp($storage->lastModified($file))->toIso8601String(),
            ];
        }

        usort($items, fn (array $a, array $b) => strcmp($b['created_at'], $a['created_at']));

        return array_slice($items, 0, 20);
    }

    /**
     * Keep auto-increment sequences in sync after manual ID inserts on SQLite/PostgreSQL.
     *
     * @param  string[]  $tables
     */
    private function syncSequences(array $tables): void
    {
        $driver = DB::connection()->getDriverName();

        if ($driver === 'sqlite') {
            try {
                if (! Schema::hasTable('sqlite_sequence')) {
                    return;
                }
                foreach ($tables as $table) {
                    if (! Schema::hasColumn($table, 'id')) {
                        continue;
                    }
                    $maxId = (int) (DB::table($table)->max('id') ?? 0);
                    $exists = DB::table('sqlite_sequence')->where('name', $table)->exists();
                    if ($exists) {
                        DB::table('sqlite_sequence')->where('name', $table)->update(['seq' => $maxId]);
                    }
                }
            } catch (\Throwable) {
                // Ignore if sequence table is unavailable
            }
        } elseif ($driver === 'pgsql') {
            foreach ($tables as $table) {
                if (! Schema::hasColumn($table, 'id')) {
                    continue;
                }
                try {
                    DB::statement("SELECT setval(pg_get_serial_sequence('{$table}', 'id'), COALESCE((SELECT MAX(id) FROM \"{$table}\"), 1))");
                } catch (\Throwable) {
                    // Ignore non-serial id tables
                }
            }
        }
    }
}
