<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ActivityLog;
use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\LedgerEntry;
use App\Models\Product;
use App\Models\Purchase;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\StockOpname;
use App\Models\User;
use App\Models\WarehouseMovement;
use App\Services\AuditLogService;
use App\Services\BackupService;
use App\Services\PermissionRegistry;
use Database\Seeders\DefaultDataSeeder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

class SettingController extends Controller
{
    public function __construct(private readonly AuditLogService $auditLog) {}

    public function index(): JsonResponse
    {
        return response()->json([
            'settings' => Setting::allAsMap(),
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'cafe_name' => ['sometimes', 'string', 'max:120'],
            'cafe_subtitle' => ['sometimes', 'string', 'max:150'],
            'cafe_address' => ['sometimes', 'string', 'max:250'],
            'cafe_phone' => ['sometimes', 'string', 'max:60'],
            'receipt_footer' => ['sometimes', 'nullable', 'string', 'max:300'],
            'wifi_username' => ['sometimes', 'nullable', 'string', 'max:100'],
            'wifi_password' => ['sometimes', 'nullable', 'string', 'max:100'],
            'printer_mode' => ['sometimes', 'in:bluetooth_escpos,browser_print'],
            'auto_print' => ['sometimes', 'boolean'],
            'pb1_enabled' => ['sometimes', 'boolean'],
            'pb1_rate' => ['sometimes', 'numeric', 'min:0', 'max:50'],
            'default_drawer_float' => ['sometimes', 'numeric', 'min:0'],
            'default_hpp_buffer_pct' => ['sometimes', 'numeric', 'min:0', 'max:100'],
        ]);

        $old = Setting::allAsMap();
        foreach ($validated as $key => $value) {
            Setting::setValue($key, $value);
        }
        $new = Setting::allAsMap();

        $this->auditLog->record($request->user(), 'update_settings', 'setting', null, $old, $new);

        return response()->json([
            'message' => 'Pengaturan sistem berhasil disimpan.',
            'settings' => $new,
        ]);
    }

    public function permissionsMeta(Request $request): JsonResponse
    {
        $actor = $request->user();
        $isSuper = $actor->role === User::ROLE_SUPERADMIN;

        return response()->json(PermissionRegistry::metaPayload($isSuper));
    }

    public function usersIndex(Request $request): JsonResponse
    {
        $users = User::orderBy('id')->get()->map(fn (User $u) => $this->formatUserRow($u));

        return response()->json(['users' => $users]);
    }

    private function roleRank(string $role): int
    {
        return match ($role) {
            User::ROLE_KASIR => 1,
            User::ROLE_SPV => 2,
            User::ROLE_OWNER => 3,
            User::ROLE_SUPERADMIN => 4,
            default => 0,
        };
    }

    private function allowedSubordinateRolesFor(User $actor): array
    {
        if ($actor->role === User::ROLE_SUPERADMIN) {
            return [User::ROLE_SUPERADMIN, User::ROLE_OWNER, User::ROLE_SPV, User::ROLE_KASIR];
        }

        $actorRank = $this->roleRank($actor->role);

        return array_values(array_filter(
            [User::ROLE_OWNER, User::ROLE_SPV, User::ROLE_KASIR],
            fn (string $role) => $this->roleRank($role) < $actorRank
        ));
    }

    public function usersStore(Request $request): JsonResponse
    {
        $actor = $request->user();
        $allowedRolesList = $this->allowedSubordinateRolesFor($actor);

        if (empty($allowedRolesList)) {
            return response()->json([
                'message' => 'Peran Anda tidak diizinkan membuat akun pengguna baru.',
            ], 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'unique:users,email'],
            'password' => ['required', 'string', 'min:6'],
            'role' => ['required', 'in:' . implode(',', $allowedRolesList)],
            'void_pin' => ['nullable', 'regex:/^\d{4,6}$/'],
            'is_active' => ['boolean'],
        ]);

        if ($actor->role !== User::ROLE_SUPERADMIN) {
            $presetPermissions = PermissionRegistry::defaultPermissionsForRole($validated['role']);
            $disallowed = array_values(array_diff($presetPermissions, $actor->effectivePermissions()));
            if (! empty($disallowed)) {
                return response()->json([
                    'message' => 'Anda tidak dapat membuat akun dengan peran yang memiliki hak akses di atas wewenang Anda.',
                    'disallowed_permissions' => $disallowed,
                ], 403);
            }

            if (! empty($validated['void_pin']) && ! $actor->hasPermission('special.authorize_void')) {
                return response()->json([
                    'message' => 'Anda tidak memiliki wewenang untuk menetapkan PIN Void.',
                ], 403);
            }
        }

        $user = User::create([
            'name' => $validated['name'],
            'email' => $validated['email'],
            'password' => Hash::make($validated['password']),
            'role' => $validated['role'],
            'void_pin_hash' => ! empty($validated['void_pin']) ? Hash::make($validated['void_pin']) : null,
            'is_active' => $request->boolean('is_active', true),
        ]);

        $this->auditLog->record($actor, 'create_user', 'user', $user->id, null, [
            'name' => $user->name,
            'email' => $user->email,
            'role' => $user->role,
        ]);

        return response()->json([
            'message' => "Pengguna {$user->name} ditambahkan.",
            'user' => $this->formatUserRow($user),
        ], 201);
    }

    public function usersUpdate(Request $request, User $user): JsonResponse
    {
        $actor = $request->user();
        $isSelf = $actor->id === $user->id;

        if ($actor->role !== User::ROLE_SUPERADMIN && ! $isSelf && $this->roleRank($user->role) >= $this->roleRank($actor->role)) {
            return response()->json(['message' => 'Anda tidak dapat mengubah akun dengan level peran setara atau lebih tinggi.'], 403);
        }

        $allowedRolesList = $actor->role === User::ROLE_SUPERADMIN
            ? [User::ROLE_SUPERADMIN, User::ROLE_OWNER, User::ROLE_SPV, User::ROLE_KASIR]
            : ($isSelf ? [$user->role] : $this->allowedSubordinateRolesFor($actor));

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'unique:users,email,' . $user->id],
            'password' => ['nullable', 'string', 'min:6'],
            'role' => ['required', 'in:' . implode(',', $allowedRolesList)],
            'is_active' => ['boolean'],
        ]);

        if ($isSelf && $request->has('is_active') && ! $request->boolean('is_active')) {
            return response()->json(['message' => 'Tidak dapat menonaktifkan akun yang sedang digunakan.'], 422);
        }

        if ($actor->role !== User::ROLE_SUPERADMIN && ! $isSelf && ! $user->hasCustomPermissions()) {
            $presetPermissions = PermissionRegistry::defaultPermissionsForRole($validated['role']);
            $disallowed = array_values(array_diff($presetPermissions, $actor->effectivePermissions()));
            if (! empty($disallowed)) {
                return response()->json([
                    'message' => 'Anda tidak dapat menetapkan peran yang memiliki hak akses di atas wewenang Anda.',
                    'disallowed_permissions' => $disallowed,
                ], 403);
            }
        }

        $old = ['name' => $user->name, 'role' => $user->role, 'is_active' => $user->is_active];
        $user->name = $validated['name'];
        $user->email = $validated['email'];
        $user->role = $validated['role'];
        $user->is_active = $request->boolean('is_active', $user->is_active);
        if (! empty($validated['password'])) {
            $user->password = Hash::make($validated['password']);
        }
        $user->save();

        $this->auditLog->record($actor, 'update_user', 'user', $user->id, $old, [
            'name' => $user->name,
            'role' => $user->role,
            'is_active' => $user->is_active,
        ]);

        return response()->json([
            'message' => "Pengguna {$user->name} diperbarui.",
            'user' => $this->formatUserRow($user),
        ]);
    }

    public function usersUpdatePermissions(Request $request, User $user): JsonResponse
    {
        $actor = $request->user();

        if ($user->role === User::ROLE_SUPERADMIN) {
            return response()->json([
                'message' => 'Akses akun Superadmin selalu terkunci penuh (Full Access) dan tidak dapat diubah.',
            ], 422);
        }

        if ($actor->role !== User::ROLE_SUPERADMIN && $this->roleRank($user->role) >= $this->roleRank($actor->role)) {
            return response()->json([
                'message' => 'Anda tidak diizinkan mengubah hak akses akun dengan level peran setara atau lebih tinggi.',
            ], 403);
        }

        $validated = $request->validate([
            'permissions' => ['present', 'array'],
            'permissions.*' => ['string'],
        ]);

        $normalized = PermissionRegistry::normalize($validated['permissions']);

        // Non-superadmin cannot grant permissions they do not possess themselves
        if ($actor->role !== User::ROLE_SUPERADMIN) {
            $actorPermissions = $actor->effectivePermissions();
            $disallowed = array_values(array_diff($normalized, $actorPermissions));
            if (! empty($disallowed)) {
                return response()->json([
                    'message' => 'Anda tidak dapat memberikan hak akses yang tidak Anda miliki.',
                    'disallowed_permissions' => $disallowed,
                ], 403);
            }
        }

        $oldEffective = $user->effectivePermissions();
        $oldCustom = $user->permissions;

        $user->permissions = $normalized;
        $user->save();

        $this->auditLog->record($actor, 'update_user_permissions', 'user', $user->id, [
            'had_custom' => is_array($oldCustom),
            'permissions_count' => count($oldEffective),
            'permissions' => $oldEffective,
        ], [
            'target_user' => $user->name,
            'permissions_count' => count($normalized),
            'permissions' => $normalized,
        ]);

        return response()->json([
            'message' => "Hak akses modul untuk {$user->name} berhasil disimpan.",
            'user' => $this->formatUserRow($user),
        ]);
    }

    public function usersDestroy(Request $request, User $user): JsonResponse
    {
        $actor = $request->user();
        if ($actor->id === $user->id) {
            return response()->json(['message' => 'Tidak dapat menghapus akun yang sedang digunakan.'], 422);
        }

        if ($actor->role !== User::ROLE_SUPERADMIN && $this->roleRank($user->role) >= $this->roleRank($actor->role)) {
            return response()->json(['message' => 'Anda tidak dapat menghapus akun dengan level peran setara atau lebih tinggi.'], 403);
        }

        $hasHistory = Shift::where('user_id', $user->id)->exists()
            || Sale::where('user_id', $user->id)->exists()
            || Purchase::where('user_id', $user->id)->exists()
            || CashBankTransaction::where('user_id', $user->id)->exists()
            || WarehouseMovement::where('user_id', $user->id)->exists()
            || StockOpname::where('user_id', $user->id)->exists();

        if ($hasHistory) {
            return response()->json([
                'message' => 'Pengguna sudah memiliki riwayat transaksi/shift dan tidak dapat dihapus. Nonaktifkan akun melalui Edit.',
            ], 422);
        }

        $name = $user->name;
        $userId = $user->id;
        $user->tokens()->delete();
        $user->delete();

        $this->auditLog->record($actor, 'delete_user', 'user', $userId, ['name' => $name], null);

        return response()->json(['message' => "Pengguna {$name} berhasil dihapus."]);
    }

    public function updateVoidPin(Request $request, User $user): JsonResponse
    {
        $actor = $request->user();
        $isSelf = $actor->id === $user->id;

        if ($actor->role !== User::ROLE_SUPERADMIN) {
            if (! $isSelf && $this->roleRank($user->role) >= $this->roleRank($actor->role)) {
                return response()->json([
                    'message' => 'Tidak diizinkan mengubah PIN Void akun dengan level peran setara atau lebih tinggi.',
                ], 403);
            }

            if (! $actor->hasPermission('special.authorize_void')) {
                return response()->json([
                    'message' => 'Anda tidak memiliki wewenang Otorisasi Void untuk mengubah PIN Void.',
                ], 403);
            }
        }

        if (! $user->hasPermission('special.authorize_void')) {
            return response()->json(['message' => 'Pengguna ini tidak memiliki akses Otorisasi Void. Aktifkan melalui tombol Akses terlebih dahulu.'], 422);
        }

        $validated = $request->validate([
            'void_pin' => ['required', 'regex:/^\d{4,6}$/'],
        ], [
            'void_pin.regex' => 'PIN Void harus 4 sampai 6 digit angka.',
        ]);

        $user->void_pin_hash = Hash::make($validated['void_pin']);
        $user->save();

        $this->auditLog->record($actor, 'update_void_pin', 'user', $user->id, null, [
            'target_user' => $user->name,
            'role' => $user->role,
            'ip' => $request->ip(),
        ]);

        return response()->json(['message' => "PIN Void untuk {$user->name} berhasil diperbarui."]);
    }

    private function formatUserRow(User $u): array
    {
        return [
            'id' => $u->id,
            'name' => $u->name,
            'email' => $u->email,
            'role' => $u->role,
            'is_active' => $u->is_active,
            'has_void_pin' => ! empty($u->void_pin_hash),
            'can_authorize_void' => $u->hasPermission('special.authorize_void'),
            'has_custom_permissions' => $u->hasCustomPermissions(),
            'permissions' => $u->effectivePermissions(),
        ];
    }

    public function activityLogs(Request $request): JsonResponse
    {
        $perPage = max(10, min(100, (int) $request->query('per_page', 30)));
        $query = ActivityLog::with('user')->latest('created_at')->latest('id');

        if ($userId = $request->query('user_id')) {
            if ($userId !== 'all') {
                $query->where('user_id', (int) $userId);
            }
        }

        if ($action = trim((string) $request->query('action', ''))) {
            if ($action !== 'all') {
                $query->where('action', $action);
            }
        }

        if ($startDate = $request->query('start_date')) {
            $start = \Carbon\Carbon::parse($startDate, config('app.timezone'))->startOfDay();
            $query->where('created_at', '>=', $start);
        }

        if ($endDate = $request->query('end_date')) {
            $end = \Carbon\Carbon::parse($endDate, config('app.timezone'))->endOfDay();
            $query->where('created_at', '<=', $end);
        }

        if ($search = trim((string) $request->query('search', ''))) {
            $query->where(function ($q) use ($search) {
                $q->where('action', 'like', "%{$search}%")
                    ->orWhere('subject_type', 'like', "%{$search}%")
                    ->orWhere('old_values_json', 'like', "%{$search}%")
                    ->orWhere('new_values_json', 'like', "%{$search}%")
                    ->orWhereHas('user', fn ($uq) => $uq->where('name', 'like', "%{$search}%"));
            });
        }

        $paginator = $query->paginate($perPage);

        $logs = collect($paginator->items())->map(fn (ActivityLog $l) => [
            'id' => $l->id,
            'user_id' => $l->user_id,
            'user_name' => $l->user?->name ?? 'Sistem',
            'user_role' => $l->user?->role,
            'action' => $l->action,
            'subject_type' => $l->subject_type,
            'subject_id' => $l->subject_id,
            'old_values' => $l->old_values_json,
            'new_values' => $l->new_values_json,
            'created_at' => $l->created_at?->toIso8601String(),
        ])->values();

        return response()->json([
            'logs' => $logs,
            'pagination' => [
                'current_page' => $paginator->currentPage(),
                'last_page' => $paginator->lastPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'from' => $paginator->firstItem() ?? 0,
                'to' => $paginator->lastItem() ?? 0,
            ],
            'filters' => [
                'users' => User::orderBy('name')->get(['id', 'name', 'role']),
                'actions' => ActivityLog::query()->distinct()->orderBy('action')->pluck('action'),
            ],
        ]);
    }

    public function backup(Request $request, BackupService $backups): JsonResponse
    {
        $payload = $backups->export();

        $this->auditLog->record($request->user(), 'system_backup_export', 'system', null, null, [
            'exported_at' => $payload['exported_at'] ?? null,
            'ip' => $request->ip(),
        ]);

        return response()->json($payload, 200, [
            'Cache-Control' => 'no-store, no-cache, must-revalidate, private',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function savedBackups(BackupService $backups): JsonResponse
    {
        return response()->json([
            'backups' => $backups->listSavedBackups(),
            'schedule' => 'Otomatis setiap hari pukul 02:00 (retensi 14 hari)',
        ]);
    }

    public function runServerBackup(Request $request, BackupService $backups): JsonResponse
    {
        $result = $backups->saveToDisk(14);

        $this->auditLog->record($request->user(), 'system_backup_snapshot', 'system', null, null, [
            'filename' => $result['filename'],
            'size_bytes' => $result['size_bytes'],
            'pruned' => $result['pruned'],
        ]);

        return response()->json([
            'message' => "Snapshot backup {$result['filename']} berhasil disimpan di server.",
            'snapshot' => $result,
            'backups' => $backups->listSavedBackups(),
        ], 201);
    }

    public function downloadSavedBackup(Request $request, string $filename): StreamedResponse|JsonResponse
    {
        $safe = basename($filename);
        if ($safe !== $filename || ! preg_match('/^[A-Za-z0-9._-]+\.json$/', $safe)) {
            return response()->json(['message' => 'Nama file backup tidak valid.'], 422);
        }

        $path = BackupService::BACKUP_DIR . '/' . $safe;
        $storage = Storage::disk('local');
        if (! $storage->exists($path)) {
            return response()->json(['message' => 'File backup tidak ditemukan.'], 404);
        }

        $this->auditLog->record($request->user(), 'system_backup_download', 'system', null, null, [
            'filename' => $safe,
            'ip' => $request->ip(),
        ]);

        return $storage->download($path, $safe, [
            'Content-Type' => 'application/json; charset=UTF-8',
            'Cache-Control' => 'no-store, no-cache, must-revalidate, private',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function restore(Request $request, BackupService $backups): JsonResponse
    {
        if ($request->hasFile('file')) {
            $request->validate([
                'file' => ['required', 'file', 'mimes:json,txt', 'max:51200'],
            ], [
                'file.mimes' => 'File backup harus berformat JSON.',
            ]);

            $raw = file_get_contents($request->file('file')->getRealPath());
            $payload = json_decode((string) $raw, true);
            if (! is_array($payload)) {
                return response()->json([
                    'message' => 'File JSON backup rusak atau tidak dapat dibaca.',
                ], 422);
            }
        } else {
            $payload = $request->all();
        }

        $actor = $request->user();
        $actorId = $actor?->id;
        $currentToken = $actor?->currentAccessToken();
        $preserveTokenId = $currentToken && property_exists($currentToken, 'id') ? (int) $currentToken->id : null;

        $counts = $backups->restore($payload, $preserveTokenId);

        $actorAfterRestore = $actorId ? User::find($actorId) : null;
        $this->auditLog->record($actorAfterRestore, 'system_restore', 'system', null, null, [
            'exported_at' => $payload['exported_at'] ?? null,
            'restored_counts' => $counts,
            'ip' => $request->ip(),
        ]);

        return response()->json([
            'message' => 'Data sistem berhasil di-restore dari backup JSON.',
            'restored_counts' => $counts,
            'total_rows' => array_sum($counts),
        ]);
    }

    public function resetSystem(Request $request): JsonResponse
    {
        if (app()->environment('production') && ! filter_var(env('ALLOW_SYSTEM_RESET', false), FILTER_VALIDATE_BOOLEAN)) {
            return response()->json([
                'message' => 'Reset sistem dinonaktifkan di lingkungan produksi demi keamanan data.',
            ], 403);
        }

        $validated = $request->validate([
            'current_password' => ['required', 'string'],
        ], [
            'current_password.required' => 'Konfirmasi kata sandi Superadmin wajib diisi sebelum mereset sistem.',
        ]);

        $actor = $request->user();
        if (! $actor || ! Hash::check($validated['current_password'], $actor->password)) {
            return response()->json([
                'message' => 'Kata sandi konfirmasi tidak cocok. Reset sistem dibatalkan.',
            ], 422);
        }

        DB::transaction(function () {
            LedgerEntry::query()->delete();
            WarehouseMovement::query()->delete();
            DB::table('stock_opname_items')->delete();
            StockOpname::query()->delete();
            DB::table('purchase_items')->delete();
            Purchase::query()->delete();
            DB::table('sale_items')->delete();
            Sale::query()->delete();
            Shift::query()->delete();
            CashBankTransaction::query()->delete();
        });

        app(DefaultDataSeeder::class)->run(false);

        $this->auditLog->record($actor, 'system_reset', 'system', null, null, [
            'message' => 'Reset data operasional ke kondisi awal seeder (kredensial pengguna dipertahankan)',
            'ip' => $request->ip(),
        ]);

        return response()->json(['message' => 'Data sistem berhasil di-reset ke kondisi default (akun & kata sandi tetap dipertahankan).']);
    }
}
