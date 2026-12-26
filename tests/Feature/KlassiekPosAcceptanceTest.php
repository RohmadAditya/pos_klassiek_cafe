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
use App\Models\Supplier;
use App\Models\User;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KlassiekPosAcceptanceTest extends TestCase
{
    use RefreshDatabase;

    private User $superadmin;
    private User $owner;
    private User $spv;
    private User $kasir;
    private CashBankAccount $drawerAccount;
    private CashBankAccount $centralAccount;
    private CashBankAccount $bankAccount;
    private PaymentMethod $pmTunai;
    private PaymentMethod $pmQris;
    private Category $catKopi;
    private Product $kopiSusu;
    private ProductAddon $oatMilk;
    private RawMaterial $bijiKopi;
    private RawMaterial $susuUht;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ChartOfAccountSeeder::class);

        Setting::setValue('default_drawer_float', '300000');
        Setting::setValue('pb1_enabled', '0');
        Setting::setValue('pb1_rate', '10');

        $this->superadmin = User::create([
            'name' => 'Superadmin Test',
            'email' => 'super@test.id',
            'password' => Hash::make('password'),
            'role' => User::ROLE_SUPERADMIN,
            'void_pin_hash' => Hash::make('112233'),
            'is_active' => true,
        ]);
        $this->owner = User::create([
            'name' => 'Owner Test',
            'email' => 'owner@test.id',
            'password' => Hash::make('password'),
            'role' => User::ROLE_OWNER,
            'void_pin_hash' => Hash::make('223344'),
            'is_active' => true,
        ]);
        $this->spv = User::create([
            'name' => 'SPV Test',
            'email' => 'spv@test.id',
            'password' => Hash::make('password'),
            'role' => User::ROLE_SPV,
            'void_pin_hash' => Hash::make('123456'),
            'is_active' => true,
        ]);
        $this->kasir = User::create([
            'name' => 'Kasir Test',
            'email' => 'kasir@test.id',
            'password' => Hash::make('password'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);

        $coa1101 = ChartOfAccount::where('code', '1101')->firstOrFail();
        $coa1102 = ChartOfAccount::where('code', '1102')->firstOrFail();
        $coa1103 = ChartOfAccount::where('code', '1103')->firstOrFail();

        $this->drawerAccount = CashBankAccount::create([
            'coa_id' => $coa1101->id,
            'name' => 'Kas Laci Kasir',
            'account_type' => 'cash_drawer',
            'current_balance' => 300000,
        ]);
        $this->centralAccount = CashBankAccount::create([
            'coa_id' => $coa1102->id,
            'name' => 'Kas Pusat',
            'account_type' => 'central_cash',
            'current_balance' => 2000000,
        ]);
        $this->bankAccount = CashBankAccount::create([
            'coa_id' => $coa1103->id,
            'name' => 'Rekening Bank BCA',
            'account_type' => 'bank_account',
            'current_balance' => 5000000,
        ]);

        $this->pmTunai = PaymentMethod::create([
            'cash_bank_account_id' => $this->drawerAccount->id,
            'name' => 'Tunai',
            'cash_flow_type' => 'cash_drawer',
            'is_active' => true,
        ]);
        $this->pmQris = PaymentMethod::create([
            'cash_bank_account_id' => $this->bankAccount->id,
            'name' => 'QRIS',
            'cash_flow_type' => 'non_cash',
            'is_active' => true,
        ]);

        $this->catKopi = Category::create(['name' => 'Kopi', 'badge_color' => '#3E2415', 'sort_order' => 1]);
        $this->kopiSusu = Product::create([
            'category_id' => $this->catKopi->id,
            'sku' => 'KLS-001',
            'name' => 'Kopi Susu Klassiek',
            'hpp_price' => 8500,
            'price' => 20000,
            'has_variants' => true,
            'is_available' => true,
        ]);
        $this->oatMilk = ProductAddon::create([
            'name' => 'Oat Milk',
            'hpp_price' => 4000,
            'sell_price' => 8000,
            'is_active' => true,
        ]);

        $this->bijiKopi = RawMaterial::create([
            'code' => 'RM-01',
            'name' => 'Biji Kopi Espresso',
            'unit' => 'kg',
            'current_stock' => 0,
            'min_stock' => 2,
            'last_buy_price' => 85000,
        ]);
        $this->susuUht = RawMaterial::create([
            'code' => 'RM-02',
            'name' => 'Susu UHT',
            'unit' => 'ml',
            'current_stock' => 20000,
            'min_stock' => 5000,
            'last_buy_price' => 20,
        ]);
    }

    public function test_ac1_offline_batch_sync_15_transactions_is_idempotent_and_updates_dashboard_ledger(): void
    {
        Sanctum::actingAs($this->kasir);
        $shiftUuid = Str::uuid()->toString();

        $queue = [
            [
                'id' => 1,
                'action' => 'open_shift',
                'payload' => [
                    'client_uuid' => $shiftUuid,
                    'shift_code' => 'S01',
                    'opening_cash' => 300000,
                ],
            ],
        ];

        for ($i = 1; $i <= 15; $i++) {
            $uuid = Str::uuid()->toString();
            $pm = $i % 2 === 0 ? $this->pmQris->id : $this->pmTunai->id;
            $queue[] = [
                'id' => $i + 1,
                'action' => 'create_sale',
                'payload' => [
                    'client_uuid' => $uuid,
                    'shift_client_uuid' => $shiftUuid,
                    'invoice_no' => sprintf('INV-261216-S01-%04d', $i),
                    'order_type' => 'dine_in',
                    'table_no' => '01',
                    'payment_method_id' => $pm,
                    'paid_amount' => 20000,
                    'items' => [
                        ['product_id' => $this->kopiSusu->id, 'qty' => 1],
                    ],
                ],
            ];
        }

        // First sync
        $resp = $this->postJson('/api/sync/outbox', ['queue' => $queue])->assertOk();
        $this->assertEquals(16, $resp->json('synced_count'));
        $this->assertEquals(15, Sale::count());

        // Second duplicate sync with exact same client_uuids -> still 15 sales!
        $this->postJson('/api/sync/outbox', ['queue' => $queue])->assertOk();
        $this->assertEquals(15, Sale::count());

        // Ledger entries & Dashboard reflect exactly 15 sales (15 * 20,000 = 300,000)
        Sanctum::actingAs($this->owner);
        $dash = $this->getJson('/api/dashboard')->assertOk();
        $this->assertEquals(300000, $dash->json('kpis.net_revenue'));
        $this->assertGreaterThan(0, LedgerEntry::count());
    }

    public function test_ac2_rbac_hierarchy_and_hpp_protection(): void
    {
        // Owner sees hpp_price and margin 57.5%
        Sanctum::actingAs($this->owner);
        $ownerProd = $this->getJson('/api/master/products')->assertOk()->json('products.0');
        $this->assertEquals(8500, $ownerProd['hpp_price']);
        $this->assertEquals(11500, $ownerProd['gross_margin']);
        $this->assertEquals(57.5, $ownerProd['gross_margin_pct']);

        // SPV does NOT see hpp_price or P&L
        Sanctum::actingAs($this->spv);
        $spvProd = $this->getJson('/api/master/products')->assertOk()->json('products.0');
        $this->assertArrayNotHasKey('hpp_price', $spvProd);
        $this->assertArrayNotHasKey('gross_margin', $spvProd);
        $this->getJson('/api/reports/profit-loss')->assertStatus(403);
        $this->getJson('/api/reports/cogs')->assertStatus(403);

        // Kasir gets 403 Forbidden on Master, Dashboard, and Reports (both API and guarded Web URLs)
        Sanctum::actingAs($this->kasir);
        $this->getJson('/api/master/products')->assertStatus(403);
        $this->getJson('/api/reports/sales-void')->assertStatus(403);
        $this->getJson('/api/dashboard')->assertStatus(403);

        $this->actingAs($this->kasir);
        $this->get('/master/products')->assertStatus(403);
        $this->get('/laporan/laba-rugi')->assertStatus(403);
    }

    public function test_ac3_purchase_stock_in_and_stock_out_integrity(): void
    {
        Sanctum::actingAs($this->kasir);
        $shift = $this->postJson('/api/shifts/open', ['opening_cash' => 1000000])->assertCreated()->json('shift');

        // SPV buys 10 kg coffee beans using Kas Laci Kasir = Rp 850.000
        Sanctum::actingAs($this->spv);
        $supplier = Supplier::create(['name' => 'Roastery Test']);
        $this->postJson('/api/purchases', [
            'supplier_id' => $supplier->id,
            'expense_type' => 'raw_material_stock',
            'funding_source' => 'cash_drawer',
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 10, 'unit_cost' => 85000],
            ],
        ])->assertCreated();

        // Bar staff/Kasir takes 1.5 kg Stock Out
        Sanctum::actingAs($this->kasir);
        $this->postJson('/api/warehouse/stock-out', [
            'items' => [['raw_material_id' => $this->bijiKopi->id, 'qty' => 1.5]],
            'notes' => 'Ambil untuk hopper pagi',
        ])->assertCreated();

        $this->bijiKopi->refresh();
        $this->assertEquals(8.5, $this->bijiKopi->current_stock);

        $currentShift = $this->getJson('/api/shifts/current')->assertOk()->json('active_shift');
        $this->assertEquals(150000, $currentShift['expected_cash']); // 1,000,000 - 850,000
    }

    public function test_ac4_stock_opname_reconciliation_updates_stock_movements_ledger_and_pl(): void
    {
        Sanctum::actingAs($this->spv);

        $opname = $this->postJson('/api/warehouse/opnames', [
            'opname_date' => now()->toDateString(),
            'notes' => 'Opname Mingguan',
            'items' => [
                ['raw_material_id' => $this->susuUht->id, 'physical_stock' => 19200],
                ['raw_material_id' => $this->bijiKopi->id, 'physical_stock' => 0],
            ],
        ])->assertCreated()->json('opname');

        Sanctum::actingAs($this->owner);
        $this->postJson("/api/warehouse/opnames/{$opname['id']}/approve")->assertOk();

        $this->susuUht->refresh();
        $this->assertEquals(19200, $this->susuUht->current_stock);

        $this->assertDatabaseHas('warehouse_movements', [
            'raw_material_id' => $this->susuUht->id,
            'type' => 'stock_opname',
            'qty' => -800,
            'stock_after' => 19200,
        ]);

        // Variance = -800 * 20 = -16,000 -> recorded on COA 5203 & P&L
        Sanctum::actingAs($this->owner);
        $pl = $this->getJson('/api/reports/profit-loss')->assertOk()->json();
        $this->assertEquals(16000, $pl['inventory_and_shift_variance']);
        $this->assertEquals(-16000, $pl['net_operating_profit']);
    }

    public function test_ac5_cogs_snapshot_consistency_after_master_hpp_change(): void
    {
        Sanctum::actingAs($this->kasir);
        $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated();

        $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 200000,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 10]],
        ])->assertCreated();

        // Owner updates product HPP from 8500 -> 9500
        Sanctum::actingAs($this->owner);
        $this->putJson("/api/master/products/{$this->kopiSusu->id}", [
            'hpp_price' => 9500,
        ])->assertOk();

        // COGS report still uses snapshot 8,500 * 10 = 85,000, gross profit 115,000, food cost ratio 42.5%
        $cogs = $this->getJson('/api/reports/cogs')->assertOk()->json();
        $this->assertEquals(85000, $cogs['summary']['total_hpp']);
        $this->assertEquals(115000, $cogs['summary']['gross_profit']);
        $this->assertEquals(42.5, $cogs['summary']['food_cost_ratio_pct']);

        Sanctum::actingAs($this->spv);
        $this->getJson('/api/reports/cogs')->assertStatus(403);
    }

    public function test_ac6_product_image_upload_compresses_to_max_100kb(): void
    {
        Storage::fake('public');
        Sanctum::actingAs($this->owner);

        // Create a large high-res GD image (> 100KB raw PNG/BMP uploaded file)
        $img = imagecreatetruecolor(1600, 1200);
        for ($i = 0; $i < 400; $i++) {
            $color = imagecolorallocate($img, rand(0, 255), rand(0, 255), rand(0, 255));
            imagefilledrectangle($img, rand(0, 1500), rand(0, 1100), rand(0, 1600), rand(0, 1200), $color);
        }
        $tmpPath = sys_get_temp_dir() . '/test_large_menu.png';
        imagepng($img, $tmpPath);
        imagedestroy($img);

        $uploadedFile = new UploadedFile($tmpPath, 'menu.png', 'image/png', null, true);

        $resp = $this->post('/api/master/products', [
            'category_id' => $this->catKopi->id,
            'sku' => 'KLS-IMG-01',
            'name' => 'Menu Foto Kompres',
            'hpp_price' => 9000,
            'price' => 22000,
            'image' => $uploadedFile,
        ], ['Accept' => 'application/json'])->assertCreated();

        $prod = $resp->json('product');
        $this->assertNotNull($prod['image_path']);
        $this->assertLessThanOrEqual(100, $prod['image_size_kb']);
        Storage::disk('public')->assertExists($prod['image_path']);

        @unlink($tmpPath);
    }

    public function test_ac7_petty_cash_expense_no_double_counting_in_profit_loss(): void
    {
        Sanctum::actingAs($this->kasir);
        $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated();

        Sanctum::actingAs($this->spv);
        // Raw material stock purchase Rp 200.000 (Asset swap, NOT P&L expense)
        $this->postJson('/api/purchases', [
            'expense_type' => 'raw_material_stock',
            'funding_source' => 'central_transfer',
            'cash_bank_account_id' => $this->bankAccount->id,
            'items' => [['raw_material_id' => $this->bijiKopi->id, 'qty' => 2, 'unit_cost' => 100000]],
        ])->assertCreated();

        // Petty Cash non-stock Rp 75.000 from Kas Laci Kasir
        $this->postJson('/api/purchases', [
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'cash_drawer',
            'total_amount' => 75000,
            'expense_notes' => 'Beli Gas LPG dan Es Batu Kristal',
        ])->assertCreated();

        $shift = $this->getJson('/api/shifts/current')->assertOk()->json('active_shift');
        $this->assertEquals(225000, $shift['expected_cash']); // 300,000 - 75,000

        $stockInList = $this->getJson('/api/purchases?expense_type=raw_material_stock')->assertOk()->json('purchases');
        $this->assertCount(1, $stockInList);
        $this->assertSame('raw_material_stock', $stockInList[0]['expense_type']);

        $nonStockList = $this->getJson('/api/purchases?expense_type=operational_petty_cash')->assertOk()->json('purchases');
        $this->assertCount(1, $nonStockList);
        $this->assertSame('operational_petty_cash', $nonStockList[0]['expense_type']);

        Sanctum::actingAs($this->owner);
        $pl = $this->getJson('/api/reports/profit-loss')->assertOk()->json();
        $this->assertEquals(75000, $pl['petty_cash_expenses']);
        $this->assertEquals(-75000, $pl['net_operating_profit']); // Does NOT double count 200,000 stock purchase!
    }

    public function test_ac8_dine_in_addons_collision_free_invoice_and_activity_log(): void
    {
        Sanctum::actingAs($this->kasir);
        $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated();

        $saleResp = $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'table_no' => '04',
            'customer_name' => 'Rina',
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 50000,
            'items' => [
                [
                    'product_id' => $this->kopiSusu->id,
                    'qty' => 1,
                    'temperature' => 'Iced',
                    'sugar' => 'Less Sugar',
                    'addon_ids' => [$this->oatMilk->id],
                ],
            ],
        ])->assertCreated()->json('sale');

        $this->assertMatchesRegularExpression('/^INV-\d{6}-S\d{2}-[A-Z0-9]{4}$/', $saleResp['invoice_no']);
        $this->assertEquals(28000, $saleResp['grand_total']); // 20,000 + 8,000 Oat Milk

        // Owner changes HPP -> logged in activity_logs
        Sanctum::actingAs($this->owner);
        $this->putJson("/api/master/products/{$this->kopiSusu->id}", ['hpp_price' => 9000])->assertOk();

        $this->assertDatabaseHas('activity_logs', [
            'user_id' => $this->owner->id,
            'action' => 'update_product_price',
            'subject_type' => 'product',
            'subject_id' => $this->kopiSusu->id,
        ]);
    }

    public function test_ac9_ac10_ac11_shift_handover_excess_transfer_non_cashier_and_prive_equity(): void
    {
        // Shift 1 opens with 300,000, makes 1,500,000 cash sales -> 1,800,000 actual cash
        Sanctum::actingAs($this->kasir);
        $shift1 = $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated()->json('shift');
        $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 1500000,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 75]], // 75 * 20,000 = 1,500,000
        ])->assertCreated();

        $closeResp = $this->postJson("/api/shifts/{$shift1['id']}/close", [
            'actual_cash' => 1800000,
        ])->assertOk()->json();

        $this->assertEquals(1500000, $closeResp['excess_cash']); // 1,800,000 - 300,000
        $this->assertEquals(1500000, $closeResp['owner_handover_cash']);
        $this->assertEquals(300000, $closeResp['retained_drawer_float']);
        $this->assertEquals(300000, $closeResp['drawer_balance']);
        $this->assertTrue($closeResp['auto_transferred_to_owner']);

        // Excess cash is automatically recorded as cash_out (Setor ke Owner, COA 3102) from Kas Laci only
        $centralAccount = CashBankAccount::where('account_type', 'central_cash')->firstOrFail();
        $initialCentral = (float) $centralAccount->current_balance;
        $this->drawerAccount->refresh();
        $this->assertEquals(300000, $this->drawerAccount->current_balance);
        $this->assertDatabaseHas('cash_bank_transactions', [
            'type' => 'cash_out',
            'from_account_id' => $this->drawerAccount->id,
            'amount' => 1500000,
        ]);

        // Background Cash Transfer API still works (Owner moves 1,500,000 from central_cash to Bank BCA)
        Sanctum::actingAs($this->owner);
        $this->postJson('/api/cash-bank/transfer', [
            'from_account_id' => $centralAccount->id,
            'to_account_id' => $this->bankAccount->id,
            'amount' => $closeResp['excess_cash'],
            'description' => 'Setor kelebihan kas Shift 1 ke Bank',
        ])->assertCreated();

        $this->drawerAccount->refresh();
        $this->bankAccount->refresh();
        $this->assertEquals(300000, $this->drawerAccount->current_balance);
        $this->assertEquals(6500000, $this->bankAccount->current_balance); // 5,000,000 + 1,500,000
        $this->assertEquals($initialCentral - 1500000, (float) $centralAccount->fresh()->current_balance);

        // Shift 2 sees System Drawer Balance 300,000
        Sanctum::actingAs($this->kasir);
        $cur = $this->getJson('/api/shifts/current')->assertOk()->json();
        $this->assertEquals(300000, $cur['drawer_balance']);

        // AC #10: Owner pays electricity & internet Rp 650.000 from Bank (COA 5202)
        Sanctum::actingAs($this->owner);
        $coa5202 = ChartOfAccount::where('code', '5202')->firstOrFail();
        $this->postJson('/api/cash-bank/non-cashier', [
            'type' => 'cash_out',
            'account_id' => $this->bankAccount->id,
            'coa_id' => $coa5202->id,
            'amount' => 650000,
            'description' => 'Tagihan listrik dan internet bulanan',
        ])->assertCreated();

        $this->bankAccount->refresh();
        $this->assertEquals(5850000, $this->bankAccount->current_balance);

        // AC #11: Owner withdraws profit Rp 2.000.000 via Prive (COA 3102) -> does NOT reduce Net Profit in P&L
        $coa3102 = ChartOfAccount::where('code', '3102')->firstOrFail();
        $this->postJson('/api/cash-bank/non-cashier', [
            'type' => 'cash_out',
            'account_id' => $this->bankAccount->id,
            'coa_id' => $coa3102->id,
            'amount' => 2000000,
            'description' => 'Penarikan Profit Bulanan Owner (Prive)',
        ])->assertCreated();

        $this->bankAccount->refresh();
        $this->assertEquals(3850000, $this->bankAccount->current_balance);

        // P&L Check: Net Sales = 1,500,000; COGS = 75 * 8,500 = 637,500; Gross = 862,500; OpEx (5202) = 650,000 -> Net Profit = 212,500 (Prive 2,000,000 excluded!)
        $pl = $this->getJson('/api/reports/profit-loss')->assertOk()->json();
        $this->assertEquals(1500000, $pl['net_sales']);
        $this->assertEquals(637500, $pl['total_cogs']);
        $this->assertEquals(862500, $pl['gross_profit']);
        $this->assertEquals(650000, $pl['utility_salary_rent']);
        $this->assertEquals(212500, $pl['net_operating_profit']);
    }

    public function test_edge_cases_void_reversals_spv_hpp_tamper_guard_category_guard_and_csv_rbac(): void
    {
        // SPV attempts to tamper with hpp_price while updating sell price -> hpp_price must remain 8500
        Sanctum::actingAs($this->spv);
        $this->putJson("/api/master/products/{$this->kopiSusu->id}", [
            'price' => 22000,
            'hpp_price' => 100,
        ])->assertOk();
        $this->kopiSusu->refresh();
        $this->assertEquals(22000, $this->kopiSusu->price);
        $this->assertEquals(8500, $this->kopiSusu->hpp_price);

        // SPV gets 403 on restricted CSV exports, 200 on allowed warehouse CSV export
        $this->get('/api/reports/export/profit-loss')->assertStatus(403);
        $this->get('/api/reports/export/warehouse')->assertOk();

        // Owner cannot delete category with active products, and cannot access Superadmin reset
        Sanctum::actingAs($this->owner);
        $this->deleteJson("/api/master/categories/{$this->catKopi->id}")->assertStatus(422);
        $this->postJson('/api/settings/reset')->assertStatus(403);

        // Kasir opens shift, creates sale, and voids with valid SPV PIN (wrong PIN fails 422)
        Sanctum::actingAs($this->kasir);
        $shift = $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated()->json('shift');
        $sale = $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 22000,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 1]],
        ])->assertCreated()->json('sale');

        $this->postJson("/api/sales/{$sale['id']}/void", [
            'pin' => '999999',
            'reason' => 'Test wrong PIN',
        ])->assertStatus(422);

        $this->postJson("/api/sales/{$sale['id']}/void", [
            'pin' => '123456',
            'reason' => 'Salah input menu',
        ])->assertOk();

        $this->drawerAccount->refresh();
        $this->assertEquals(300000, $this->drawerAccount->current_balance);

        // SPV records purchase and voids it -> stock & drawer balance restored
        Sanctum::actingAs($this->spv);
        $pur = $this->postJson('/api/purchases', [
            'expense_type' => 'raw_material_stock',
            'funding_source' => 'cash_drawer',
            'items' => [['raw_material_id' => $this->bijiKopi->id, 'qty' => 2, 'unit_cost' => 100000]],
        ])->assertCreated()->json('purchase');

        $this->bijiKopi->refresh();
        $this->assertEquals(2, $this->bijiKopi->current_stock);

        $this->postJson("/api/purchases/{$pur['id']}/void", [
            'pin' => '223344',
            'reason' => 'Nota ganda',
        ])->assertOk();

        $this->bijiKopi->refresh();
        $this->drawerAccount->refresh();
        $this->assertEquals(0, $this->bijiKopi->current_stock);
        $this->assertEquals(300000, $this->drawerAccount->current_balance);
    }

    public function test_standalone_page_routes_and_modal_crud_edit_delete_integrity(): void
    {
        // Standalone Web Route RBAC checks
        $this->actingAs($this->kasir);
        $this->get('/gudang/stock-out')->assertOk();
        $this->get('/gudang/stock-in')->assertStatus(403);
        $this->get('/operasional-non-stock')->assertOk();
        $this->get('/pembelian')->assertStatus(403);
        $this->get('/gudang/opname')->assertStatus(403);
        $this->get('/gudang/mutasi')->assertStatus(403);
        $this->get('/kas-bank/non-kasir')->assertStatus(403);
        $this->get('/pengguna')->assertStatus(403);

        $this->actingAs($this->spv);
        $this->get('/gudang/stock-in')->assertOk();
        $this->get('/operasional-non-stock')->assertOk();
        $this->get('/pembelian')->assertOk();
        $this->get('/gudang/opname')->assertOk();
        $this->get('/gudang/mutasi')->assertOk();
        $this->get('/kas-bank/mutasi')->assertOk();
        $this->get('/kas-bank/non-kasir')->assertStatus(403);
        $this->get('/pengguna')->assertStatus(403);

        $this->actingAs($this->owner);
        $this->get('/gudang/stock-in')->assertOk();
        $this->get('/operasional-non-stock')->assertOk();
        $this->get('/kas-bank/non-kasir')->assertOk();
        $this->get('/pengguna')->assertOk();

        // 1. CashBank Account CRUD + cash_drawer delete guard
        Sanctum::actingAs($this->owner);
        $this->deleteJson("/api/cash-bank/accounts/{$this->drawerAccount->id}")->assertStatus(422);
        $newAcc = $this->postJson('/api/cash-bank/accounts', [
            'name' => 'Bank Mandiri Test',
            'account_type' => 'bank_account',
            'account_number' => '123456789',
            'current_balance' => 0,
        ])->assertCreated()->json('account');

        $this->putJson("/api/cash-bank/accounts/{$newAcc['id']}", [
            'name' => 'Bank Mandiri Updated',
            'account_number' => '987654321',
            'is_active' => true,
        ])->assertOk();
        $this->deleteJson("/api/cash-bank/accounts/{$newAcc['id']}")->assertOk();

        // 2. CashBank Transfer Edit & Delete restores balances & ledger
        $trf = $this->postJson('/api/cash-bank/transfer', [
            'from_account_id' => $this->drawerAccount->id,
            'to_account_id' => $this->bankAccount->id,
            'amount' => 100000,
            'description' => 'Setor awal',
        ])->assertCreated()->json('transaction');

        $this->putJson("/api/cash-bank/transactions/{$trf['id']}", [
            'from_account_id' => $this->drawerAccount->id,
            'to_account_id' => $this->bankAccount->id,
            'amount' => 150000,
            'description' => 'Setor revisi',
        ])->assertOk();

        $this->drawerAccount->refresh();
        $this->bankAccount->refresh();
        $this->assertEquals(150000, $this->drawerAccount->current_balance);
        $this->assertEquals(5150000, $this->bankAccount->current_balance);

        $this->deleteJson("/api/cash-bank/transactions/{$trf['id']}")->assertOk();
        $this->drawerAccount->refresh();
        $this->bankAccount->refresh();
        $this->assertEquals(300000, $this->drawerAccount->current_balance);
        $this->assertEquals(5000000, $this->bankAccount->current_balance);

        // 3. CashBank Non-Cashier Edit & Delete + SPV RBAC guard
        $coa5202 = ChartOfAccount::where('code', '5202')->firstOrFail();
        $nc = $this->postJson('/api/cash-bank/non-cashier', [
            'type' => 'cash_out',
            'account_id' => $this->bankAccount->id,
            'coa_id' => $coa5202->id,
            'amount' => 200000,
            'description' => 'Bayar internet',
        ])->assertCreated()->json('transaction');

        Sanctum::actingAs($this->spv);
        $this->deleteJson("/api/cash-bank/transactions/{$nc['id']}")->assertStatus(403);

        Sanctum::actingAs($this->owner);
        $this->putJson("/api/cash-bank/transactions/{$nc['id']}", [
            'type' => 'cash_out',
            'account_id' => $this->bankAccount->id,
            'coa_id' => $coa5202->id,
            'amount' => 250000,
            'description' => 'Bayar internet revisi',
        ])->assertOk();
        $this->bankAccount->refresh();
        $this->assertEquals(4750000, $this->bankAccount->current_balance);

        $this->deleteJson("/api/cash-bank/transactions/{$nc['id']}")->assertOk();
        $this->bankAccount->refresh();
        $this->assertEquals(5000000, $this->bankAccount->current_balance);

        // 4. Warehouse Stock Out Edit & Delete restores stock
        $soResp = $this->postJson('/api/warehouse/stock-out', [
            'notes' => 'Ambil susu bar',
            'items' => [['raw_material_id' => $this->susuUht->id, 'qty' => 1000]],
        ])->assertCreated()->json('movements.0');

        $this->susuUht->refresh();
        $this->assertEquals(19000, $this->susuUht->current_stock);

        $this->putJson("/api/warehouse/stock-out/{$soResp['id']}", [
            'qty' => 2500,
            'notes' => 'Revisi ambil susu',
        ])->assertOk();
        $this->susuUht->refresh();
        $this->assertEquals(17500, $this->susuUht->current_stock);

        $this->deleteJson("/api/warehouse/stock-out/{$soResp['id']}")->assertOk();
        $this->susuUht->refresh();
        $this->assertEquals(20000, $this->susuUht->current_stock);

        // 5. Draft Stock Opname Delete
        $opDraft = $this->postJson('/api/warehouse/opnames', ['notes' => 'Draft Opname'])->assertCreated()->json('opname');
        $this->deleteJson("/api/warehouse/opnames/{$opDraft['id']}")->assertOk();

        // 6. Purchase Edit & Delete restores stock and balance
        $pur = $this->postJson('/api/purchases', [
            'expense_type' => 'raw_material_stock',
            'funding_source' => 'cash_drawer',
            'items' => [['raw_material_id' => $this->bijiKopi->id, 'qty' => 2, 'unit_cost' => 50000]],
        ])->assertCreated()->json('purchase');

        $this->putJson("/api/purchases/{$pur['id']}", [
            'expense_type' => 'raw_material_stock',
            'funding_source' => 'cash_drawer',
            'expense_notes' => 'Revisi qty beli',
            'items' => [['raw_material_id' => $this->bijiKopi->id, 'qty' => 3, 'unit_cost' => 50000]],
        ])->assertOk();

        $this->bijiKopi->refresh();
        $this->drawerAccount->refresh();
        $this->assertEquals(3, $this->bijiKopi->current_stock);
        $this->assertEquals(150000, $this->drawerAccount->current_balance);

        $this->deleteJson("/api/purchases/{$pur['id']}")->assertOk();
        $this->bijiKopi->refresh();
        $this->drawerAccount->refresh();
        $this->assertEquals(0, $this->bijiKopi->current_stock);
        $this->assertEquals(300000, $this->drawerAccount->current_balance);

        // 7. User Delete + Self-delete guard
        $this->deleteJson("/api/settings/users/{$this->owner->id}")->assertStatus(422);
        $tempUser = $this->postJson('/api/settings/users', [
            'name' => 'Temp Kasir',
            'email' => 'temp@test.id',
            'password' => 'secret123',
            'role' => 'kasir',
        ])->assertCreated()->json('user');
        $this->deleteJson("/api/settings/users/{$tempUser['id']}")->assertOk();

        // 8. Shift Notes Edit & Empty Closed Shift Delete
        $emptyShift = $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated()->json('shift');
        $this->putJson("/api/shifts/{$emptyShift['id']}", ['notes' => 'Catatan baru'])->assertOk();
        $this->postJson("/api/shifts/{$emptyShift['id']}/close", ['actual_cash' => 300000])->assertOk();
        $this->deleteJson("/api/shifts/{$emptyShift['id']}")->assertOk();
    }

    public function test_simplified_payment_method_and_owner_purchase_without_explicit_account(): void
    {
        Sanctum::actingAs($this->owner);

        // Create non-cash payment method without cash_bank_account_id -> auto-resolves to bank/owner account
        $pmNonCash = $this->postJson('/api/master/payment-methods', [
            'name' => 'Transfer Owner',
            'cash_flow_type' => 'non_cash',
            'is_active' => true,
        ])->assertCreated()->json('payment_method');

        $this->assertEquals($this->bankAccount->id, $pmNonCash['cash_bank_account_id']);

        // Update payment method to cash_drawer without cash_bank_account_id -> auto-resolves to cash_drawer
        $pmUpdated = $this->putJson("/api/master/payment-methods/{$pmNonCash['id']}", [
            'name' => 'Tunai Cadangan',
            'cash_flow_type' => 'cash_drawer',
            'is_active' => true,
        ])->assertOk()->json('payment_method');

        $this->assertEquals($this->drawerAccount->id, $pmUpdated['cash_bank_account_id']);

        // Create Stock In purchase funded by Dana Owner (central_transfer) without cash_bank_account_id
        $centralAccount = CashBankAccount::where('account_type', 'central_cash')->firstOrFail();
        $initialCentralBalance = (float) $centralAccount->current_balance;

        $purchase = $this->postJson('/api/purchases', [
            'expense_type' => 'raw_material_stock',
            'funding_source' => 'central_transfer',
            'items' => [
                ['raw_material_id' => $this->bijiKopi->id, 'qty' => 2, 'unit_cost' => 100000],
            ],
        ])->assertCreated()->json('purchase');

        $this->assertEquals($centralAccount->id, $purchase['cash_bank_account_id']);
        $centralAccount->refresh();
        $this->assertEquals($initialCentralBalance - 200000, (float) $centralAccount->current_balance);
    }

    public function test_open_shift_syncs_drawer_balance_when_modal_differs(): void
    {
        Sanctum::actingAs($this->kasir);
        $centralAccount = CashBankAccount::where('account_type', 'central_cash')->firstOrFail();
        $initialCentral = (float) $centralAccount->current_balance;

        // Drawer starts at 300,000; open shift with 500,000 -> +200,000 cash_in (COA 3101)
        $openResp = $this->postJson('/api/shifts/open', ['opening_cash' => 500000])
            ->assertCreated()
            ->json();

        $this->assertEquals(500000, $openResp['drawer_balance']);
        $this->assertEquals(500000, (float) $this->drawerAccount->fresh()->current_balance);
        $this->assertEquals($initialCentral, (float) $centralAccount->fresh()->current_balance);
        $this->assertDatabaseHas('cash_bank_transactions', [
            'type' => 'cash_in',
            'to_account_id' => $this->drawerAccount->id,
            'amount' => 200000,
        ]);

        // Close shift with 500,000 -> discrepancy 0, excess 200,000 recorded as cash_out (COA 3102)
        // Drawer returns cleanly to 300,000 (NOT 100,000!)
        $closeResp = $this->postJson("/api/shifts/{$openResp['shift']['id']}/close", ['actual_cash' => 500000])
            ->assertOk()
            ->json();

        $this->assertEquals(0, $closeResp['shift']['discrepancy']);
        $this->assertEquals(200000, $closeResp['owner_handover_cash']);
        $this->assertEquals(300000, $closeResp['drawer_balance']);
        $this->assertEquals(300000, (float) $this->drawerAccount->fresh()->current_balance);
        $this->assertEquals($initialCentral, (float) $centralAccount->fresh()->current_balance);
    }

    public function test_mid_shift_cash_top_up_and_drop(): void
    {
        Sanctum::actingAs($this->kasir);
        $shift = $this->postJson('/api/shifts/open', ['opening_cash' => 300000])
            ->assertCreated()
            ->json('shift');

        // Top-up +100,000 (tambah uang receh)
        $topUp = $this->postJson("/api/shifts/{$shift['id']}/adjust-cash", [
            'type' => 'top_up',
            'amount' => 100000,
            'note' => 'Tambah receh kembalian',
        ])->assertOk()->json();

        $this->assertEquals(400000, $topUp['shift']['expected_cash']);
        $this->assertEquals(100000, $topUp['shift']['cash_top_up_total']);
        $this->assertEquals(400000, $topUp['drawer_balance']);

        // Drop exceeding expected_cash (500,000 > 400,000) is rejected
        $this->postJson("/api/shifts/{$shift['id']}/adjust-cash", [
            'type' => 'drop',
            'amount' => 500000,
            'note' => 'Terlalu besar',
        ])->assertStatus(422);

        // Valid drop -50,000 to Owner
        $drop = $this->postJson("/api/shifts/{$shift['id']}/adjust-cash", [
            'type' => 'drop',
            'amount' => 50000,
            'note' => 'Setor sebagian siang',
        ])->assertOk()->json();

        $this->assertEquals(350000, $drop['shift']['expected_cash']);
        $this->assertEquals(50000, $drop['shift']['cash_drop_total']);
        $this->assertEquals(350000, $drop['drawer_balance']);
        $this->assertCount(2, $drop['shift']['cash_adjustments']);

        // Close shift with 350,000 -> discrepancy 0, handover 50,000, drawer back to 300,000
        $closeResp = $this->postJson("/api/shifts/{$shift['id']}/close", ['actual_cash' => 350000])
            ->assertOk()
            ->json();

        $this->assertEquals(0, $closeResp['shift']['discrepancy']);
        $this->assertEquals(50000, $closeResp['owner_handover_cash']);
        $this->assertEquals(300000, $closeResp['drawer_balance']);
    }

    public function test_shift_payment_method_breakdown(): void
    {
        Sanctum::actingAs($this->owner);
        $pmTransfer = PaymentMethod::create([
            'name' => 'Transfer BCA',
            'cash_flow_type' => 'non_cash',
            'cash_bank_account_id' => $this->bankAccount->id,
            'is_active' => true,
        ]);

        Sanctum::actingAs($this->kasir);
        $shift = $this->postJson('/api/shifts/open', ['opening_cash' => 300000])
            ->assertCreated()
            ->json('shift');

        // 1x Tunai = 20,000; 1x QRIS = 40,000; 1x Transfer BCA = 60,000
        $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'payment_method_id' => $this->pmTunai->id,
            'paid_amount' => 20000,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 1]],
        ])->assertCreated();

        $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'payment_method_id' => $this->pmQris->id,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 2]],
        ])->assertCreated();

        $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'payment_method_id' => $pmTransfer->id,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 3]],
        ])->assertCreated();

        $cur = $this->getJson('/api/shifts/current')->assertOk()->json('active_shift');
        $this->assertEquals(20000, $cur['cash_sales_total']);
        $this->assertEquals(100000, $cur['non_cash_sales_total']);

        $breakdown = collect($cur['payment_method_breakdown'])->keyBy('name');
        $this->assertCount(3, $breakdown);
        $this->assertEquals(20000, $breakdown['Tunai']['total']);
        $this->assertEquals(1, $breakdown['Tunai']['trx_count']);
        $this->assertEquals(40000, $breakdown['QRIS']['total']);
        $this->assertEquals(1, $breakdown['QRIS']['trx_count']);
        $this->assertEquals(60000, $breakdown['Transfer BCA']['total']);
        $this->assertEquals(1, $breakdown['Transfer BCA']['trx_count']);
    }

    public function test_sale_whatsapp_pax_and_takeaway_channel(): void
    {
        Sanctum::actingAs($this->kasir);
        $this->postJson('/api/shifts/open', ['opening_cash' => 300000])->assertCreated();

        $dineIn = $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'table_no' => '05',
            'pax_count' => 4,
            'customer_name' => 'Budi',
            'customer_whatsapp' => '081234567890',
            'payment_method_id' => $this->pmQris->id,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 2]],
        ])->assertCreated()->json('sale');

        $this->assertEquals(4, $dineIn['pax_count']);
        $this->assertEquals('081234567890', $dineIn['customer_whatsapp']);
        $this->assertNull($dineIn['takeaway_channel']);

        $takeaway = $this->postJson('/api/sales', [
            'order_type' => 'takeaway',
            'takeaway_channel' => 'ShopeeFood',
            'customer_name' => 'Rina',
            'customer_whatsapp' => '089876543210',
            'payment_method_id' => $this->pmQris->id,
            'items' => [['product_id' => $this->kopiSusu->id, 'qty' => 1]],
        ])->assertCreated()->json('sale');

        $this->assertEquals('ShopeeFood', $takeaway['takeaway_channel']);
        $this->assertNull($takeaway['pax_count']);
        $this->assertEquals('089876543210', $takeaway['customer_whatsapp']);
    }
}
