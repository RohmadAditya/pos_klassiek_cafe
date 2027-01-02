<?php

namespace Tests\Feature;

use App\Models\CashBankAccount;
use App\Models\Category;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\User;
use App\Models\WarehouseMovement;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class RecipeAndStockDeductionTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;
    private User $spv;
    private User $kasir;
    private PaymentMethod $pmTunai;
    private Shift $shift;
    private Product $kopiSusu;
    private Product $pastryNoRecipe;
    private ProductAddon $extraEspresso;
    private RawMaterial $bijiKopi;
    private RawMaterial $susuUht;
    private RawMaterial $cupIce;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ChartOfAccountSeeder::class);

        Setting::setValue('default_drawer_float', '300000');
        Setting::setValue('pb1_enabled', '0');
        Setting::setValue('pb1_rate', '10');

        $this->owner = User::create([
            'name' => 'Owner',
            'email' => 'owner@recipe.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_OWNER,
            'void_pin_hash' => Hash::make('223344'),
            'is_active' => true,
        ]);
        $this->spv = User::create([
            'name' => 'SPV',
            'email' => 'spv@recipe.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_SPV,
            'void_pin_hash' => Hash::make('123456'),
            'is_active' => true,
        ]);
        $this->kasir = User::create([
            'name' => 'Kasir',
            'email' => 'kasir@recipe.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);

        $coa1101 = ChartOfAccount::where('code', '1101')->firstOrFail();
        $drawer = CashBankAccount::create([
            'coa_id' => $coa1101->id,
            'name' => 'Kas Laci',
            'account_type' => 'cash_drawer',
            'current_balance' => 1000000,
        ]);

        $this->pmTunai = PaymentMethod::create([
            'name' => 'Tunai',
            'cash_bank_account_id' => $drawer->id,
            'cash_flow_type' => 'cash_drawer',
            'is_active' => true,
        ]);

        $this->shift = Shift::create([
            'client_uuid' => Str::uuid()->toString(),
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now()->subHour(),
            'opening_cash' => 1000000,
            'expected_cash' => 1000000,
            'status' => 'open',
        ]);

        $cat = Category::create(['name' => 'Kopi', 'badge_color' => '#3E2415', 'sort_order' => 1]);

        $this->kopiSusu = Product::create([
            'category_id' => $cat->id,
            'sku' => 'KOPI-01',
            'name' => 'Kopi Susu',
            'hpp_price' => 5000,
            'price' => 20000,
            'has_variants' => true,
            'is_available' => true,
        ]);
        $this->pastryNoRecipe = Product::create([
            'category_id' => $cat->id,
            'sku' => 'FOOD-01',
            'name' => 'Croissant Manual',
            'hpp_price' => 11000,
            'price' => 25000,
            'has_variants' => false,
            'is_available' => true,
        ]);

        $this->extraEspresso = ProductAddon::create([
            'name' => 'Extra Espresso',
            'hpp_price' => 2000,
            'sell_price' => 6000,
            'is_active' => true,
        ]);

        // Biji Kopi stocked in kg, Rp 150.000/kg -> Rp 150/gram
        $this->bijiKopi = RawMaterial::create([
            'code' => 'BHN-KOPI',
            'name' => 'Biji Kopi',
            'unit' => 'kg',
            'current_stock' => 1.0,
            'min_stock' => 0.2,
            'standard_cost' => 150000,
            'last_buy_price' => 150000,
        ]);
        // Susu stocked in ml, Rp 20/ml
        $this->susuUht = RawMaterial::create([
            'code' => 'BHN-SUSU',
            'name' => 'Susu UHT',
            'unit' => 'ml',
            'current_stock' => 1000,
            'min_stock' => 200,
            'standard_cost' => 20,
            'last_buy_price' => 20,
        ]);
        // Cup stocked in pcs, Rp 850/pcs
        $this->cupIce = RawMaterial::create([
            'code' => 'BHN-CUP',
            'name' => 'Cup Ice 12oz',
            'unit' => 'pcs',
            'current_stock' => 10,
            'min_stock' => 5,
            'standard_cost' => 850,
            'last_buy_price' => 850,
        ]);
    }

    public function test_save_recipe_validates_units_and_syncs_hpp_hot_ice(): void
    {
        Sanctum::actingAs($this->owner);

        // Reject incompatible unit (gram for pcs)
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->cupIce->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertStatus(422);

        // Save valid recipe with unit conversion (gram -> kg) and Ice-only cup
        // Hot HPP: 20g * 150 + 150ml * 20 = 3000 + 3000 = 6000
        // Ice HPP: 6000 + 1 * 850 = 6850
        $resp = $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $this->susuUht->id, 'qty' => 150, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $this->cupIce->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'ice'],
            ],
        ])->assertOk();

        $this->assertEquals(6000, $resp->json('recipe.hpp_hot'));
        $this->assertEquals(6850, $resp->json('recipe.hpp_ice'));
        $this->assertEquals(6000, $this->kopiSusu->fresh()->hpp_price);

        // Save addon recipe: 10g * 150 = 1500
        $this->putJson("/api/master/addons/{$this->extraEspresso->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();

        $this->assertEquals(1500, $this->extraEspresso->fresh()->hpp_price);
    }

    public function test_standard_cost_syncs_hpp_while_stock_in_does_not_overwrite_hpp(): void
    {
        Sanctum::actingAs($this->owner);

        // Save recipe for Kopi Susu (20g) and Addon Extra Espresso (10g)
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();
        $this->putJson("/api/master/addons/{$this->extraEspresso->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();
        $this->assertEquals(3000, $this->kopiSusu->fresh()->hpp_price);
        $this->assertEquals(1500, $this->extraEspresso->fresh()->hpp_price);

        // 1. Update standard_cost via Master Raw Material: 150000 -> 200000/kg => 20g = 4000, 10g = 2000
        $this->putJson("/api/master/raw-materials/{$this->bijiKopi->id}", [
            'code' => 'BHN-KOPI',
            'name' => 'Biji Kopi',
            'unit' => 'kg',
            'min_stock' => 0.2,
            'standard_cost' => 200000,
            'last_buy_price' => 150000,
        ])->assertOk();
        $this->assertEquals(4000, $this->kopiSusu->fresh()->hpp_price);
        $this->assertEquals(2000, $this->extraEspresso->fresh()->hpp_price);

        // 2. Purchase Stock In using subtotal (Harga Beli) Rp 250.000 for 1 kg:
        //    last_buy_price updates to 250000, but standard_cost stays 200000 and HPP stays 4000!
        $purResp = $this->postJson('/api/purchases', [
            'funding_source' => 'cash_drawer',
            'expense_type' => 'raw_material_stock',
            'shift_id' => $this->shift->id,
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 1, 'subtotal' => 250000],
            ],
        ])->assertCreated();
        $this->assertEquals(250000, (float) $this->bijiKopi->fresh()->last_buy_price);
        $this->assertEquals(200000, (float) $this->bijiKopi->fresh()->standard_cost);
        $this->assertEquals(4000, $this->kopiSusu->fresh()->hpp_price);
        $this->assertEquals(250000, (float) $purResp->json('purchase.total_amount'));

        // 3. Inline standard_cost update inside Recipe Modal syncs both Kopi Susu & sibling Extra Espresso
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                [
                    'raw_material_id' => $this->bijiKopi->id,
                    'qty' => 20,
                    'unit' => 'gram',
                    'variant_temperature' => 'all',
                    'standard_cost' => 250000,
                ],
            ],
        ])->assertOk();
        $this->assertEquals(250000, (float) $this->bijiKopi->fresh()->standard_cost);
        $this->assertEquals(5000, $this->kopiSusu->fresh()->hpp_price);
        $this->assertEquals(2500, $this->extraEspresso->fresh()->hpp_price);
    }

    public function test_stock_in_computes_unit_cost_from_harga_beli_subtotal_without_rounding_drift(): void
    {
        Sanctum::actingAs($this->owner);

        // Beli 3000 ml susu seharga Rp 58.000 => unit_cost = 19.3333 / ml, total_amount = exact 58.000
        $resp = $this->postJson('/api/purchases', [
            'funding_source' => 'cash_drawer',
            'expense_type' => 'raw_material_stock',
            'shift_id' => $this->shift->id,
            'items' => [
                ['raw_material_id' => $this->susuUht->id, 'qty' => 3000, 'subtotal' => 58000],
            ],
        ])->assertCreated();

        $this->assertEquals(58000, (float) $resp->json('purchase.total_amount'));
        $this->assertEquals(19.3333, (float) $resp->json('purchase.items.0.unit_cost'));
        $this->assertEquals(58000, (float) $resp->json('purchase.items.0.subtotal'));
        $this->assertEquals(19.3333, (float) $this->susuUht->fresh()->last_buy_price);
        // Standard cost untouched
        $this->assertEquals(20, (float) $this->susuUht->fresh()->standard_cost);
    }

    public function test_hpp_buffer_pct_applies_to_pricing_reference_only_and_not_pos_accounting(): void
    {
        Sanctum::actingAs($this->owner);

        // Set global default buffer 10%
        $this->putJson('/api/settings', [
            'cafe_name' => 'Klassiek Cafe',
            'default_hpp_buffer_pct' => 10,
        ])->assertOk();

        // Save recipe for Kopi Susu: 20g * 150 = 3000 base HPP, inherit global 10% => buffered 3300
        $r1 = $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'hpp_buffer_pct' => null,
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();

        $this->assertEquals(3000, $this->kopiSusu->fresh()->hpp_price);
        $this->assertEquals(10, (float) $r1->json('recipe.effective_hpp_buffer_pct'));
        $this->assertEquals(3300, (float) $r1->json('recipe.hpp_hot_buffered'));

        // Override per-product buffer to 15% => buffered 3450, base HPP still 3000
        $r2 = $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'hpp_buffer_pct' => 15,
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();

        $this->assertEquals(3000, $this->kopiSusu->fresh()->hpp_price);
        $this->assertEquals(15, (float) $r2->json('recipe.effective_hpp_buffer_pct'));
        $this->assertEquals(3450, (float) $r2->json('recipe.hpp_hot_buffered'));

        // Sell 1 cup at POS: sale_items.unit_hpp_price & Ledger 5101 must use base HPP (3000), NOT 3450 (Opsi 2)
        $saleResp = $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'shift_id' => $this->shift->id,
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 25000,
            'items' => [
                ['product_id' => $this->kopiSusu->id, 'qty' => 1, 'variant_temperature' => 'hot'],
            ],
        ])->assertCreated();

        $saleId = $saleResp->json('sale.id');
        $sale = Sale::with('items')->findOrFail($saleId);
        $this->assertEquals(3000, (float) $sale->items->first()->unit_hpp_price);

        $coa5101 = ChartOfAccount::where('code', '5101')->firstOrFail();
        $hppDebit = (float) LedgerEntry::where('source_type', 'sale')
            ->where('source_id', $saleId)
            ->where('coa_id', $coa5101->id)
            ->sum('debit');
        $this->assertEquals(3000, $hppDebit);
    }

    public function test_pos_sale_deducts_stock_accurately_and_allows_negative_with_warning(): void
    {
        Sanctum::actingAs($this->owner);

        // Setup recipe: Hot = 6000, Ice = 6850
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $this->susuUht->id, 'qty' => 150, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $this->cupIce->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'ice'],
            ],
        ])->assertOk();
        $this->putJson("/api/master/addons/{$this->extraEspresso->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();

        // Force low cup stock so selling 12 Ice cups goes negative (-2)
        $this->cupIce->update(['current_stock' => 2]);

        $saleResp = $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'shift_id' => $this->shift->id,
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 500000,
            'items' => [
                [
                    'product_id' => $this->kopiSusu->id,
                    'qty' => 3,
                    'temperature' => 'Ice',
                    'addon_ids' => [$this->extraEspresso->id],
                ],
                [
                    'product_id' => $this->pastryNoRecipe->id,
                    'qty' => 1,
                ],
            ],
        ])->assertCreated();

        // Ice Kopi Susu (6850) + Extra Espresso (1500) = 8350
        $sale = Sale::with('items')->findOrFail($saleResp->json('sale.id'));
        $kopiItem = $sale->items->firstWhere('product_id', $this->kopiSusu->id);
        $pastryItem = $sale->items->firstWhere('product_id', $this->pastryNoRecipe->id);

        $this->assertEquals(8350, $kopiItem->unit_hpp_price);
        $this->assertNotEmpty($kopiItem->consumed_materials_json);
        $this->assertEquals(11000, $pastryItem->unit_hpp_price);
        $this->assertNull($pastryItem->consumed_materials_json);

        // Stock deductions:
        // Biji Kopi: 1.0 - (3 * (20g + 10g) = 90g = 0.09 kg) = 0.91 kg
        // Susu UHT: 1000 - (3 * 150) = 550 ml
        // Cup Ice: 2 - 3 = -1 pcs (negative allowed!)
        $this->assertEqualsWithDelta(0.91, $this->bijiKopi->fresh()->current_stock, 0.0001);
        $this->assertEqualsWithDelta(550, $this->susuUht->fresh()->current_stock, 0.0001);
        $this->assertEqualsWithDelta(-1, $this->cupIce->fresh()->current_stock, 0.0001);

        // Warning returned for Cup Ice negative stock
        $warnings = collect($saleResp->json('stock_warnings'));
        $this->assertTrue($warnings->contains(fn ($w) => $w['code'] === 'BHN-CUP' && $w['level'] === 'negative'));

        // Warehouse movement logged as 'sale'
        $this->assertTrue(
            WarehouseMovement::where('reference_type', 'sale')
                ->where('reference_id', $sale->id)
                ->where('raw_material_id', $this->bijiKopi->id)
                ->exists()
        );
    }

    public function test_void_sale_with_and_without_stock_restoration_and_hpp_journal(): void
    {
        Sanctum::actingAs($this->owner);

        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $this->susuUht->id, 'qty' => 150, 'unit' => 'ml', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();

        // Sale 1: void WITH restore_stock = true
        $sale1Id = $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'shift_id' => $this->shift->id,
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 50000,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 2, 'temperature' => 'Hot']],
        ])->assertCreated()->json('sale.id');

        $this->assertEqualsWithDelta(0.96, $this->bijiKopi->fresh()->current_stock, 0.0001);
        $this->assertEqualsWithDelta(700, $this->susuUht->fresh()->current_stock, 0.0001);

        // Change recipe AFTER sale — void MUST still restore exact snapshot (40g & 300ml), not new recipe!
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", [
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 50, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
        ])->assertOk();

        $this->postJson("/api/sales/{$sale1Id}/void", [
            'pin' => '223344',
            'reason' => 'Salah input meja',
            'restore_stock' => true,
        ])->assertOk();

        $this->assertEqualsWithDelta(1.0, $this->bijiKopi->fresh()->current_stock, 0.0001);
        $this->assertEqualsWithDelta(1000, $this->susuUht->fresh()->current_stock, 0.0001);
        $this->assertNotNull(Sale::find($sale1Id)->stock_restored_at);

        $coa5101 = ChartOfAccount::where('code', '5101')->firstOrFail();
        // Sale 1 void MUST reverse HPP (credit 5101)
        $this->assertTrue(
            LedgerEntry::where('source_type', 'sale_void')
                ->where('source_id', $sale1Id)
                ->where('coa_id', $coa5101->id)
                ->where('credit', '>', 0)
                ->exists()
        );

        // Sale 2: void WITH restore_stock = false (waste)
        $sale2Id = $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'shift_id' => $this->shift->id,
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 50000,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 1, 'temperature' => 'Hot']],
        ])->assertCreated()->json('sale.id');

        $this->assertEqualsWithDelta(0.95, $this->bijiKopi->fresh()->current_stock, 0.0001);

        $this->postJson("/api/sales/{$sale2Id}/void", [
            'pin' => '223344',
            'reason' => 'Minuman sudah dibuat / tumpah',
            'restore_stock' => false,
        ])->assertOk();

        // Stock NOT restored
        $this->assertEqualsWithDelta(0.95, $this->bijiKopi->fresh()->current_stock, 0.0001);
        $this->assertNull(Sale::find($sale2Id)->stock_restored_at);
        $this->assertFalse(
            WarehouseMovement::where('reference_type', 'sale_void')->where('reference_id', $sale2Id)->exists()
        );

        // HPP journal MUST NOT be reversed when restore_stock = false
        $this->assertFalse(
            LedgerEntry::where('source_type', 'sale_void')
                ->where('source_id', $sale2Id)
                ->where('coa_id', $coa5101->id)
                ->exists()
        );
    }

    public function test_rbac_kasir_and_spv_cannot_access_recipe_endpoints_or_hpp(): void
    {
        Sanctum::actingAs($this->kasir);

        $this->getJson("/api/master/products/{$this->kopiSusu->id}/recipe")->assertStatus(403);
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", ['items' => []])->assertStatus(403);
        $this->getJson('/api/master/products')->assertStatus(403);

        $bootResp = $this->getJson('/api/bootstrap')->assertOk();
        $bootProd = $bootResp->json('products.0');
        $this->assertArrayNotHasKey('hpp_price', $bootProd);
        $this->assertArrayNotHasKey('hpp_hot', $bootProd);
        $this->assertArrayNotHasKey('hpp_ice', $bootProd);

        Sanctum::actingAs($this->spv);
        $this->getJson("/api/master/products/{$this->kopiSusu->id}/recipe")->assertStatus(403);
        $this->putJson("/api/master/products/{$this->kopiSusu->id}/recipe", ['items' => []])->assertStatus(403);

        $prodResp = $this->getJson('/api/master/products')->assertOk();
        $firstProd = $prodResp->json('products.0');
        $this->assertArrayNotHasKey('hpp_price', $firstProd);
        $this->assertArrayNotHasKey('hpp_hot', $firstProd);
        $this->assertArrayNotHasKey('hpp_ice', $firstProd);
    }
}
