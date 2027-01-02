<?php

namespace Tests\Feature;

use App\Models\CashBankAccount;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\RawMaterial;
use App\Models\User;
use App\Models\WarehouseMovement;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OpeningStockTest extends TestCase
{
    use RefreshDatabase;

    protected User $owner;
    protected User $spv;
    protected User $kasir;
    protected CashBankAccount $kasPusat;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ChartOfAccountSeeder::class);

        $coa1102 = ChartOfAccount::where('code', '1102')->firstOrFail();
        $this->kasPusat = CashBankAccount::create([
            'name' => 'Kas Pusat',
            'account_type' => 'main_cash',
            'coa_id' => $coa1102->id,
            'current_balance' => 5000000,
        ]);

        $this->owner = User::create([
            'name' => 'Owner Klassiek',
            'email' => 'owner@opening.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_OWNER,
            'is_active' => true,
        ]);
        $this->spv = User::create([
            'name' => 'SPV Klassiek',
            'email' => 'spv@opening.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_SPV,
            'is_active' => true,
        ]);
        $this->kasir = User::create([
            'name' => 'Kasir Klassiek',
            'email' => 'kasir@opening.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);
    }

    public function test_owner_can_record_batch_opening_stock_with_inventory_equity_journal_only(): void
    {
        Sanctum::actingAs($this->owner);

        $kopi = RawMaterial::create([
            'code' => 'BHN-OPEN-1',
            'name' => 'Biji Kopi House Blend',
            'unit' => 'kg',
            'current_stock' => 0,
            'min_stock' => 1,
            'standard_cost' => 180000,
            'last_buy_price' => 0,
        ]);

        $susu = RawMaterial::create([
            'code' => 'BHN-OPEN-2',
            'name' => 'Susu UHT Full Cream',
            'unit' => 'ml',
            'current_stock' => 1000, // Existing stock (Opsi 2: adds +qty)
            'min_stock' => 500,
            'standard_cost' => 22,
            'last_buy_price' => 20,
        ]);

        $resp = $this->postJson('/api/warehouse/opening-stock', [
            'opening_date' => now()->toDateString(),
            'notes' => 'Saldo awal gudang pembukaan',
            'items' => [
                ['raw_material_id' => $kopi->id, 'qty' => 2.5, 'unit_cost' => 175000], // 437,500
                ['raw_material_id' => $susu->id, 'qty' => 5000, 'unit_cost' => 20],    // 100,000
            ],
        ])->assertCreated();

        $refNo = $resp->json('opening_stock.reference_no');
        $this->assertStringStartsWith('OPEN-', $refNo);
        $this->assertEquals(537500, (float) $resp->json('opening_stock.total_value'));

        // Stock updated (+qty), standard_cost untouched, last_buy_price populated only when 0
        $kopi->refresh();
        $susu->refresh();
        $this->assertEquals(2.5, (float) $kopi->current_stock);
        $this->assertEquals(180000, (float) $kopi->standard_cost);
        $this->assertEquals(175000, (float) $kopi->last_buy_price);

        $this->assertEquals(6000, (float) $susu->current_stock);
        $this->assertEquals(22, (float) $susu->standard_cost);
        $this->assertEquals(20, (float) $susu->last_buy_price);

        // Warehouse movements logged as opening_stock
        $this->assertEquals(2, WarehouseMovement::where('type', 'opening_stock')->count());
        $susuMove = WarehouseMovement::where('raw_material_id', $susu->id)->where('type', 'opening_stock')->firstOrFail();
        $this->assertEquals(1000, (float) $susuMove->stock_before);
        $this->assertEquals(6000, (float) $susuMove->stock_after);

        // Double-entry journal: Debit 1201 / Credit 3101 = 537,500
        $coa1201 = ChartOfAccount::where('code', '1201')->firstOrFail();
        $coa3101 = ChartOfAccount::where('code', '3101')->firstOrFail();
        $this->assertEquals(
            537500,
            (float) LedgerEntry::where('reference_no', $refNo)->where('coa_id', $coa1201->id)->sum('debit')
        );
        $this->assertEquals(
            537500,
            (float) LedgerEntry::where('reference_no', $refNo)->where('coa_id', $coa3101->id)->sum('credit')
        );

        // Cash/Bank untouched & P&L unaffected
        $this->assertEquals(5000000, (float) $this->kasPusat->fresh()->current_balance);
        $plResp = $this->getJson('/api/reports/profit-loss')->assertOk();
        $this->assertEquals(0, (float) $plResp->json('summary.net_profit'));

        // Warehouse report includes opening_stock
        $whReport = $this->getJson('/api/reports/warehouse')->assertOk();
        $kopiRow = collect($whReport->json('items'))->firstWhere('raw_material_id', $kopi->id);
        $this->assertEquals(2.5, (float) $kopiRow['opening_stock']);
        $this->assertEquals(2.5, (float) $kopiRow['end_stock']);
    }

    public function test_creating_raw_material_with_initial_stock_records_opening_movement_and_ledger(): void
    {
        Sanctum::actingAs($this->owner);

        $resp = $this->postJson('/api/master/raw-materials', [
            'code' => 'BHN-NEW-OPEN',
            'name' => 'Sirup Hazelnut',
            'unit' => 'ml',
            'current_stock' => 750,
            'min_stock' => 200,
            'standard_cost' => 120,
            'last_buy_price' => 100,
        ])->assertCreated();

        $matId = $resp->json('raw_material.id');
        $this->assertEquals(750, (float) $resp->json('raw_material.current_stock'));

        $this->assertTrue(
            WarehouseMovement::where('raw_material_id', $matId)
                ->where('type', 'opening_stock')
                ->where('qty', 750)
                ->exists()
        );

        $coa1201 = ChartOfAccount::where('code', '1201')->firstOrFail();
        $coa3101 = ChartOfAccount::where('code', '3101')->firstOrFail();
        $this->assertEquals(75000, (float) LedgerEntry::where('source_type', 'opening_stock')->where('coa_id', $coa1201->id)->sum('debit'));
        $this->assertEquals(75000, (float) LedgerEntry::where('source_type', 'opening_stock')->where('coa_id', $coa3101->id)->sum('credit'));
    }

    public function test_kasir_and_spv_cannot_record_opening_stock(): void
    {
        $mat = RawMaterial::create([
            'code' => 'BHN-GUARD',
            'name' => 'Gula Cair',
            'unit' => 'ml',
            'current_stock' => 0,
            'min_stock' => 100,
            'standard_cost' => 20,
            'last_buy_price' => 20,
        ]);

        foreach ([$this->kasir, $this->spv] as $user) {
            Sanctum::actingAs($user);
            $this->postJson('/api/warehouse/opening-stock', [
                'items' => [['raw_material_id' => $mat->id, 'qty' => 500, 'unit_cost' => 20]],
            ])->assertForbidden();
        }
    }
}
