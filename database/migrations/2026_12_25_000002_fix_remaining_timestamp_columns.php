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
            DB::statement('ALTER TABLE `cash_bank_transactions` MODIFY `trx_date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
            DB::statement('ALTER TABLE `purchases` MODIFY `purchase_date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
            DB::statement('ALTER TABLE `ledger_entries` MODIFY `entry_date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
        } else {
            Schema::table('cash_bank_transactions', function (Blueprint $table) {
                $table->timestamp('trx_date')->useCurrent()->change();
            });
            Schema::table('purchases', function (Blueprint $table) {
                $table->timestamp('purchase_date')->useCurrent()->change();
            });
            Schema::table('ledger_entries', function (Blueprint $table) {
                $table->timestamp('entry_date')->useCurrent()->change();
            });
        }
    }

    public function down(): void
    {
        if (in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            DB::statement('ALTER TABLE `cash_bank_transactions` MODIFY `trx_date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
            DB::statement('ALTER TABLE `purchases` MODIFY `purchase_date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
            DB::statement('ALTER TABLE `ledger_entries` MODIFY `entry_date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
        }
    }
};
