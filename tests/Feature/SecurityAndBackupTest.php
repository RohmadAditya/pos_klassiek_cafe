<?php

namespace Tests\Feature;

use App\Models\CashBankAccount;
use App\Models\Category;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\RawMaterial;
use App\Models\RecipeItem;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Shift;
use App\Models\User;
use App\Services\BackupService;
use App\Services\VoidPinService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;
use Tests\TestCase;

class SecurityAndBackupTest extends TestCase
{
    use RefreshDatabase;

    private User $superadmin;
    private User $owner;
    private User $kasir;

    protected function setUp(): void
    {
        parent::setUp();

        RateLimiter::clear('void-pin-fail:guest|127.0.0.1');

        $this->superadmin = User::create([
            'name' => 'Superadmin',
            'email' => 'super@klassiek.test',
            'password' => Hash::make('secret123'),
            'role' => User::ROLE_SUPERADMIN,
            'void_pin_hash' => Hash::make('9999'),
            'is_active' => true,
        ]);

        $this->owner = User::create([
            'name' => 'Owner',
            'email' => 'owner@klassiek.test',
            'password' => Hash::make('secret123'),
            'role' => User::ROLE_OWNER,
            'void_pin_hash' => Hash::make('1234'),
            'is_active' => true,
        ]);

        $this->kasir = User::create([
            'name' => 'Kasir',
            'email' => 'kasir@klassiek.test',
            'password' => Hash::make('secret123'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);
    }

    public function test_login_endpoint_is_rate_limited(): void
    {
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/auth/login', [
                'email' => 'kasir@klassiek.test',
                'password' => 'wrong-pass',
            ])->assertStatus(422);
        }

        $this->postJson('/api/auth/login', [
            'email' => 'kasir@klassiek.test',
            'password' => 'wrong-pass',
        ])->assertStatus(429);
    }

    public function test_void_pin_endpoint_and_service_are_rate_limited(): void
    {
        $cat = Category::create(['name' => 'Coffee', 'badge_color' => '#B87A3D', 'sort_order' => 1]);
        $coa = ChartOfAccount::create(['code' => '1101', 'name' => 'Kas Laci', 'category' => 'asset']);
        $acc = CashBankAccount::create(['coa_id' => $coa->id, 'name' => 'Laci Kasir', 'account_type' => 'cash_drawer', 'current_balance' => 100000, 'is_active' => true]);
        $pm = PaymentMethod::create(['name' => 'Tunai', 'cash_flow_type' => 'cash_drawer', 'cash_bank_account_id' => $acc->id, 'is_active' => true]);
        $shift = Shift::create([
            'client_uuid' => 'shift-rl-1',
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now(),
            'opening_cash' => 100000,
            'status' => 'open',
        ]);
        $sale = Sale::create([
            'client_uuid' => 'sale-rl-1',
            'invoice_no' => 'INV-RL-001',
            'shift_id' => $shift->id,
            'user_id' => $this->kasir->id,
            'order_type' => 'dine_in',
            'payment_method_id' => $pm->id,
            'subtotal' => 20000,
            'grand_total' => 20000,
            'paid_amount' => 20000,
            'change_amount' => 0,
            'status' => 'completed',
        ]);

        Sanctum::actingAs($this->kasir);

        for ($i = 0; $i < 5; $i++) {
            $this->postJson("/api/sales/{$sale->id}/void", [
                'pin' => '0000',
                'reason' => 'Test brute force',
            ])->assertStatus(422);
        }

        // 6th attempt must be throttled with 429
        $this->postJson("/api/sales/{$sale->id}/void", [
            'pin' => '9999',
            'reason' => 'Test brute force',
        ])->assertStatus(429);

        // VoidPinService itself also blocks after 5 failed attempts (e.g. via sync/outbox)
        RateLimiter::clear("void-pin-fail:{$this->kasir->id}|127.0.0.1");
        $service = app(VoidPinService::class);
        for ($i = 0; $i < 5; $i++) {
            try {
                $service->authorize('0000');
                $this->fail('Expected ValidationException');
            } catch (ValidationException) {
                // expected
            }
        }

        $this->expectException(TooManyRequestsHttpException::class);
        $service->authorize('9999');
    }

    public function test_kasir_can_access_operasional_non_stock_web_route(): void
    {
        $this->actingAs($this->kasir, 'web')
            ->get('/operasional-non-stock')
            ->assertOk();
    }

    public function test_full_backup_and_restore_preserves_transactions_recipes_and_ledger(): void
    {
        $cat = Category::create(['name' => 'Coffee', 'badge_color' => '#B87A3D', 'sort_order' => 1]);
        $raw = RawMaterial::create(['code' => 'RM-01', 'name' => 'Biji Kopi', 'unit' => 'g', 'current_stock' => 500, 'min_stock' => 100, 'last_buy_price' => 200]);
        $product = Product::create(['category_id' => $cat->id, 'sku' => 'KPI-01', 'name' => 'Kopi Klassiek', 'hpp_price' => 4000, 'price' => 20000]);
        RecipeItem::create(['recipeable_type' => Product::class, 'recipeable_id' => $product->id, 'raw_material_id' => $raw->id, 'qty' => 20, 'unit' => 'g', 'variant_temperature' => 'all']);
        $coa = ChartOfAccount::create(['code' => '4101', 'name' => 'Pendapatan', 'category' => 'revenue']);
        $acc = CashBankAccount::create(['coa_id' => $coa->id, 'name' => 'Laci Kasir', 'account_type' => 'cash_drawer', 'current_balance' => 100000, 'is_active' => true]);
        $pm = PaymentMethod::create(['name' => 'Tunai', 'cash_flow_type' => 'cash_drawer', 'cash_bank_account_id' => $acc->id, 'is_active' => true]);
        $shift = Shift::create(['client_uuid' => 'sh-bk-1', 'shift_code' => 'S01', 'user_id' => $this->kasir->id, 'opened_at' => now(), 'opening_cash' => 100000, 'status' => 'open']);
        $sale = Sale::create([
            'client_uuid' => 'sl-bk-1',
            'invoice_no' => 'INV-BK-001',
            'shift_id' => $shift->id,
            'user_id' => $this->kasir->id,
            'order_type' => 'dine_in',
            'payment_method_id' => $pm->id,
            'subtotal' => 20000,
            'grand_total' => 20000,
            'paid_amount' => 20000,
            'change_amount' => 0,
            'status' => 'completed',
        ]);
        SaleItem::create([
            'sale_id' => $sale->id,
            'product_id' => $product->id,
            'product_name' => $product->name,
            'qty' => 1,
            'unit_price' => 20000,
            'unit_hpp_price' => 4000,
            'subtotal' => 20000,
        ]);
        LedgerEntry::create([
            'entry_date' => now(),
            'coa_id' => $coa->id,
            'account_name' => $coa->name,
            'reference_no' => 'INV-BK-001',
            'source_type' => 'sale',
            'source_id' => $sale->id,
            'description' => 'Penjualan Kopi',
            'debit' => 0,
            'credit' => 20000,
        ]);

        // Owner is forbidden
        Sanctum::actingAs($this->owner);
        $this->getJson('/api/settings/backup')->assertForbidden();
        $this->postJson('/api/settings/restore', [])->assertForbidden();

        // Superadmin exports full backup
        Sanctum::actingAs($this->superadmin);
        $backupResp = $this->getJson('/api/settings/backup')->assertOk();
        $payload = $backupResp->json();

        $this->assertSame(BackupService::APP_ID, $payload['app']);
        $this->assertSame(BackupService::FORMAT_VERSION, $payload['version']);
        $this->assertCount(1, $payload['tables']['sales']);
        $this->assertCount(1, $payload['tables']['sale_items']);
        $this->assertCount(1, $payload['tables']['recipe_items']);
        $this->assertCount(1, $payload['tables']['ledger_entries']);
        $this->assertSame(1, $payload['sales_count']);
        $this->assertSame(1, $payload['ledger_entries_count']);

        // Reject invalid restore payload without wiping data
        $this->postJson('/api/settings/restore', ['app' => 'wrong'])->assertStatus(422);
        $this->assertSame(1, Sale::count());

        // Wipe data to simulate loss
        LedgerEntry::query()->delete();
        SaleItem::query()->delete();
        Sale::query()->delete();
        RecipeItem::query()->delete();
        $this->assertSame(0, Sale::count());

        // Restore from uploaded JSON file
        $file = UploadedFile::fake()->createWithContent('backup.json', json_encode($payload));
        $restoreResp = $this->postJson('/api/settings/restore', ['file' => $file]);
        $restoreResp->assertOk()
            ->assertJsonPath('restored_counts.sales', 1)
            ->assertJsonPath('restored_counts.recipe_items', 1)
            ->assertJsonPath('restored_counts.ledger_entries', 1);

        $this->assertSame(1, Sale::count());
        $this->assertSame('INV-BK-001', Sale::first()->invoice_no);
        $this->assertSame(1, RecipeItem::count());
        $this->assertSame(1, LedgerEntry::count());
        $this->assertDatabaseHas('activity_logs', ['action' => 'system_restore']);
    }

    public function test_scheduled_backup_command_saves_prunes_lists_and_downloads(): void
    {
        Storage::fake('local');

        // Seed an old backup file (> 14 days old)
        Storage::disk('local')->put('backups/klassiek-backup-old.json', '{}');
        $oldPath = Storage::disk('local')->path('backups/klassiek-backup-old.json');
        touch($oldPath, now()->subDays(20)->getTimestamp());

        $this->artisan('klassiek:backup', ['--keep' => 14])->assertSuccessful();

        $files = Storage::disk('local')->files('backups');
        $this->assertCount(1, $files);
        $this->assertNotContains('backups/klassiek-backup-old.json', $files);

        Sanctum::actingAs($this->superadmin);
        $listResp = $this->getJson('/api/settings/backups')->assertOk();
        $filename = $listResp->json('backups.0.filename');
        $this->assertNotEmpty($filename);

        $this->getJson("/api/settings/backups/{$filename}")->assertOk();
        $this->getJson('/api/settings/backups/..%2F.env')->assertStatus(404);
        $this->getJson('/api/settings/backups/secret.txt')->assertStatus(422);
    }

    public function test_wifi_settings_can_be_saved_cleared_and_validated(): void
    {
        Sanctum::actingAs($this->kasir);
        $this->putJson('/api/settings', [
            'wifi_username' => 'Klassiek_Guest',
            'wifi_password' => 'kopi2027',
        ])->assertStatus(403);

        Sanctum::actingAs($this->superadmin);
        $this->putJson('/api/settings', [
            'wifi_username' => 'Klassiek_Guest',
            'wifi_password' => 'kopi2027',
        ])->assertOk()
            ->assertJsonPath('settings.wifi_username', 'Klassiek_Guest')
            ->assertJsonPath('settings.wifi_password', 'kopi2027');

        $this->getJson('/api/settings')
            ->assertOk()
            ->assertJsonPath('settings.wifi_username', 'Klassiek_Guest')
            ->assertJsonPath('settings.wifi_password', 'kopi2027');

        // Clearing WiFi credentials (empty strings converted to null by middleware) must succeed
        $this->putJson('/api/settings', [
            'wifi_username' => '',
            'wifi_password' => '',
        ])->assertOk()
            ->assertJsonPath('settings.wifi_username', '')
            ->assertJsonPath('settings.wifi_password', '');

        // Overlong credentials (> 100 chars) must fail validation
        $this->putJson('/api/settings', [
            'wifi_username' => str_repeat('a', 101),
            'wifi_password' => str_repeat('b', 101),
        ])->assertStatus(422)
            ->assertJsonValidationErrors(['wifi_username', 'wifi_password']);
    }
}
