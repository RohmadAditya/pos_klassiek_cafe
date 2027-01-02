<?php

namespace Tests\Feature;

use App\Http\Controllers\Api\MasterController;
use App\Models\Category;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\RawMaterial;
use App\Models\RecipeItem;
use App\Models\Sale;
use App\Models\CashBankAccount;
use App\Models\User;
use App\Models\WarehouseMovement;
use App\Services\ReportExportService;
use App\Services\ReportService;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AuditSecurityFixesTest extends TestCase
{
    use RefreshDatabase;

    protected User $superadmin;
    protected User $owner;
    protected User $spv;
    protected User $kasir;
    protected Category $category;
    protected CashBankAccount $drawer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ChartOfAccountSeeder::class);

        $coa1101 = ChartOfAccount::where('code', '1101')->firstOrFail();
        $this->drawer = CashBankAccount::create([
            'name' => 'Kas Laci Kasir',
            'account_type' => 'cash_drawer',
            'coa_id' => $coa1101->id,
            'current_balance' => 350000,
        ]);

        $this->category = Category::create([
            'name' => 'Coffee',
            'slug' => 'coffee',
            'sort_order' => 1,
        ]);

        $this->superadmin = User::create([
            'name' => 'Superadmin Test',
            'email' => 'superadmin@audit.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_SUPERADMIN,
            'is_active' => true,
        ]);
        $this->owner = User::create([
            'name' => 'Owner Test',
            'email' => 'owner@audit.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_OWNER,
            'is_active' => true,
        ]);
        $this->spv = User::create([
            'name' => 'SPV Test',
            'email' => 'spv@audit.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_SPV,
            'is_active' => true,
        ]);
        $this->kasir = User::create([
            'name' => 'Kasir Test',
            'email' => 'kasir@audit.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);
    }

    public function test_sec01_spv_cannot_create_raw_material_with_opening_stock(): void
    {
        Sanctum::actingAs($this->spv);

        $this->postJson('/api/master/raw-materials', [
            'code' => 'BHN-BYPASS',
            'name' => 'Bypass Opening Stock',
            'unit' => 'gram',
            'current_stock' => 500,
            'min_stock' => 100,
        ])->assertForbidden();

        $this->assertDatabaseMissing('raw_materials', ['code' => 'BHN-BYPASS']);
        $this->assertSame(0, WarehouseMovement::count());
        $this->assertSame(0, LedgerEntry::count());

        // SPV can still create raw material with zero stock and zero costs
        $this->postJson('/api/master/raw-materials', [
            'code' => 'BHN-ZERO',
            'name' => 'Zero Stock Material',
            'unit' => 'gram',
            'current_stock' => 0,
            'min_stock' => 50,
        ])->assertCreated();

        $this->assertDatabaseHas('raw_materials', ['code' => 'BHN-ZERO', 'current_stock' => 0]);
    }

    public function test_sec02_spv_cannot_view_or_tamper_standard_cost_and_hpp(): void
    {
        $material = RawMaterial::create([
            'code' => 'BHN-HPP-1',
            'name' => 'Biji Kopi Arabica',
            'unit' => 'gram',
            'current_stock' => 1000,
            'min_stock' => 200,
            'standard_cost' => 200,
            'last_buy_price' => 190,
        ]);

        $product = Product::create([
            'category_id' => $this->category->id,
            'sku' => 'KOP-001',
            'name' => 'Espresso',
            'hpp_price' => 3600,
            'hpp_buffer_pct' => 0,
            'price' => 18000,
            'is_available' => true,
        ]);

        RecipeItem::create([
            'recipeable_type' => Product::class,
            'recipeable_id' => $product->id,
            'raw_material_id' => $material->id,
            'qty' => 18,
            'unit' => 'gram',
        ]);

        Sanctum::actingAs($this->spv);

        // standard_cost is masked in master index; last_buy_price visible because SPV has purchases_stock_in.read
        $index = $this->getJson('/api/master/raw-materials')->assertOk();
        $row = collect($index->json('raw_materials'))->firstWhere('id', $material->id);
        $this->assertNull($row['standard_cost']);
        $this->assertFalse($row['is_actual_higher']);
        $this->assertEquals(190, $row['last_buy_price']);
        $this->assertFalse($index->json('can_see_hpp'));

        // SPV cannot tamper standard_cost on create
        $this->postJson('/api/master/raw-materials', [
            'code' => 'BHN-COST-TAMPER',
            'name' => 'Tampered',
            'unit' => 'gram',
            'min_stock' => 10,
            'standard_cost' => 500,
        ])->assertForbidden();

        // SPV cannot tamper standard_cost or last_buy_price on update
        $this->putJson("/api/master/raw-materials/{$material->id}", [
            'code' => $material->code,
            'name' => $material->name,
            'unit' => $material->unit,
            'min_stock' => 250,
            'standard_cost' => 999,
        ])->assertForbidden();

        $this->putJson("/api/master/raw-materials/{$material->id}", [
            'code' => $material->code,
            'name' => $material->name,
            'unit' => $material->unit,
            'min_stock' => 250,
            'last_buy_price' => 555,
        ])->assertForbidden();

        $this->assertEquals(200, (float) $material->fresh()->standard_cost);
        $this->assertEquals(190, (float) $material->fresh()->last_buy_price);
        $this->assertEquals(3600, (float) $product->fresh()->hpp_price);

        // SPV can still update non-cost metadata when omitting cost fields
        $this->putJson("/api/master/raw-materials/{$material->id}", [
            'code' => $material->code,
            'name' => 'Biji Kopi Arabica Gayo',
            'unit' => $material->unit,
            'min_stock' => 250,
        ])->assertOk()
            ->assertJsonPath('raw_material.standard_cost', null)
            ->assertJsonPath('raw_material.name', 'Biji Kopi Arabica Gayo');
    }

    public function test_sec02_warehouse_overview_and_bootstrap_mask_sensitive_data(): void
    {
        $material = RawMaterial::create([
            'code' => 'BHN-MASK-1',
            'name' => 'Susu Fresh',
            'unit' => 'ml',
            'current_stock' => 2000,
            'min_stock' => 500,
            'standard_cost' => 25,
            'last_buy_price' => 22,
        ]);

        WarehouseMovement::create([
            'raw_material_id' => $material->id,
            'user_id' => $this->owner->id,
            'type' => 'opening_stock',
            'qty' => 2000,
            'stock_before' => 0,
            'stock_after' => 2000,
            'notes' => 'Stok awal @ Rp 22',
        ]);

        $pm = PaymentMethod::create([
            'name' => 'Tunai',
            'cash_flow_type' => 'cash',
            'cash_bank_account_id' => $this->drawer->id,
            'is_active' => true,
        ]);

        $shift = \App\Models\Shift::create([
            'client_uuid' => '00000000-0000-0000-0000-000000000099',
            'shift_code' => 'SHF-TEST-1',
            'user_id' => $this->kasir->id,
            'opened_at' => now(),
            'opening_cash' => 350000,
            'expected_cash' => 350000,
            'status' => 'open',
        ]);

        Sale::create([
            'client_uuid' => '00000000-0000-0000-0000-000000000001',
            'invoice_no' => 'INV-SECRET-1',
            'order_type' => 'dine_in',
            'shift_id' => $shift->id,
            'user_id' => $this->kasir->id,
            'payment_method_id' => $pm->id,
            'subtotal' => 25000,
            'discount_amount' => 0,
            'tax_amount' => 0,
            'grand_total' => 25000,
            'paid_amount' => 25000,
            'change_amount' => 0,
            'status' => 'completed',
        ]);

        $restricted = User::create([
            'name' => 'Restricted Warehouse User',
            'email' => 'restricted@audit.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_KASIR,
            'permissions' => ['warehouse.read', 'master_raw_materials.read'],
            'is_active' => true,
        ]);

        // Warehouse overview masks cost fields and movements
        Sanctum::actingAs($restricted);
        $wh = $this->getJson('/api/warehouse/overview')->assertOk();
        $whRow = collect($wh->json('raw_materials'))->firstWhere('id', $material->id);
        $this->assertNull($whRow['last_buy_price']);
        $this->assertNull($whRow['standard_cost']);
        $this->assertNull($whRow['asset_value']);
        $this->assertNull($wh->json('total_asset_value'));
        $this->assertCount(0, $wh->json('movements'));

        // Bootstrap masks recent_sales, drawer_balance, and last_buy_price for restricted user
        $bootRestricted = $this->getJson('/api/bootstrap')->assertOk();
        $bootMat = collect($bootRestricted->json('raw_materials'))->firstWhere('id', $material->id);
        $this->assertNull($bootMat['last_buy_price']);
        $this->assertNull($bootRestricted->json('drawer_balance'));
        $this->assertCount(0, $bootRestricted->json('recent_sales'));

        // Bootstrap masks last_buy_price for default kasir too, while keeping POS data available
        Sanctum::actingAs($this->kasir);
        $bootKasir = $this->getJson('/api/bootstrap')->assertOk();
        $kasirMat = collect($bootKasir->json('raw_materials'))->firstWhere('id', $material->id);
        $this->assertNull($kasirMat['last_buy_price']);
        $this->assertEquals(350000, $bootKasir->json('drawer_balance'));
        $this->assertCount(1, $bootKasir->json('recent_sales'));
    }

    public function test_sec03_and_bug01_csrf_and_config_cache_safe_settings(): void
    {
        $bootstrapContent = file_get_contents(base_path('bootstrap/app.php'));
        $this->assertStringNotContainsString("validateCsrfTokens(except:", $bootstrapContent);
        $this->assertStringNotContainsString("env('TRUSTED_PROXIES')", $bootstrapContent);

        $providerContent = file_get_contents(app_path('Providers/AppServiceProvider.php'));
        $this->assertStringNotContainsString("env('TRUSTED_PROXIES')", $providerContent);

        $settingControllerContent = file_get_contents(app_path('Http/Controllers/Api/SettingController.php'));
        $this->assertStringNotContainsString("env('ALLOW_SYSTEM_RESET'", $settingControllerContent);

        // Verify config keys exist
        $this->assertArrayHasKey('trusted_proxies', config('app'));
        $this->assertArrayHasKey('allow_system_reset', config('app'));

        // Verify AppServiceProvider::boot respects config('app.trusted_proxies')
        config(['app.trusted_proxies' => '10.0.0.1, 10.0.0.2']);
        $provider = new \App\Providers\AppServiceProvider($this->app);
        $provider->boot();
        $ref = new \ReflectionProperty(TrustProxies::class, 'alwaysTrustProxies');
        $this->assertSame(['10.0.0.1', '10.0.0.2'], $ref->getValue());

        config(['app.trusted_proxies' => null]);
        $provider->boot();
        $this->assertNull($ref->getValue());

        // Verify resetSystem reads config('app.allow_system_reset') in production
        $origEnv = $this->app['env'];
        $this->app['env'] = 'production';
        try {
            Sanctum::actingAs($this->superadmin);

            config(['app.allow_system_reset' => false]);
            $this->postJson('/api/settings/reset', ['current_password' => 'wrong'])
                ->assertForbidden();

            config(['app.allow_system_reset' => true]);
            $this->postJson('/api/settings/reset', ['current_password' => 'wrong'])
                ->assertStatus(422);
        } finally {
            $this->app['env'] = $origEnv;
        }
    }

    public function test_bug03_warehouse_export_includes_opening_stock_column(): void
    {
        $material = RawMaterial::create([
            'code' => 'BHN-EXP-1',
            'name' => 'Gula Aren Cair',
            'unit' => 'ml',
            'current_stock' => 1500,
            'min_stock' => 200,
            'standard_cost' => 30,
            'last_buy_price' => 30,
        ]);

        WarehouseMovement::create([
            'raw_material_id' => $material->id,
            'user_id' => $this->owner->id,
            'type' => 'opening_stock',
            'qty' => 1500,
            'stock_before' => 0,
            'stock_after' => 1500,
            'notes' => 'Stok awal export test',
        ]);

        $today = now()->toDateString();
        $request = Request::create('/api/reports/export/warehouse', 'GET', [
            'start_date' => $today,
            'end_date' => $today,
        ]);

        $dataset = app(ReportExportService::class)->buildDataset('warehouse', $request, app(ReportService::class));

        $this->assertContains('Input Stok Awal', $dataset['headers']);
        $headerCount = count($dataset['headers']);
        $openingIdx = array_search('Input Stok Awal', $dataset['headers'], true);

        $itemRow = $dataset['rows'][0];
        $totalRow = $dataset['rows'][1];

        $this->assertCount($headerCount, $itemRow);
        $this->assertCount($headerCount, $totalRow);
        $this->assertEquals(1500, $itemRow[$openingIdx]);
        $this->assertEquals(45000, $totalRow[$headerCount - 1]);
    }

    public function test_bug04_cannot_change_raw_material_unit_to_incompatible_recipe_unit(): void
    {
        $material = RawMaterial::create([
            'code' => 'BHN-UNIT-1',
            'name' => 'Coklat Bubuk',
            'unit' => 'gram',
            'current_stock' => 1000,
            'min_stock' => 100,
            'standard_cost' => 120,
            'last_buy_price' => 120,
        ]);

        $product = Product::create([
            'category_id' => $this->category->id,
            'sku' => 'CHK-001',
            'name' => 'Hot Chocolate',
            'hpp_price' => 2400,
            'hpp_buffer_pct' => 0,
            'price' => 22000,
            'is_available' => true,
        ]);

        RecipeItem::create([
            'recipeable_type' => Product::class,
            'recipeable_id' => $product->id,
            'raw_material_id' => $material->id,
            'qty' => 20,
            'unit' => 'gram',
        ]);

        Sanctum::actingAs($this->owner);

        // Incompatible: gram -> ml
        $this->putJson("/api/master/raw-materials/{$material->id}", [
            'code' => $material->code,
            'name' => $material->name,
            'unit' => 'ml',
            'min_stock' => 100,
            'standard_cost' => 120,
            'last_buy_price' => 120,
        ])->assertStatus(422);

        // Compatible: gram -> kg
        $this->putJson("/api/master/raw-materials/{$material->id}", [
            'code' => $material->code,
            'name' => $material->name,
            'unit' => 'kg',
            'min_stock' => 1,
            'standard_cost' => 120000,
            'last_buy_price' => 120000,
        ])->assertOk();

        $this->assertSame('kg', $material->fresh()->unit);
    }

    public function test_bug07_code_and_sku_normalization_before_unique_validation(): void
    {
        Sanctum::actingAs($this->owner);

        $existingMat = RawMaterial::create([
            'code' => 'BHN-DUP',
            'name' => 'Existing Material',
            'unit' => 'gram',
            'current_stock' => 0,
            'min_stock' => 10,
        ]);
        $otherMat = RawMaterial::create([
            'code' => 'BHN-OTHER',
            'name' => 'Other Material',
            'unit' => 'gram',
            'current_stock' => 0,
            'min_stock' => 10,
        ]);

        $this->postJson('/api/master/raw-materials', [
            'code' => '  bhn-dup  ',
            'name' => 'Duplicate Material',
            'unit' => 'gram',
            'min_stock' => 10,
        ])->assertStatus(422)->assertJsonValidationErrors(['code']);

        $this->putJson("/api/master/raw-materials/{$otherMat->id}", [
            'code' => ' bhn-dup ',
            'name' => 'Other Material',
            'unit' => 'gram',
            'min_stock' => 10,
        ])->assertStatus(422)->assertJsonValidationErrors(['code']);

        $existingProd = Product::create([
            'category_id' => $this->category->id,
            'sku' => 'SKU-DUP',
            'name' => 'Existing Drink',
            'hpp_price' => 5000,
            'hpp_buffer_pct' => 0,
            'price' => 20000,
            'is_available' => true,
        ]);
        $otherProd = Product::create([
            'category_id' => $this->category->id,
            'sku' => 'SKU-OTHER',
            'name' => 'Other Drink',
            'hpp_price' => 5000,
            'hpp_buffer_pct' => 0,
            'price' => 20000,
            'is_available' => true,
        ]);

        $this->postJson('/api/master/products', [
            'category_id' => $this->category->id,
            'sku' => '  sku-dup  ',
            'name' => 'Duplicate Drink',
            'hpp_price' => 5000,
            'price' => 20000,
        ])->assertStatus(422)->assertJsonValidationErrors(['sku']);

        $this->putJson("/api/master/products/{$otherProd->id}", [
            'sku' => ' sku-dup ',
        ])->assertStatus(422)->assertJsonValidationErrors(['sku']);

        // Updating self with own lowercase/padded code/sku succeeds
        $this->putJson("/api/master/raw-materials/{$existingMat->id}", [
            'code' => ' bhn-dup ',
            'name' => 'Existing Material Updated',
            'unit' => 'gram',
            'min_stock' => 15,
        ])->assertOk();

        $this->putJson("/api/master/products/{$existingProd->id}", [
            'sku' => ' sku-dup ',
            'name' => 'Existing Drink Updated',
        ])->assertOk();
    }
}
