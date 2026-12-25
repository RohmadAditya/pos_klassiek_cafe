<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            DB::statement('ALTER TABLE `shifts` MODIFY `opened_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
        } else {
            Schema::table('shifts', function (Blueprint $table) {
                $table->timestamp('opened_at')->useCurrent()->change();
            });
        }

        // Pulihkan jam buka historis yang sebelumnya tertimpa oleh ON UPDATE CURRENT_TIMESTAMP
        DB::table('shifts')
            ->whereNotNull('closed_at')
            ->whereNotNull('created_at')
            ->whereColumn('opened_at', '=', 'closed_at')
            ->whereColumn('created_at', '<', 'closed_at')
            ->update([
                'opened_at' => DB::raw('created_at'),
            ]);
    }

    public function down(): void
    {
        if (in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            DB::statement('ALTER TABLE `shifts` MODIFY `opened_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
        }
    }
};
