<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('recipe_items', function (Blueprint $table) {
            $table->id();
            $table->string('recipeable_type', 120);
            $table->unsignedBigInteger('recipeable_id');
            $table->foreignId('raw_material_id')->constrained('raw_materials')->restrictOnDelete();
            $table->decimal('qty', 15, 3);
            $table->string('unit', 32);
            $table->string('variant_temperature', 16)->default('all'); // all | hot | ice
            $table->string('notes', 200)->nullable();
            $table->timestamps();

            $table->index(['recipeable_type', 'recipeable_id'], 'recipe_items_owner_idx');
            $table->index('raw_material_id', 'recipe_items_material_idx');
        });

        Schema::table('sale_items', function (Blueprint $table) {
            $table->json('consumed_materials_json')->nullable()->after('variants_json');
        });

        Schema::table('sales', function (Blueprint $table) {
            $table->timestamp('stock_restored_at')->nullable()->after('voided_at');
        });
    }

    public function down(): void
    {
        Schema::table('sales', function (Blueprint $table) {
            $table->dropColumn('stock_restored_at');
        });

        Schema::table('sale_items', function (Blueprint $table) {
            $table->dropColumn('consumed_materials_json');
        });

        Schema::dropIfExists('recipe_items');
    }
};
