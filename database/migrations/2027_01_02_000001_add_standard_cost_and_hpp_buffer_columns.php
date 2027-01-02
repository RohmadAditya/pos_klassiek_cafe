<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('raw_materials', function (Blueprint $table) {
            if (! Schema::hasColumn('raw_materials', 'standard_cost')) {
                $table->decimal('standard_cost', 15, 4)->default(0)->after('last_buy_price');
            }
            $table->decimal('last_buy_price', 15, 4)->default(0)->change();
        });

        // Backfill standard_cost from existing last_buy_price so existing recipes keep their current HPP
        DB::table('raw_materials')
            ->where('standard_cost', 0)
            ->where('last_buy_price', '>', 0)
            ->update(['standard_cost' => DB::raw('last_buy_price')]);

        Schema::table('purchase_items', function (Blueprint $table) {
            $table->decimal('unit_cost', 15, 4)->default(0)->change();
        });

        Schema::table('products', function (Blueprint $table) {
            if (! Schema::hasColumn('products', 'hpp_buffer_pct')) {
                $table->decimal('hpp_buffer_pct', 5, 2)->nullable()->after('hpp_price');
            }
        });

        Schema::table('product_addons', function (Blueprint $table) {
            if (! Schema::hasColumn('product_addons', 'hpp_buffer_pct')) {
                $table->decimal('hpp_buffer_pct', 5, 2)->nullable()->after('hpp_price');
            }
        });

        if (Schema::hasTable('settings')) {
            $exists = DB::table('settings')->where('key', 'default_hpp_buffer_pct')->exists();
            if (! $exists) {
                DB::table('settings')->insert([
                    'key' => 'default_hpp_buffer_pct',
                    'value' => '0',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }
    }

    public function down(): void
    {
        Schema::table('product_addons', function (Blueprint $table) {
            if (Schema::hasColumn('product_addons', 'hpp_buffer_pct')) {
                $table->dropColumn('hpp_buffer_pct');
            }
        });

        Schema::table('products', function (Blueprint $table) {
            if (Schema::hasColumn('products', 'hpp_buffer_pct')) {
                $table->dropColumn('hpp_buffer_pct');
            }
        });

        Schema::table('purchase_items', function (Blueprint $table) {
            $table->decimal('unit_cost', 15, 2)->default(0)->change();
        });

        Schema::table('raw_materials', function (Blueprint $table) {
            if (Schema::hasColumn('raw_materials', 'standard_cost')) {
                $table->dropColumn('standard_cost');
            }
            $table->decimal('last_buy_price', 15, 2)->default(0)->change();
        });

        if (Schema::hasTable('settings')) {
            DB::table('settings')->where('key', 'default_hpp_buffer_pct')->delete();
        }
    }
};
