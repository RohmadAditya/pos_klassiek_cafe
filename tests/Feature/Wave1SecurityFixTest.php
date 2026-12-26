<?php

namespace Tests\Feature;

use App\Models\CashBankAccount;
use App\Models\Category;
use App\Models\ChartOfAccount;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\Purchase;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\User;
use Database\Seeders\ChartOfAccountSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class Wave1SecurityFixTest extends TestCase
{
    use RefreshDatabase;

    private User $superadmin;
    private User $owner;
    private User $spv;
    private User $kasir;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(ChartOfAccountSeeder::class);

        $this->superadmin = User::create([
            'name' => 'Superadmin Wave1',
            'email' => 'super-w1@klassiek.test',
            'password' => Hash::make('StrongPass123!'),
            'role' => User::ROLE_SUPERADMIN,
            'void_pin_hash' => Hash::make('112233'),
            'is_active' => true,
        ]);

        $this->owner = User::create([
            'name' => 'Owner Wave1',
            'email' => 'owner-w1@klassiek.test',
            'password' => Hash::make('StrongPass123!'),
            'role' => User::ROLE_OWNER,
            'void_pin_hash' => Hash::make('223344'),
            'is_active' => true,
        ]);

        $this->spv = User::create([
            'name' => 'SPV Wave1',
            'email' => 'spv-w1@klassiek.test',
            'password' => Hash::make('StrongPass123!'),
            'role' => User::ROLE_SPV,
            'void_pin_hash' => Hash::make('334455'),
            'is_active' => true,
        ]);

        $this->kasir = User::create([
            'name' => 'Kasir Wave1',
            'email' => 'kasir-w1@klassiek.test',
            'password' => Hash::make('StrongPass123!'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);
    }

    /** AUTH-01: SPV with users.update cannot self-promote to owner or deactivate self */
    public function test_auth01_spv_with_users_update_cannot_promote_self_to_owner(): void
    {
        $this->spv->update(['permissions' => ['users.read', 'users.update', 'dashboard.read']]);
        Sanctum::actingAs($this->spv);

        $this->putJson("/api/settings/users/{$this->spv->id}", [
            'name' => $this->spv->name,
            'email' => $this->spv->email,
            'role' => User::ROLE_OWNER,
            'is_active' => true,
        ])->assertStatus(422);

        $this->spv->refresh();
        $this->assertSame(User::ROLE_SPV, $this->spv->role);

        // Cannot deactivate own account
        $this->putJson("/api/settings/users/{$this->spv->id}", [
            'name' => $this->spv->name,
            'email' => $this->spv->email,
            'role' => User::ROLE_SPV,
            'is_active' => false,
        ])->assertStatus(422);
    }

    /** AUTH-02: Kasir with users.create cannot create higher role or set void_pin */
    public function test_auth02_low_privilege_user_cannot_create_higher_role_or_set_void_pin(): void
    {
        $this->kasir->update(['permissions' => ['users.read', 'users.create', 'pos.read']]);
        Sanctum::actingAs($this->kasir);

        $this->postJson('/api/settings/users', [
            'name' => 'Rogue SPV',
            'email' => 'rogue-spv@klassiek.test',
            'password' => 'secret123',
            'role' => User::ROLE_SPV,
            'void_pin' => '998877',
        ])->assertForbidden();

        // Even SPV with users.create + limited permissions cannot create a role with permissions SPV lacks
        $this->spv->update(['permissions' => ['users.read', 'users.create']]);
        Sanctum::actingAs($this->spv);

        $this->postJson('/api/settings/users', [
            'name' => 'Unauthorized Kasir',
            'email' => 'unauth-kasir@klassiek.test',
            'password' => 'secret123',
            'role' => User::ROLE_KASIR,
        ])->assertForbidden();
    }

    /** AUTH-03: SPV with users.update cannot overwrite Owner Void PIN */
    public function test_auth03_spv_cannot_overwrite_owner_void_pin(): void
    {
        $this->spv->update(['permissions' => ['users.read', 'users.update', 'special.authorize_void']]);
        Sanctum::actingAs($this->spv);

        $originalHash = $this->owner->void_pin_hash;

        $this->postJson("/api/settings/users/{$this->owner->id}/void-pin", [
            'void_pin' => '999999',
        ])->assertForbidden();

        $this->owner->refresh();
        $this->assertSame($originalHash, $this->owner->void_pin_hash);
    }

    /** AUTH-04: Rotating X-Forwarded-For headers must not bypass login rate limiting */
    public function test_auth04_spoofed_x_forwarded_for_cannot_bypass_login_rate_limit(): void
    {
        $email = 'kasir-w1@klassiek.test';
        RateLimiter::clear(strtolower($email) . '|127.0.0.1');

        for ($i = 1; $i <= 5; $i++) {
            $this->withHeaders(['X-Forwarded-For' => "198.51.100.{$i}"])
                ->postJson('/api/auth/login', [
                    'email' => $email,
                    'password' => 'wrong-password',
                ])->assertStatus(422);
        }

        $this->withHeaders(['X-Forwarded-For' => '198.51.100.99'])
            ->postJson('/api/auth/login', [
                'email' => $email,
                'password' => 'wrong-password',
            ])->assertStatus(429);
    }

    /** POS-01: Client tax_amount (zero or negative) and synced_from_offline cannot manipulate PB1 or grand_total */
    public function test_pos01_client_cannot_manipulate_tax_amount_via_sales_or_outbox(): void
    {
        Setting::setValue('pb1_enabled', '1');
        Setting::setValue('pb1_rate', '10');

        [$product, $paymentMethod, $drawer, $shift] = $this->seedBasicPosFixtures();

        Sanctum::actingAs($this->kasir);

        // 1. Direct POST /api/sales with tax_amount=0 and synced_from_offline=true must still charge 10% PB1
        $resp = $this->postJson('/api/sales', [
            'order_type' => 'dine_in',
            'shift_id' => $shift->id,
            'payment_method_id' => $paymentMethod->id,
            'paid_amount' => 30000,
            'tax_amount' => 0,
            'synced_from_offline' => true,
            'items' => [['product_id' => $product->id, 'qty' => 1]],
        ])->assertCreated();

        $this->assertEquals(20000.0, (float) $resp->json('sale.subtotal'));
        $this->assertEquals(2000.0, (float) $resp->json('sale.tax_amount'));
        $this->assertEquals(22000.0, (float) $resp->json('sale.grand_total'));

        // 2. Outbox sync with negative tax_amount must still compute +2000 PB1 server-side
        $balanceBefore = (float) $drawer->fresh()->current_balance;
        $syncResp = $this->postJson('/api/sync/outbox', [
            'queue' => [[
                'id' => 'q-neg-tax',
                'action' => 'create_sale',
                'payload' => [
                    'client_uuid' => (string) Str::uuid(),
                    'order_type' => 'dine_in',
                    'shift_id' => $shift->id,
                    'payment_method_id' => $paymentMethod->id,
                    'paid_amount' => 22000,
                    'tax_amount' => -50000,
                    'items' => [['product_id' => $product->id, 'qty' => 1]],
                ],
            ]],
        ])->assertOk();

        $this->assertSame('synced', $syncResp->json('results.0.status'));
        $this->assertEquals(2000.0, (float) $syncResp->json('results.0.sale.tax_amount'));
        $this->assertEquals(22000.0, (float) $syncResp->json('results.0.sale.grand_total'));
        $this->assertEquals($balanceBefore + 22000.0, (float) $drawer->fresh()->current_balance);
    }

    /** POS-02 & WH-06: Outbox enforces per-action permissions and payload validation; shifts/sync enforces granular perms */
    public function test_pos02_wh06_outbox_and_shift_sync_enforce_per_action_permissions_and_validation(): void
    {
        [, , , $shift] = $this->seedBasicPosFixtures();
        $material = RawMaterial::create([
            'code' => 'RM-W1',
            'name' => 'Gula Aren',
            'unit' => 'gram',
            'current_stock' => 1000,
            'min_stock' => 100,
            'last_buy_price' => 50,
        ]);

        // Restrict kasir strictly to pos.create only
        $this->kasir->update(['permissions' => ['pos.create']]);
        Sanctum::actingAs($this->kasir);

        $resp = $this->postJson('/api/sync/outbox', [
            'queue' => [
                [
                    'id' => 'q-open',
                    'action' => 'open_shift',
                    'payload' => ['opening_cash' => 100000],
                ],
                [
                    'id' => 'q-close',
                    'action' => 'close_shift',
                    'payload' => ['shift_id' => $shift->id, 'actual_cash' => 100000],
                ],
                [
                    'id' => 'q-void',
                    'action' => 'void_sale',
                    'payload' => ['sale_id' => 999, 'pin' => '112233', 'reason' => 'Test'],
                ],
                [
                    'id' => 'q-stock',
                    'action' => 'stock_out',
                    'payload' => ['items' => [['raw_material_id' => $material->id, 'qty' => 100]]],
                ],
            ],
        ])->assertOk();

        $this->assertSame(0, $resp->json('synced_count'));
        foreach ($resp->json('results') as $row) {
            $this->assertSame('error', $row['status']);
            $this->assertSame(403, $row['code']);
        }
        $this->assertEquals(1000.0, (float) $material->fresh()->current_stock);

        // User with only shift.create cannot close shift via /api/shifts/sync
        $this->kasir->update(['permissions' => ['shift.create']]);
        Sanctum::actingAs($this->kasir);

        $this->postJson('/api/shifts/sync', [
            'client_uuid' => $shift->client_uuid,
            'opening_cash' => 100000,
            'actual_cash' => 100000,
            'status' => 'closed',
        ])->assertForbidden();
    }

    /** WH-01: Kasir & SPV cannot hard-delete purchases without PIN; Owner cannot delete voided purchases */
    public function test_wh01_purchase_hard_delete_blocked_for_kasir_spv_and_voided_records(): void
    {
        [, , $drawer, $shift] = $this->seedBasicPosFixtures();

        $purchase = Purchase::create([
            'purchase_no' => 'PUR-W1-001',
            'purchase_date' => now(),
            'expense_type' => 'operational_petty_cash',
            'funding_source' => 'cash_drawer',
            'cash_bank_account_id' => $drawer->id,
            'shift_id' => $shift->id,
            'user_id' => $this->kasir->id,
            'total_amount' => 15000,
            'expense_notes' => 'Beli es batu',
            'status' => 'active',
        ]);

        // Kasir has purchases_non_stock.delete by default, but DELETE must be 403
        Sanctum::actingAs($this->kasir);
        $this->deleteJson("/api/purchases/{$purchase->id}")->assertForbidden();
        $this->assertDatabaseHas('purchases', ['id' => $purchase->id]);

        // SPV also forbidden from hard-deleting purchases
        Sanctum::actingAs($this->spv);
        $this->deleteJson("/api/purchases/{$purchase->id}")->assertForbidden();

        // Owner cannot hard-delete a voided purchase
        $purchase->update(['status' => 'void']);
        Sanctum::actingAs($this->owner);
        $this->deleteJson("/api/purchases/{$purchase->id}")->assertStatus(422);
        $this->assertDatabaseHas('purchases', ['id' => $purchase->id]);
    }

    /** MST-01 & FE-01: Category badge_color rejects XSS/CSS injection payloads */
    public function test_mst01_fe01_category_badge_color_enforces_strict_hex_format(): void
    {
        Sanctum::actingAs($this->owner);

        // XSS payload via single quote breakout in inline handler
        $this->postJson('/api/master/categories', [
            'name' => 'Kopi',
            'badge_color' => "');alert(1)//",
        ])->assertStatus(422);

        // CSS injection payload
        $this->postJson('/api/master/categories', [
            'name' => 'Kopi',
            'badge_color' => '#fff;opacity:0',
        ])->assertStatus(422);

        // Valid 6-digit hex passes
        $created = $this->postJson('/api/master/categories', [
            'name' => 'Kopi Valid',
            'badge_color' => '#3E2415',
        ])->assertCreated();

        $catId = $created->json('category.id');
        $this->putJson("/api/master/categories/{$catId}", [
            'name' => 'Kopi Valid',
            'badge_color' => "'+alert(1)+'",
        ])->assertStatus(422);
    }

    private function seedBasicPosFixtures(): array
    {
        $coaDrawer = ChartOfAccount::where('code', '1101')->firstOrFail();
        $drawer = CashBankAccount::create([
            'coa_id' => $coaDrawer->id,
            'name' => 'Laci Kasir',
            'account_type' => 'cash_drawer',
            'current_balance' => 300000,
            'is_active' => true,
        ]);
        $pm = PaymentMethod::create([
            'name' => 'Tunai',
            'cash_flow_type' => 'cash_drawer',
            'cash_bank_account_id' => $drawer->id,
            'is_active' => true,
        ]);
        $cat = Category::create([
            'name' => 'Coffee',
            'badge_color' => '#B87A3D',
            'sort_order' => 1,
        ]);
        $product = Product::create([
            'category_id' => $cat->id,
            'sku' => 'KLS-W1-01',
            'name' => 'Kopi Susu',
            'hpp_price' => 7000,
            'price' => 20000,
            'is_available' => true,
        ]);
        $shift = Shift::create([
            'client_uuid' => (string) Str::uuid(),
            'shift_code' => 'S01',
            'user_id' => $this->kasir->id,
            'opened_at' => now(),
            'opening_cash' => 300000,
            'expected_cash' => 300000,
            'status' => 'open',
        ]);

        return [$product, $pm, $drawer, $shift];
    }
}
