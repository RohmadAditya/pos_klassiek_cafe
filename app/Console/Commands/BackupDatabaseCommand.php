<?php

namespace App\Console\Commands;

use App\Services\BackupService;
use Illuminate\Console\Command;

class BackupDatabaseCommand extends Command
{
    protected $signature = 'klassiek:backup {--keep=14 : Jumlah hari retensi file backup}';

    protected $description = 'Simpan backup JSON penuh seluruh tabel bisnis Klassiek POS ke penyimpanan server.';

    public function handle(BackupService $backups): int
    {
        $keep = max(1, (int) $this->option('keep'));
        $result = $backups->saveToDisk($keep);

        $kb = number_format($result['size_bytes'] / 1024, 1);
        $this->info("Backup tersimpan: {$result['path']} ({$kb} KB). File lama dihapus: {$result['pruned']}.");

        return self::SUCCESS;
    }
}
