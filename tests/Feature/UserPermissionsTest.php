<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\User;
use App\Services\PermissionRegistry;
use App\Services\VoidPinService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class UserPermissionsTest extends TestCase
{
    use RefreshDatabase;

    private User $superadmin;
    private User $owner;
    private User $otherOwner;
    private User $spv;
    private User $kasir;
    private Category $category;

    protected function setUp(): void
    {
        parent::setUp();

        $this->superadmin = User::create([
            'name' => 'Superadmin',
            'email' => 'super@klassiek.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_SUPERADMIN,
            'void_pin_hash' => Hash::make('9999'),
            'is_active' => true,
        ]);

        $this->owner = User::create([
            'name' => 'Owner Satu',
            'email' => 'owner@klassiek.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_OWNER,
            'void_pin_hash' => Hash::make('1234'),
            'is_active' => true,
        ]);

        $this->otherOwner = User::create([
            'name' => 'Owner Dua',
            'email' => 'owner2@klassiek.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_OWNER,
            'is_active' => true,
        ]);

        $this->spv = User::create([
            'name' => 'SPV Test',
            'email' => 'spv@klassiek.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_SPV,
            'void_pin_hash' => Hash::make('5678'),
            'is_active' => true,
        ]);

        $this->kasir = User::create([
            'name' => 'Kasir Test',
            'email' => 'kasir@klassiek.test',
            'password' => Hash::make('password'),
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ]);

        $this->category = Category::create([
            'name' => 'Coffee',
            'badge_color' => '#B87A3D',
            'sort_order' => 1,
        ]);
    }

    public function test_default_permissions_fallback_matches_roles(): void
    {
        $this->assertTrue($this->superadmin->hasPermission('special.system_maintenance'));
        $this->assertFalse($this->owner->hasPermission('special.system_maintenance'));
        $this->assertTrue($this->owner->hasPermission('special.see_hpp'));
        $this->assertTrue($this->spv->hasPermission('special.approve_opname'));
        $this->assertFalse($this->spv->hasPermission('special.see_hpp'));
        $this->assertTrue($this->kasir->hasPermission('pos.create'));
        $this->assertFalse($this->kasir->hasPermission('master_products.read'));
        $this->assertFalse($this->kasir->hasCustomPermissions());
    }

    public function test_superadmin_can_grant_custom_crud_and_special_permissions_to_kasir(): void
    {
        Sanctum::actingAs($this->superadmin);

        // Only grant master_products.create (read must be auto-included) + special.see_hpp
        $resp = $this->putJson("/api/settings/users/{$this->kasir->id}/permissions", [
            'permissions' => ['master_products.create', 'special.see_hpp'],
        ]);

        $resp->assertOk()
            ->assertJsonPath('user.has_custom_permissions', true);

        $this->kasir->refresh();
        $this->assertContains('master_products.read', $this->kasir->effectivePermissions());
        $this->assertContains('master_products.create', $this->kasir->effectivePermissions());
        $this->assertContains('special.see_hpp', $this->kasir->effectivePermissions());
        $this->assertNotContains('master_products.delete', $this->kasir->effectivePermissions());

        // Check activity log recorded
        $this->assertDatabaseHas('activity_logs', [
            'action' => 'update_user_permissions',
            'subject_type' => 'user',
            'subject_id' => $this->kasir->id,
        ]);

        // Now act as the customized kasir
        Sanctum::actingAs($this->kasir);

        $storeResp = $this->postJson('/api/master/products', [
            'category_id' => $this->category->id,
            'sku' => 'TEST-01',
            'name' => 'Custom Kopi',
            'hpp_price' => 8000,
            'price' => 20000,
        ]);
        $storeResp->assertCreated()
            ->assertJsonPath('product.hpp_price', 8000);
        $productId = $storeResp->json('product.id');

        // Can read products & see HPP
        $this->getJson('/api/master/products')
            ->assertOk()
            ->assertJsonPath('can_see_hpp', true);

        // Cannot delete product (not granted)
        $this->deleteJson("/api/master/products/{$productId}")
            ->assertForbidden();

        // Cannot access profit-loss report without reports.read even though special.see_hpp is granted
        $this->getJson('/api/reports/profit-loss')
            ->assertForbidden();

        // Cannot access user management
        $this->getJson('/api/settings/users')
            ->assertForbidden();

        // Web SPA routes reflect custom permissions
        $this->actingAs($this->kasir, 'web')->get('/master/products')->assertOk();
        $this->actingAs($this->kasir, 'web')->get('/pengguna')->assertForbidden();
    }

    public function test_kasir_with_master_products_create_without_see_hpp_can_create_without_hpp_field(): void
    {
        Sanctum::actingAs($this->superadmin);
        $this->putJson("/api/settings/users/{$this->kasir->id}/permissions", [
            'permissions' => ['master_products.create'],
        ])->assertOk();

        $this->kasir->refresh();
        Sanctum::actingAs($this->kasir);

        $resp = $this->postJson('/api/master/products', [
            'category_id' => $this->category->id,
            'sku' => 'NO-HPP-01',
            'name' => 'Produk Tanpa HPP',
            'price' => 15000,
        ]);

        $resp->assertCreated()
            ->assertJsonMissingPath('product.hpp_price');

        $this->assertEquals(0.0, (float) Product::where('sku', 'NO-HPP-01')->first()->hpp_price);
    }

    public function test_security_rules_for_owner_and_superadmin(): void
    {
        // Superadmin permissions are locked
        Sanctum::actingAs($this->superadmin);
        $this->putJson("/api/settings/users/{$this->superadmin->id}/permissions", [
            'permissions' => ['dashboard.read'],
        ])->assertStatus(422);

        // Owner cannot modify superadmin or another owner
        Sanctum::actingAs($this->owner);
        $this->putJson("/api/settings/users/{$this->superadmin->id}/permissions", [
            'permissions' => ['dashboard.read'],
        ])->assertStatus(422);

        $this->putJson("/api/settings/users/{$this->otherOwner->id}/permissions", [
            'permissions' => ['dashboard.read'],
        ])->assertForbidden();

        // Owner cannot grant special.system_maintenance (which owner lacks)
        $this->putJson("/api/settings/users/{$this->spv->id}/permissions", [
            'permissions' => ['dashboard.read', 'special.system_maintenance'],
        ])->assertForbidden();

        // Owner can grant permissions they do hold (e.g. dashboard.read + settings.read)
        $this->putJson("/api/settings/users/{$this->spv->id}/permissions", [
            'permissions' => ['dashboard.read', 'settings.read'],
        ])->assertOk();

        // Owner meta excludes superadmin preset
        $metaResp = $this->getJson('/api/settings/permissions/meta')->assertOk();
        $this->assertNotContains('superadmin', $metaResp->json('roles'));
    }

    public function test_changing_role_preserves_custom_permissions_and_follows_default_when_null(): void
    {
        Sanctum::actingAs($this->superadmin);

        // 1. User without custom permissions follows new role default
        $this->assertNull($this->kasir->permissions);
        $this->putJson("/api/settings/users/{$this->kasir->id}", [
            'name' => $this->kasir->name,
            'email' => $this->kasir->email,
            'role' => User::ROLE_SPV,
            'is_active' => true,
        ])->assertOk();

        $this->kasir->refresh();
        $this->assertEquals(
            PermissionRegistry::defaultPermissionsForRole(User::ROLE_SPV),
            $this->kasir->effectivePermissions()
        );

        // 2. Customize permissions then change role back to kasir -> custom permissions preserved
        $this->putJson("/api/settings/users/{$this->kasir->id}/permissions", [
            'permissions' => ['dashboard.read', 'master_promos.update'],
        ])->assertOk();

        $this->putJson("/api/settings/users/{$this->kasir->id}", [
            'name' => $this->kasir->name,
            'email' => $this->kasir->email,
            'role' => User::ROLE_KASIR,
            'is_active' => true,
        ])->assertOk();

        $this->kasir->refresh();
        $this->assertEquals(
            ['dashboard.read', 'master_promos.read', 'master_promos.update'],
            $this->kasir->effectivePermissions()
        );
    }

    public function test_void_pin_authorization_follows_special_authorize_void_permission(): void
    {
        Sanctum::actingAs($this->superadmin);

        // Kasir cannot get void PIN before permission is granted
        $this->postJson("/api/settings/users/{$this->kasir->id}/void-pin", [
            'void_pin' => '4321',
        ])->assertStatus(422);

        // Grant special.authorize_void to kasir
        $this->putJson("/api/settings/users/{$this->kasir->id}/permissions", [
            'permissions' => ['pos.read', 'special.authorize_void'],
        ])->assertOk();

        // Now void PIN can be set and used to authorize
        $this->postJson("/api/settings/users/{$this->kasir->id}/void-pin", [
            'void_pin' => '4321',
        ])->assertOk();

        $service = app(VoidPinService::class);
        $authorizer = $service->authorize('4321');
        $this->assertSame($this->kasir->id, $authorizer->id);

        // Removing the permission immediately invalidates their PIN authorization
        $this->putJson("/api/settings/users/{$this->kasir->id}/permissions", [
            'permissions' => ['pos.read'],
        ])->assertOk();

        $this->expectException(ValidationException::class);
        $service->authorize('4321');
    }

    public function test_revoking_pos_create_allows_read_but_blocks_sale_creation(): void
    {
        Sanctum::actingAs($this->superadmin);
        $this->putJson("/api/settings/users/{$this->kasir->id}/permissions", [
            'permissions' => ['pos.read'],
        ])->assertOk();

        $this->kasir->refresh();
        Sanctum::actingAs($this->kasir);

        $this->getJson('/api/sales')->assertOk();
        $this->postJson('/api/sales', [])->assertForbidden();
    }
}
