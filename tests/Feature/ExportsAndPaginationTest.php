<?php

namespace Tests\Feature;

use App\Models\ActivityLog;
use App\Models\User;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ExportsAndPaginationTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;
    private User $spv;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ChartOfAccountSeeder::class);

        $this->owner = User::create([
            'name' => 'Owner Export',
            'email' => 'owner-export@klassiek.test',
            'password' => Hash::make('secret123'),
            'role' => User::ROLE_OWNER,
            'is_active' => true,
        ]);

        $this->spv = User::create([
            'name' => 'SPV Export',
            'email' => 'spv-export@klassiek.test',
            'password' => Hash::make('secret123'),
            'role' => User::ROLE_SPV,
            'is_active' => true,
        ]);
    }

    public function test_excel_and_pdf_exports_work_and_respect_hpp_guards(): void
    {
        Sanctum::actingAs($this->owner);

        // Excel profit-loss via ?format=xlsx
        $xlsxResp = $this->get('/api/reports/export/profit-loss?format=xlsx&start_date=2026-01-01&end_date=2026-12-31');
        $xlsxResp->assertOk();
        $this->assertStringContainsString(
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            (string) $xlsxResp->headers->get('Content-Type')
        );
        $xlsxContent = $xlsxResp->streamedContent();
        $this->assertStringStartsWith('PK', $xlsxContent); // XLSX is a ZIP archive

        // PDF profit-loss via explicit route
        $pdfResp = $this->get('/api/reports/export-pdf/profit-loss?start_date=2026-01-01&end_date=2026-12-31');
        $pdfResp->assertOk();
        $this->assertStringContainsString('application/pdf', (string) $pdfResp->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF-', $pdfResp->getContent());

        // Warehouse & sales-void exports succeed for SPV
        Sanctum::actingAs($this->spv);
        $this->get('/api/reports/export-excel/warehouse')->assertOk();
        $this->get('/api/reports/export-pdf/sales-void')->assertOk();

        // Restricted reports blocked for SPV in both Excel and PDF
        $this->getJson('/api/reports/export-excel/profit-loss')->assertForbidden();
        $this->getJson('/api/reports/export-pdf/profit-loss')->assertForbidden();
        $this->getJson('/api/reports/export/cogs?format=xlsx')->assertForbidden();
        $this->getJson('/api/reports/export/general-ledger?format=pdf')->assertForbidden();
    }

    public function test_activity_logs_supports_pagination_and_filters(): void
    {
        for ($i = 1; $i <= 35; $i++) {
            ActivityLog::create([
                'user_id' => $i % 2 === 0 ? $this->owner->id : $this->spv->id,
                'action' => $i <= 5 ? 'update_product_price' : 'create_user',
                'subject_type' => 'test',
                'subject_id' => $i,
                'old_values_json' => ['index' => $i],
                'new_values_json' => ['note' => "log-{$i}"],
                'created_at' => now()->subDays($i),
            ]);
        }

        Sanctum::actingAs($this->owner);

        // Page 1 & Page 2
        $p1 = $this->getJson('/api/activity-logs?per_page=20&page=1')->assertOk();
        $p1->assertJsonCount(20, 'logs')
            ->assertJsonPath('pagination.current_page', 1)
            ->assertJsonPath('pagination.last_page', 2)
            ->assertJsonPath('pagination.total', 35);

        $p2 = $this->getJson('/api/activity-logs?per_page=20&page=2')->assertOk();
        $p2->assertJsonCount(15, 'logs')
            ->assertJsonPath('pagination.current_page', 2);

        // Filter by action
        $byAction = $this->getJson('/api/activity-logs?action=update_product_price')->assertOk();
        $byAction->assertJsonPath('pagination.total', 5);

        // Filter by user_id
        $byUser = $this->getJson("/api/activity-logs?user_id={$this->owner->id}")->assertOk();
        $this->assertSame(17, $byUser->json('pagination.total'));

        // Filter by search
        $bySearch = $this->getJson('/api/activity-logs?search=log-12')->assertOk();
        $bySearch->assertJsonPath('pagination.total', 1);

        // Returns available filter options
        $this->assertCount(2, $p1->json('filters.users'));
        $this->assertContains('update_product_price', $p1->json('filters.actions'));
    }

    public function test_sales_purchases_and_shifts_return_pagination_metadata(): void
    {
        Sanctum::actingAs($this->owner);

        $this->getJson('/api/sales')
            ->assertOk()
            ->assertJsonStructure(['sales', 'pagination' => ['current_page', 'last_page', 'per_page', 'total', 'from', 'to']]);

        $this->getJson('/api/purchases')
            ->assertOk()
            ->assertJsonStructure(['purchases', 'accounts', 'pagination' => ['current_page', 'last_page', 'per_page', 'total', 'from', 'to']]);

        $this->getJson('/api/shifts')
            ->assertOk()
            ->assertJsonStructure(['shifts', 'pagination' => ['current_page', 'last_page', 'per_page', 'total', 'from', 'to']]);

        $this->getJson('/api/warehouse/movements')
            ->assertOk()
            ->assertJsonStructure(['movements', 'raw_materials', 'pagination' => ['current_page', 'last_page', 'per_page', 'total', 'from', 'to']]);
    }

    public function test_warehouse_movements_supports_pagination_and_filters(): void
    {
        $rmA = \App\Models\RawMaterial::create(['code' => 'RM-A', 'name' => 'Susu UHT', 'unit' => 'ml', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 20]);
        $rmB = \App\Models\RawMaterial::create(['code' => 'RM-B', 'name' => 'Biji Kopi', 'unit' => 'g', 'current_stock' => 500, 'min_stock' => 100, 'last_buy_price' => 200]);

        for ($i = 1; $i <= 30; $i++) {
            $mv = \App\Models\WarehouseMovement::create([
                'raw_material_id' => $i <= 10 ? $rmA->id : $rmB->id,
                'user_id' => $this->owner->id,
                'type' => $i % 2 === 0 ? 'stock_in' : 'stock_out',
                'qty' => 10,
                'stock_before' => 100,
                'stock_after' => $i % 2 === 0 ? 110 : 90,
                'reference_type' => 'manual',
                'notes' => "mutasi-{$i}",
            ]);
            $mv->created_at = now()->subDays($i);
            $mv->save();
        }

        Sanctum::actingAs($this->owner);

        $p1 = $this->getJson('/api/warehouse/movements?per_page=15&page=1')->assertOk();
        $p1->assertJsonCount(15, 'movements')
            ->assertJsonPath('pagination.total', 30)
            ->assertJsonPath('pagination.last_page', 2);

        $byMaterial = $this->getJson("/api/warehouse/movements?raw_material_id={$rmA->id}")->assertOk();
        $byMaterial->assertJsonPath('pagination.total', 10);

        $byType = $this->getJson('/api/warehouse/movements?type=stock_in')->assertOk();
        $byType->assertJsonPath('pagination.total', 15);

        $bySearch = $this->getJson('/api/warehouse/movements?search=mutasi-12')->assertOk();
        $bySearch->assertJsonPath('pagination.total', 1);

        $start = now()->subDays(5)->toDateString();
        $end = now()->toDateString();
        $byDate = $this->getJson("/api/warehouse/movements?start_date={$start}&end_date={$end}")->assertOk();
        $byDate->assertJsonPath('pagination.total', 5);
    }

    public function test_reports_accuracy_filters_and_unified_exports(): void
    {
        $coaCash = \App\Models\ChartOfAccount::where('code', '1101')->firstOrFail();
        $coaRev = \App\Models\ChartOfAccount::where('code', '4101')->firstOrFail();
        $coaOtherInc = \App\Models\ChartOfAccount::where('code', '4201')->firstOrFail();
        $coaUtil = \App\Models\ChartOfAccount::where('code', '5202')->firstOrFail();

        $bankAcc = \App\Models\CashBankAccount::create([
            'name' => 'Bank BCA Test',
            'account_type' => 'bank',
            'coa_id' => $coaCash->id,
            'current_balance' => 1000000,
            'is_active' => true,
        ]);

        // 1. General Ledger opening balance & normal balance side
        \App\Models\LedgerEntry::create([
            'coa_id' => $coaCash->id,
            'entry_date' => '2026-01-10 10:00:00',
            'reference_no' => 'PRIOR-1',
            'source_type' => 'manual',
            'source_id' => 1,
            'account_name' => $coaCash->name,
            'debit' => 50000,
            'credit' => 0,
            'description' => 'Prior debit',
        ]);
        \App\Models\LedgerEntry::create([
            'coa_id' => $coaCash->id,
            'entry_date' => '2026-02-05 10:00:00',
            'reference_no' => 'CUR-1',
            'source_type' => 'manual',
            'source_id' => 2,
            'account_name' => $coaCash->name,
            'debit' => 20000,
            'credit' => 5000,
            'description' => 'Period movement',
        ]);
        \App\Models\LedgerEntry::create([
            'coa_id' => $coaRev->id,
            'entry_date' => '2026-01-15 10:00:00',
            'reference_no' => 'REV-PRIOR',
            'source_type' => 'manual',
            'source_id' => 3,
            'account_name' => $coaRev->name,
            'debit' => 0,
            'credit' => 100000,
            'description' => 'Prior revenue',
        ]);

        // 2. Historical Warehouse end_stock & asset_value + POS/Manual split
        $rm = \App\Models\RawMaterial::create([
            'code' => 'RM-HIST',
            'name' => 'Gula Aren',
            'unit' => 'ml',
            'current_stock' => 600,
            'min_stock' => 100,
            'last_buy_price' => 100,
        ]);
        $mvPos = \App\Models\WarehouseMovement::create([
            'raw_material_id' => $rm->id,
            'user_id' => $this->owner->id,
            'type' => 'stock_out',
            'qty' => 200,
            'stock_before' => 1000,
            'stock_after' => 800,
            'reference_type' => 'sale',
            'notes' => 'POS cut',
        ]);
        $mvPos->created_at = '2026-02-10 12:00:00';
        $mvPos->save();

        $mvManual = \App\Models\WarehouseMovement::create([
            'raw_material_id' => $rm->id,
            'user_id' => $this->owner->id,
            'type' => 'stock_out',
            'qty' => 100,
            'stock_before' => 800,
            'stock_after' => 700,
            'reference_type' => 'stock_out_manual',
            'notes' => 'Bar pull',
        ]);
        $mvManual->created_at = '2026-02-12 12:00:00';
        $mvManual->save();

        $mvAfter = \App\Models\WarehouseMovement::create([
            'raw_material_id' => $rm->id,
            'user_id' => $this->owner->id,
            'type' => 'stock_out',
            'qty' => 100,
            'stock_before' => 700,
            'stock_after' => 600,
            'reference_type' => 'stock_out_manual',
            'notes' => 'March pull',
        ]);
        $mvAfter->created_at = '2026-03-05 12:00:00';
        $mvAfter->save();

        // 3. Profit & Loss & Cash Flow with non-cashier income & expense
        \App\Models\CashBankTransaction::create([
            'trx_no' => 'NC-IN-1',
            'trx_date' => '2026-02-10 09:00:00',
            'type' => 'cash_in',
            'to_account_id' => $bankAcc->id,
            'coa_id' => $coaOtherInc->id,
            'amount' => 30000,
            'description' => 'Pendapatan lain test',
            'user_id' => $this->owner->id,
            'status' => 'posted',
        ]);
        \App\Models\CashBankTransaction::create([
            'trx_no' => 'NC-OUT-1',
            'trx_date' => '2026-02-11 09:00:00',
            'type' => 'cash_out',
            'from_account_id' => $bankAcc->id,
            'coa_id' => $coaUtil->id,
            'amount' => 10000,
            'description' => 'Listrik test',
            'user_id' => $this->owner->id,
            'status' => 'posted',
        ]);

        // 4. Sales & Void filtering + voided_at range
        $pm = \App\Models\PaymentMethod::create([
            'name' => 'QRIS Test',
            'cash_flow_type' => 'non_cash',
            'cash_bank_account_id' => $bankAcc->id,
            'is_active' => true,
        ]);
        $shift = \App\Models\Shift::create([
            'client_uuid' => (string) \Illuminate\Support\Str::uuid(),
            'shift_code' => 'SHF-TEST-01',
            'user_id' => $this->spv->id,
            'opened_at' => '2026-01-31 08:00:00',
            'opening_cash' => 200000,
            'expected_cash' => 200000,
            'status' => 'open',
        ]);
        $voidedSale = \App\Models\Sale::create([
            'client_uuid' => (string) \Illuminate\Support\Str::uuid(),
            'invoice_no' => 'INV-VOID-PREV',
            'order_type' => 'takeaway',
            'customer_name' => 'Budi',
            'shift_id' => $shift->id,
            'user_id' => $this->spv->id,
            'payment_method_id' => $pm->id,
            'subtotal' => 25000,
            'discount_amount' => 0,
            'tax_amount' => 0,
            'grand_total' => 25000,
            'paid_amount' => 25000,
            'change_amount' => 0,
            'status' => 'void',
            'void_authorized_by' => $this->owner->id,
            'void_reason' => 'Salah input',
            'voided_at' => '2026-02-15 14:00:00',
        ]);
        $voidedSale->created_at = '2026-01-31 23:00:00';
        $voidedSale->save();

        Sanctum::actingAs($this->owner);

        // Verify GL opening & closing balances (debit-normal vs credit-normal)
        $glAsset = $this->getJson("/api/reports/general-ledger?start_date=2026-02-01&end_date=2026-02-28&coa_id={$coaCash->id}")->assertOk();
        $this->assertEquals(50000, $glAsset->json('opening_balance'));
        $this->assertEquals(65000, $glAsset->json('closing_balance'));
        $this->assertSame('debit', $glAsset->json('normal_balance'));

        $glRev = $this->getJson("/api/reports/general-ledger?start_date=2026-02-01&end_date=2026-02-28&coa_id={$coaRev->id}")->assertOk();
        $this->assertEquals(100000, $glRev->json('opening_balance'));
        $this->assertSame('credit', $glRev->json('normal_balance'));

        // Verify historical Warehouse end_stock = 700 (600 current + 100 March pull) and asset_value = 700 * 100 = 70000
        $wh = $this->getJson('/api/reports/warehouse?start_date=2026-02-01&end_date=2026-02-28')->assertOk();
        $item = $wh->json('items.0');
        $this->assertEquals(1000, $item['start_stock']);
        $this->assertEquals(200, $item['stock_out_pos']);
        $this->assertEquals(100, $item['stock_out_manual']);
        $this->assertEquals(700, $item['end_stock']);
        $this->assertEquals(70000, $item['asset_value']);

        // Verify Profit & Loss fields & inverted date range swap
        $pl = $this->getJson('/api/reports/profit-loss?start_date=2026-02-28&end_date=2026-02-01')->assertOk();
        $this->assertSame('2026-02-01', $pl->json('period.start'));
        $this->assertEquals(30000, $pl->json('other_income'));
        $this->assertEquals(10000, $pl->json('utility_salary_rent'));
        $this->assertEquals(20000, $pl->json('net_operating_profit'));
        $this->assertArrayHasKey('previous_period', $pl->json());

        // Verify Sales-Void voided_at inclusion + filter
        $sv = $this->getJson("/api/reports/sales-void?start_date=2026-02-01&end_date=2026-02-28&payment_method_id={$pm->id}&order_type=takeaway")->assertOk();
        $this->assertSame(1, $sv->json('summary.void_count'));
        $this->assertSame('INV-VOID-PREV', $sv->json('voids.0.invoice_no'));

        // Verify unified CSV export contains UTF-8 BOM and void audit columns
        $csvResp = $this->get('/api/reports/export/sales-void?format=csv&start_date=2026-02-01&end_date=2026-02-28')->assertOk();
        $csv = $csvResp->streamedContent();
        $this->assertStringStartsWith("\xEF\xBB\xBF", $csv);
        $this->assertStringContainsString('Otorisasi PIN', $csv);
        $this->assertStringContainsString('Salah input', $csv);

        // Verify cash-flow CSV includes non-cashier rows matching net_cash_flow
        $cfCsv = $this->get('/api/reports/export/cash-flow?format=csv&start_date=2026-02-01&end_date=2026-02-28')->assertOk()->streamedContent();
        $this->assertStringContainsString('Pemasukan Non-Kasir ke Bank / Brankas', $cfCsv);
        $this->assertStringContainsString('20000', $cfCsv);
    }
}
