<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\RawMaterial;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class IndonesianValidationMessagesTest extends TestCase
{
    use RefreshDatabase;

    protected User $superadmin;
    protected User $owner;

    protected function setUp(): void
    {
        parent::setUp();

        $this->superadmin = User::create([
            'name' => 'Superadmin Validasi',
            'email' => 'superadmin@validasi.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_SUPERADMIN,
            'is_active' => true,
        ]);
        $this->owner = User::create([
            'name' => 'Owner Validasi',
            'email' => 'owner@validasi.test',
            'password' => Hash::make('password123'),
            'role' => User::ROLE_OWNER,
            'is_active' => true,
        ]);
    }

    public function test_default_validation_messages_use_indonesian_and_friendly_attributes(): void
    {
        $this->assertSame('id', app()->getLocale());

        Sanctum::actingAs($this->owner);

        $cat = Category::create([
            'name' => 'Espresso Based',
            'slug' => 'espresso-based',
            'sort_order' => 1,
        ]);

        // Duplicate raw material code
        RawMaterial::create([
            'code' => 'BHN-VAL',
            'name' => 'Susu',
            'unit' => 'ml',
            'current_stock' => 0,
            'min_stock' => 10,
        ]);

        $dup = $this->postJson('/api/master/raw-materials', [
            'code' => 'BHN-VAL',
            'name' => 'Susu Duplikat',
            'unit' => 'ml',
            'min_stock' => 10,
        ])->assertStatus(422);

        $this->assertSame('Kode sudah digunakan.', $dup->json('errors.code.0'));

        // Missing & out-of-range product fields
        $prod = $this->postJson('/api/master/products', [
            'category_id' => $cat->id,
            'sku' => '',
            'name' => 'Latte',
            'hpp_price' => 5000,
            'hpp_buffer_pct' => 150,
            'price' => 25000,
        ])->assertStatus(422);

        $this->assertSame('SKU wajib diisi.', $prod->json('errors.sku.0'));
        $this->assertSame('Buffer HPP (%) tidak boleh lebih dari 100.', $prod->json('errors.hpp_buffer_pct.0'));
    }

    public function test_regex_validation_messages_explain_expected_format(): void
    {
        Sanctum::actingAs($this->superadmin);

        // badge_color regex on categories
        $catResp = $this->postJson('/api/master/categories', [
            'name' => 'Signature',
            'badge_color' => 'coklat',
        ])->assertStatus(422);

        $this->assertSame(
            'Warna badge harus menggunakan format HEX 6 digit (contoh: #B87A3D).',
            $catResp->json('errors.badge_color.0')
        );

        // void_pin regex on user store
        $userResp = $this->postJson('/api/settings/users', [
            'name' => 'Kasir Baru',
            'email' => 'kasirbaru@validasi.test',
            'password' => 'secret123',
            'role' => User::ROLE_KASIR,
            'void_pin' => '12',
        ])->assertStatus(422);

        $this->assertSame(
            'PIN Void harus terdiri dari 4 sampai 6 digit angka.',
            $userResp->json('errors.void_pin.0')
        );

        // pin regex used in offline void authorization
        $validator = Validator::make(['pin' => 'abc'], [
            'pin' => ['required', 'string', 'regex:/^\d{4,6}$/'],
        ]);
        $this->assertTrue($validator->fails());
        $this->assertSame(
            'PIN otorisasi harus terdiri dari 4 sampai 6 digit angka.',
            $validator->errors()->first('pin')
        );
    }

    public function test_array_item_validation_messages_use_one_based_position(): void
    {
        Sanctum::actingAs($this->owner);

        $mat = RawMaterial::create([
            'code' => 'BHN-ARR',
            'name' => 'Kopi Gayo',
            'unit' => 'gram',
            'current_stock' => 100,
            'min_stock' => 10,
        ]);

        // Row 1 (index 0) valid, Row 2 (index 1) has qty=0, Row 3 (index 2) has invalid raw_material_id
        $resp = $this->postJson('/api/warehouse/opening-stock', [
            'items' => [
                ['raw_material_id' => $mat->id, 'qty' => 10, 'unit_cost' => 100],
                ['raw_material_id' => $mat->id, 'qty' => 0, 'unit_cost' => 100],
                ['raw_material_id' => 999999, 'qty' => 5, 'unit_cost' => 100],
            ],
        ])->assertStatus(422);

        $qtyErr = $resp->json('errors')['items.1.qty'][0] ?? '';
        $matErr = $resp->json('errors')['items.2.raw_material_id'][0] ?? '';

        $this->assertSame('Jumlah (qty) pada baris ke-2 harus lebih besar dari 0.', $qtyErr);
        $this->assertSame('Bahan baku pada baris ke-3 yang dipilih tidak valid atau tidak ditemukan.', $matErr);
        $this->assertStringNotContainsString('items.1', $qtyErr);
        $this->assertStringNotContainsString('items.2', $matErr);

        // First row (index 0) should render as "baris ke-1"
        $respFirst = $this->postJson('/api/warehouse/opnames', [
            'items' => [
                ['raw_material_id' => $mat->id, 'physical_stock' => -5],
            ],
        ])->assertStatus(422);

        $this->assertSame(
            'Stok fisik pada baris ke-1 minimal harus 0.',
            $respFirst->json('errors')['items.0.physical_stock'][0] ?? ''
        );
    }
}
