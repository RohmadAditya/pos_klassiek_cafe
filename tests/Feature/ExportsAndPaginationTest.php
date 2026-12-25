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
}
