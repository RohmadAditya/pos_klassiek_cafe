<?php

namespace Tests\Feature;

use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\Category;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\Purchase;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\Shift;
use App\Models\StockOpname;
use App\Models\User;
use App\Services\BackupService;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

class Wave2SecurityFixTest extends TestCase
{
    use RefreshDatabase;

    private User $superadmin;
    private User $owner;
    private User $spv;
    private User $kasir;

    private CashBankAccount $drawer;
    private CashBankAccount $bank;
    private CashBankAccount $central;
    private PaymentMethod $cashPm;
    private Product $product;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(ChartOfAccountSeeder::class);

        $this->superadmin = User::create([
            'name' => 'Superadmin W2',
            'email' => 'super-w2@klassiek.test',
            'password' => Hash::make('SuperSecret99!'),
            'role' => User::ROLE_SUPERADMIN,
            'void_pin_hash' => Hash::make('112233'),
            'is_active' => true,
        ]);

        $this->owner = User::create([
            'name' => 'Owner W2',
            'email' => 'owner-w2@klassiek.test',
            'password' => Hash::make('OwnerSecret99!'),
            'role' => User::ROLE_OWNER,
            'void_pin_hash' => Hash::make('223344'),
            'is_active' => true,
        ]);

        $this->spv = User::create([
            'name' => 'SPV W2',
            'email' => 'spv-w2@klassiek.test',
            'password' => Hash::make('SpvSecret99!'),
            'role' => User::ROLE_SPV,
            'void_pin_hash' => Hash::make('334455'),
            'is_active' => true,
        ]);

        $this->kasir = User::create([
            'name' => 'Kasir W2',
            'email' => 'kasir-w2@klassiek.test',
            'password' => Hash::make('KasirSecret99!'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);

        $coa1101 = ChartOfAccount::where('code', '1101')->firstOrFail();
        $coa1102 = ChartOfAccount::where('code', '1102')->firstOrFail();
        $coa1103 = ChartOfAccount::where('code', '1103')->firstOrFail();

        $this->drawer = CashBankAccount::create([
            'coa_id' => $coa1101->id,
            'name' => 'Kas Laci Kasir',
            'account_type' => 'cash_drawer',
            'current_balance' => 300000,
            'is_active' => true,
        ]);

        $this->central = CashBankAccount::create([
            'coa_id' => $coa1102->id,
            'name' => 'Brankas Pusat',
            'account_type' => 'central_cash',
            'current_balance' => 1000000,
            'is_active' => true,
        ]);

        $this->bank = CashBankAccount::create([
            'coa_id' => $coa1103->id,
            'name' => 'Bank BCA',
            'account_type' => 'bank_account',
            'account_number' => '888999000',
            'current_balance' => 5000000,
            'is_active' => true,
        ]);

        $this->cashPm = PaymentMethod::create([
            'cash_bank_account_id' => $this->drawer->id,
            'name' => 'Tunai',
            'cash_flow_type' => 'cash_drawer',
            'is_active' => true,
        ]);

        $cat = Category::create(['name' => 'Coffee', 'badge_color' => '#B87A3D', 'sort_order' => 1]);
        $this->product = Product::create([
            'category_id' => $cat->id,
            'sku' => 'KLS-W2-01',
            'name' => 'Kopi Klassiek',
            'hpp_price' => 6000,
            'price' => 20000,
            'is_available' => true,
        ]);
    }

    /** FIN-01, FIN-02, FIN-03, FIN-04, FIN-05, FIN-06, FIN-08 */
    public function test_finance_reversing_entries_audit_logs_shift_lock_and_guards(): void
    {
        Sanctum::actingAs($this->owner);

        // FIN-04: Creating an account with opening balance creates balanced ledger entry & audit log
        $accResp = $this->postJson('/api/cash-bank/accounts', [
            'name' => 'Bank Mandiri Baru',
            'account_type' => 'bank_account',
            'current_balance' => 500000,
        ])->assertCreated();
        $accId = $accResp->json('account.id');

        $this->assertDatabaseHas('ledger_entries', [
            'source_type' => 'opening_balance',
            'source_id' => $accId,
            'debit' => 500000,
        ]);
        $this->assertDatabaseHas('activity_logs', [
            'action' => 'create_cash_bank_account',
            'subject_id' => $accId,
        ]);

        // FIN-08: Cannot deactivate cash_drawer or delete account with non-zero balance
        $this->putJson("/api/cash-bank/accounts/{$this->drawer->id}", [
            'name' => 'Kas Laci Kasir',
            'is_active' => false,
        ])->assertStatus(422);
        $this->deleteJson("/api/cash-bank/accounts/{$accId}")->assertStatus(422);

        // FIN-05: Cannot transfer more than available balance (prevent negative balance)
        $this->postJson('/api/cash-bank/transfer', [
            'from_account_id' => $this->drawer->id,
            'to_account_id' => $this->bank->id,
            'amount' => 9999999,
        ])->assertStatus(422);

        // FIN-06: Cannot use Cash/Bank COA (1103) as contra COA in non-cashier transaction
        $coaBank = ChartOfAccount::where('code', '1103')->firstOrFail();
        $this->postJson('/api/cash-bank/non-cashier', [
            'type' => 'cash_in',
            'account_id' => $this->bank->id,
            'coa_id' => $coaBank->id,
            'amount' => 100000,
            'description' => 'Invalid contra COA',
        ])->assertStatus(422);

        // FIN-01: Deleting a transfer uses reversing ledger entry + marks void + records audit log
        $trf = $this->postJson('/api/cash-bank/transfer', [
            'from_account_id' => $this->drawer->id,
            'to_account_id' => $this->bank->id,
            'amount' => 100000,
            'description' => 'Setor Owner',
        ])->assertCreated()->json('transaction');

        // FIN-03: SPV cannot edit/delete Owner's transfer or transfer between bank & central vault
        Sanctum::actingAs($this->spv);
        $this->deleteJson("/api/cash-bank/transactions/{$trf['id']}")->assertForbidden();
        $this->postJson('/api/cash-bank/transfer', [
            'from_account_id' => $this->central->id,
            'to_account_id' => $this->bank->id,
            'amount' => 50000,
        ])->assertForbidden();

        // Owner voids transfer -> reversing ledger entry posted, transaction preserved as status=void
        Sanctum::actingAs($this->owner);
        $this->deleteJson("/api/cash-bank/transactions/{$trf['id']}")->assertOk();
        $this->assertDatabaseHas('cash_bank_transactions', [
            'id' => $trf['id'],
            'status' => 'void',
        ]);
        $this->assertDatabaseHas('ledger_entries', [
            'source_type' => 'cash_transfer_reversal',
            'source_id' => $trf['id'],
        ]);
        $this->assertDatabaseHas('activity_logs', [
            'action' => 'void_cash_bank_transaction',
            'subject_id' => $trf['id'],
        ]);

        // FIN-02: System shift transaction cannot be deleted via /cash-bank
        $shift = Shift::create([
            'client_uuid' => (string) Str::uuid(),
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now(),
            'opening_cash' => 300000,
            'expected_cash' => 300000,
            'status' => 'open',
        ]);
        $shiftAdj = $this->postJson("/api/shifts/{$shift->id}/adjust-cash", [
            'type' => 'top_up',
            'amount' => 50000,
            'note' => 'Tambah receh',
        ])->assertOk()->json('transaction');

        $this->deleteJson("/api/cash-bank/transactions/{$shiftAdj['id']}")->assertStatus(422);
    }

    /** POS-03 & POS-05: Reject sales on closed shift & non-owner cash void on closed shift */
    public function test_pos03_pos05_closed_shift_sale_and_non_owner_void_blocked(): void
    {
        $closedShift = Shift::create([
            'client_uuid' => (string) Str::uuid(),
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now()->subHours(4),
            'closed_at' => now()->subHour(),
            'opening_cash' => 300000,
            'expected_cash' => 300000,
            'actual_cash' => 300000,
            'status' => 'closed',
        ]);

        Sanctum::actingAs($this->kasir);

        // POS-03: Cannot create sale targeting a closed shift
        $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'shift_id' => $closedShift->id,
            'payment_method_id' => $this->cashPm->id,
            'paid_amount' => 20000,
            'items' => [['product_id' => $this->product->id, 'qty' => 1]],
        ])->assertStatus(422);

        // POS-05: SPV PIN cannot authorize void of cash sale belonging to a closed shift
        $sale = Sale::create([
            'client_uuid' => (string) Str::uuid(),
            'invoice_no' => 'INV-CLOSED-01',
            'order_type' => 'dine_in',
            'shift_id' => $closedShift->id,
            'user_id' => $this->kasir->id,
            'payment_method_id' => $this->cashPm->id,
            'subtotal' => 20000,
            'grand_total' => 20000,
            'paid_amount' => 20000,
            'change_amount' => 0,
            'status' => 'completed',
        ]);

        $this->postJson("/api/sales/{$sale->id}/void", [
            'pin' => '334455', // SPV PIN
            'reason' => 'Coba void shift tutup dengan PIN SPV',
        ])->assertStatus(422);

        // Owner PIN is permitted to authorize closed-shift void
        $this->postJson("/api/sales/{$sale->id}/void", [
            'pin' => '223344', // Owner PIN
            'reason' => 'Koreksi resmi oleh Owner',
        ])->assertOk();
    }

    /** WH-02, WH-03, WH-05, MST-02, MST-03 */
    public function test_warehouse_purchase_opname_sod_and_master_guards(): void
    {
        $closedShift = Shift::create([
            'client_uuid' => (string) Str::uuid(),
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now()->subHours(5),
            'closed_at' => now()->subHour(),
            'opening_cash' => 300000,
            'expected_cash' => 300000,
            'actual_cash' => 300000,
            'status' => 'closed',
        ]);

        $inactiveBank = CashBankAccount::create([
            'coa_id' => $this->bank->coa_id,
            'name' => 'Bank Tutup',
            'account_type' => 'bank_account',
            'current_balance' => 0,
            'is_active' => false,
        ]);

        // WH-02: Owner cannot use inactive account or cash_drawer for central_transfer, nor closed shift_id
        Sanctum::actingAs($this->owner);
        $this->postJson('/api/purchases', [
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'central_transfer',
            'cash_bank_account_id' => $inactiveBank->id,
            'total_amount' => 10000,
            'expense_notes' => 'Test inactive',
        ])->assertStatus(422);

        $this->postJson('/api/purchases', [
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'central_transfer',
            'cash_bank_account_id' => $this->drawer->id,
            'total_amount' => 10000,
            'expense_notes' => 'Test wrong account type',
        ])->assertStatus(422);

        $this->postJson('/api/purchases', [
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'cash_drawer',
            'shift_id' => $closedShift->id,
            'total_amount' => 10000,
            'expense_notes' => 'Test closed shift',
        ])->assertStatus(422);

        // WH-03: Cannot edit a cash_drawer purchase tied to a closed shift
        $closedPur = Purchase::create([
            'purchase_no' => 'PUR-CLOSED-01',
            'purchase_date' => now()->subHours(2),
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'cash_drawer',
            'cash_bank_account_id' => $this->drawer->id,
            'shift_id' => $closedShift->id,
            'user_id' => $this->kasir->id,
            'total_amount' => 15000,
            'expense_notes' => 'Es batu shift tutup',
            'status' => 'active',
        ]);
        $this->putJson("/api/purchases/{$closedPur->id}", [
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'cash_drawer',
            'total_amount' => 20000,
            'expense_notes' => 'Revisi setelah tutup',
        ])->assertStatus(422);

        // WH-05: SPV cannot self-approve their own draft stock opname (Segregation of Duties)
        RawMaterial::create([
            'code' => 'RM-SOD',
            'name' => 'Susu Segar',
            'unit' => 'ml',
            'current_stock' => 1000,
            'min_stock' => 100,
            'last_buy_price' => 20,
        ]);
        Sanctum::actingAs($this->spv);
        $opDraft = $this->postJson('/api/warehouse/opnames', [
            'notes' => 'Draft oleh SPV',
        ])->assertCreated()->json('opname');

        $this->postJson("/api/warehouse/opnames/{$opDraft['id']}/approve")->assertStatus(422);

        // MST-02: Promo percentage > 100% or valid_until < valid_from rejected
        Sanctum::actingAs($this->owner);
        $this->postJson('/api/master/promos', [
            'code' => 'OVER100',
            'name' => 'Diskon 150%',
            'discount_type' => 'percentage',
            'discount_value' => 150,
        ])->assertStatus(422);

        $this->postJson('/api/master/promos', [
            'code' => 'BADDATE',
            'name' => 'Tanggal terbalik',
            'discount_type' => 'percentage',
            'discount_value' => 10,
            'valid_from' => '2026-12-31',
            'valid_until' => '2026-12-01',
        ])->assertStatus(422);

        // MST-03: PaymentMethod cannot link inactive account or mismatched cash_flow_type
        $this->postJson('/api/master/payment-methods', [
            'name' => 'QRIS Salah Akun',
            'cash_flow_type' => 'non_cash',
            'cash_bank_account_id' => $this->drawer->id,
        ])->assertStatus(422);

        $this->postJson('/api/master/payment-methods', [
            'name' => 'QRIS Nonaktif',
            'cash_flow_type' => 'non_cash',
            'cash_bank_account_id' => $inactiveBank->id,
        ])->assertStatus(422);
    }

    /** SYS-01, SYS-02, SYS-03: Backup HMAC verification, remember_token stripped, resetSystem requires password & preserves credentials */
    public function test_sys01_sys02_sys03_backup_hmac_and_reset_hardening(): void
    {
        Sanctum::actingAs($this->superadmin);

        // Export includes HMAC signature and strips remember_token
        $backupResp = $this->getJson('/api/settings/backup')->assertOk();
        $payload = $backupResp->json();
        $this->assertNotEmpty($payload['signature'] ?? null);
        $this->assertSame('hmac-sha256', $payload['signature_algo'] ?? null);
        foreach ($payload['tables']['users'] as $u) {
            $this->assertArrayNotHasKey('remember_token', $u);
        }

        // Tampering with backup payload invalidates HMAC and is rejected (422)
        $tampered = $payload;
        $tampered['tables']['users'][0]['name'] = 'Hacker Superadmin';
        $tamperedFile = UploadedFile::fake()->createWithContent('tampered.json', json_encode($tampered));
        $this->postJson('/api/settings/restore', ['file' => $tamperedFile])->assertStatus(422);

        // Missing signature rejected
        $unsigned = $payload;
        unset($unsigned['signature']);
        $unsignedFile = UploadedFile::fake()->createWithContent('unsigned.json', json_encode($unsigned));
        $this->postJson('/api/settings/restore', ['file' => $unsignedFile])->assertStatus(422);

        // SYS-03: resetSystem requires valid current_password and preserves existing user passwords
        $this->postJson('/api/settings/reset', [])->assertStatus(422);
        $this->postJson('/api/settings/reset', ['current_password' => 'wrong-pass'])->assertStatus(422);

        $this->postJson('/api/settings/reset', ['current_password' => 'SuperSecret99!'])->assertOk();
        $this->superadmin->refresh();
        $this->assertTrue(Hash::check('SuperSecret99!', $this->superadmin->password));
        $this->assertFalse(Hash::check('password', $this->superadmin->password));
    }

    /** RPT-01, RPT-04, RPT-06: CSV/XLSX formula injection neutralized, type whitelist enforced, no-store headers present */
    public function test_rpt01_rpt04_rpt06_formula_injection_whitelist_and_headers(): void
    {
        $shift = Shift::create([
            'client_uuid' => (string) Str::uuid(),
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now(),
            'opening_cash' => 300000,
            'expected_cash' => 300000,
            'status' => 'open',
        ]);

        Sale::create([
            'client_uuid' => (string) Str::uuid(),
            'invoice_no' => 'INV-FMLA-01',
            'order_type' => 'dine_in',
            'customer_name' => '=SUM(1,2)',
            'table_no' => '+1+1',
            'shift_id' => $shift->id,
            'user_id' => $this->kasir->id,
            'payment_method_id' => $this->cashPm->id,
            'subtotal' => 20000,
            'grand_total' => 20000,
            'paid_amount' => 20000,
            'change_amount' => 0,
            'status' => 'completed',
        ]);

        Sanctum::actingAs($this->owner);

        // RPT-04: Unknown export type rejected with 404
        $this->getJson('/api/reports/export/unknown-type')->assertNotFound();
        $this->getJson('/api/reports/export-excel/bad*sheet')->assertNotFound();

        // RPT-01 & RPT-06: CSV neutralizes formula injection and includes no-store + nosniff
        $csvResp = $this->get('/api/reports/export/sales-void?format=csv')->assertOk();
        $this->assertStringContainsString('no-store', strtolower((string) $csvResp->headers->get('Cache-Control')));
        $this->assertSame('nosniff', strtolower((string) $csvResp->headers->get('X-Content-Type-Options')));
        $csvBody = $csvResp->streamedContent();
        $this->assertStringContainsString("'=SUM(1,2)", $csvBody);
        $this->assertStringContainsString("'+1+1", $csvBody);

        // RPT-01 & RPT-06: XLSX stores formula-looking strings as TYPE_STRING prefixed with '
        $xlsxResp = $this->get('/api/reports/export-excel/sales-void')->assertOk();
        $this->assertStringContainsString('no-store', strtolower((string) $xlsxResp->headers->get('Cache-Control')));
        $this->assertSame('nosniff', strtolower((string) $xlsxResp->headers->get('X-Content-Type-Options')));

        $tmp = tempnam(sys_get_temp_dir(), 'w2_xlsx_');
        file_put_contents($tmp, $xlsxResp->streamedContent());
        $sheet = IOFactory::load($tmp)->getActiveSheet();
        unlink($tmp);

        $foundCustomerCell = null;
        foreach ($sheet->getRowIterator(5) as $row) {
            foreach ($row->getCellIterator() as $cell) {
                if (str_contains((string) $cell->getValue(), 'SUM(1,2)')) {
                    $foundCustomerCell = $cell;
                    break 2;
                }
            }
        }
        $this->assertNotNull($foundCustomerCell);
        $this->assertSame(DataType::TYPE_STRING, $foundCustomerCell->getDataType());
        $this->assertStringStartsWith("'", (string) $foundCustomerCell->getValue());
    }
}
