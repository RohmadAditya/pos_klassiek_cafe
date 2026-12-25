<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sales', function (Blueprint $table) {
            $table->string('takeaway_channel', 50)->nullable()->after('order_type');
            $table->unsignedSmallInteger('pax_count')->nullable()->after('table_no');
            $table->string('customer_whatsapp', 30)->nullable()->after('customer_name');
        });
    }

    public function down(): void
    {
        Schema::table('sales', function (Blueprint $table) {
            $table->dropColumn(['takeaway_channel', 'pax_count', 'customer_whatsapp']);
        });
    }
};
