<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('chart_of_accounts', function (Blueprint $table) {
            $table->id();
            $table->string('code', 20)->unique();
            $table->string('name');
            $table->string('category', 20); // asset | equity | revenue | cogs | expense
            $table->boolean('is_system')->default(true);
            $table->timestamps();
        });

        Schema::create('cash_bank_accounts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('coa_id')->constrained('chart_of_accounts')->restrictOnDelete();
            $table->string('name');
            $table->string('account_type', 30); // cash_drawer | central_cash | bank_account
            $table->string('account_number', 64)->nullable();
            $table->decimal('current_balance', 15, 2)->default(0);
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::create('payment_methods', function (Blueprint $table) {
            $table->id();
            $table->foreignId('cash_bank_account_id')->constrained('cash_bank_accounts')->restrictOnDelete();
            $table->string('name');
            $table->string('cash_flow_type', 30); // cash_drawer | non_cash
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::create('cash_bank_transactions', function (Blueprint $table) {
            $table->id();
            $table->string('trx_no', 64)->unique();
            $table->timestamp('trx_date')->index();
            $table->string('type', 20); // transfer | cash_in | cash_out
            $table->foreignId('from_account_id')->nullable()->constrained('cash_bank_accounts')->restrictOnDelete();
            $table->foreignId('to_account_id')->nullable()->constrained('cash_bank_accounts')->restrictOnDelete();
            $table->foreignId('coa_id')->nullable()->constrained('chart_of_accounts')->restrictOnDelete();
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->decimal('amount', 15, 2);
            $table->text('description')->nullable();
            $table->string('status', 20)->default('posted'); // posted | void
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cash_bank_transactions');
        Schema::dropIfExists('payment_methods');
        Schema::dropIfExists('cash_bank_accounts');
        Schema::dropIfExists('chart_of_accounts');
    }
};
