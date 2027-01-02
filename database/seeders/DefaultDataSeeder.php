<?php

namespace Database\Seeders;

use App\Models\CashBankAccount;
use App\Models\Category;
use App\Models\ChartOfAccount;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\Promo;
use App\Models\RawMaterial;
use App\Models\Setting;
use App\Models\Supplier;
use App\Models\User;
use App\Services\AccountingLedgerService;
use App\Services\CashBankService;
use App\Services\InventoryService;
use App\Services\PosTransactionService;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class DefaultDataSeeder extends Seeder
{
    public function run(bool $seedDefaultUsers = true): void
    {
        $this->call(ChartOfAccountSeeder::class);

        // 1. Seed Settings
        $defaults = [
            'cafe_name' => 'KLASSIEK',
            'cafe_subtitle' => 'authentic coffee and traditional drinks',
            'cafe_address' => 'Jl. Klassiek Heritage No. 18, Yogyakarta',
            'cafe_phone' => '(0274) 555-0198',
            'receipt_footer' => 'Terima kasih telah berkunjung ke Klassiek.',
            'wifi_username' => '',
            'wifi_password' => '',
            'printer_mode' => 'bluetooth_escpos',
            'auto_print' => '0',
            'pb1_enabled' => '0',
            'pb1_rate' => '10',
            'default_drawer_float' => '300000',
            'default_hpp_buffer_pct' => '0',
        ];
        foreach ($defaults as $key => $val) {
            Setting::setValue($key, $val);
        }

        // 2. Seed Users (4 RBAC Roles) — never overwrite existing passwords/PINs when called from system reset
        if ($seedDefaultUsers || User::count() === 0) {
            $superadmin = User::updateOrCreate(['email' => 'superadmin@klassiek.id'], [
                'name' => 'Bima Pratama',
                'password' => Hash::make('password'),
                'role' => User::ROLE_SUPERADMIN,
                'void_pin_hash' => Hash::make('112233'),
                'is_active' => true,
            ]);

            $owner = User::updateOrCreate(['email' => 'owner@klassiek.id'], [
                'name' => 'Raden Aditya',
                'password' => Hash::make('password'),
                'role' => User::ROLE_OWNER,
                'void_pin_hash' => Hash::make('223344'),
                'is_active' => true,
            ]);

            $spv = User::updateOrCreate(['email' => 'spv@klassiek.id'], [
                'name' => 'Sari Kusuma',
                'password' => Hash::make('password'),
                'role' => User::ROLE_SPV,
                'void_pin_hash' => Hash::make('123456'),
                'is_active' => true,
            ]);

            $kasir = User::updateOrCreate(['email' => 'kasir@klassiek.id'], [
                'name' => 'Dina Lestari',
                'password' => Hash::make('password'),
                'role' => User::ROLE_KASIR,
                'void_pin_hash' => null,
                'is_active' => true,
            ]);
        } else {
            $superadmin = User::where('role', User::ROLE_SUPERADMIN)->first() ?? User::firstOrFail();
            $owner = User::where('role', User::ROLE_OWNER)->first() ?? $superadmin;
            $spv = User::where('role', User::ROLE_SPV)->first() ?? $owner;
            $kasir = User::where('role', User::ROLE_KASIR)->first() ?? $spv;
        }

        // 3. Cash & Bank Accounts
        $coa1101 = ChartOfAccount::where('code', '1101')->firstOrFail();
        $coa1102 = ChartOfAccount::where('code', '1102')->firstOrFail();
        $coa1103 = ChartOfAccount::where('code', '1103')->firstOrFail();
        $coa3101 = ChartOfAccount::where('code', '3101')->firstOrFail();

        $drawerAccount = CashBankAccount::updateOrCreate(['name' => 'Kas Laci Kasir'], [
            'coa_id' => $coa1101->id,
            'account_type' => 'cash_drawer',
            'account_number' => null,
            'current_balance' => 300000,
            'is_active' => true,
        ]);

        $centralAccount = CashBankAccount::updateOrCreate(['name' => 'Kas Pusat / Brankas Tunai'], [
            'coa_id' => $coa1102->id,
            'account_type' => 'central_cash',
            'account_number' => null,
            'current_balance' => 2500000,
            'is_active' => true,
        ]);

        $bankAccount = CashBankAccount::updateOrCreate(['name' => 'Rekening Bank BCA'], [
            'coa_id' => $coa1103->id,
            'account_type' => 'bank_account',
            'account_number' => '8820194410',
            'current_balance' => 12000000,
            'is_active' => true,
        ]);

        // Record opening equity balance in Ledger if empty
        $ledger = app(AccountingLedgerService::class);
        if ($coa3101->ledgerEntries()->count() === 0) {
            $ledger->postEntries(
                'INIT-CAPITAL',
                'initial_capital',
                null,
                now()->subDays(5),
                [
                    ['coa' => $coa1101, 'debit' => 300000, 'description' => 'Modal awal Kas Laci Kasir'],
                    ['coa' => $coa1102, 'debit' => 2500000, 'description' => 'Modal awal Brankas Tunai'],
                    ['coa' => $coa1103, 'debit' => 12000000, 'description' => 'Modal awal Rekening Bank BCA'],
                    ['coa' => $coa3101, 'credit' => 14800000, 'description' => 'Setoran Modal Awal Pemilik Klassiek'],
                ]
            );
        }

        // 4. Payment Methods
        $pmTunai = PaymentMethod::updateOrCreate(['name' => 'Tunai'], [
            'cash_bank_account_id' => $drawerAccount->id,
            'cash_flow_type' => 'cash_drawer',
            'is_active' => true,
        ]);
        $pmQris = PaymentMethod::updateOrCreate(['name' => 'QRIS'], [
            'cash_bank_account_id' => $bankAccount->id,
            'cash_flow_type' => 'non_cash',
            'is_active' => true,
        ]);
        PaymentMethod::updateOrCreate(['name' => 'Debit BCA'], [
            'cash_bank_account_id' => $bankAccount->id,
            'cash_flow_type' => 'non_cash',
            'is_active' => true,
        ]);
        PaymentMethod::updateOrCreate(['name' => 'Transfer Bank'], [
            'cash_bank_account_id' => $bankAccount->id,
            'cash_flow_type' => 'non_cash',
            'is_active' => true,
        ]);

        // 5. Categories
        $catKopiPanas = Category::updateOrCreate(['name' => 'Kopi Panas'], ['badge_color' => '#3E2415', 'sort_order' => 1]);
        $catKopiDingin = Category::updateOrCreate(['name' => 'Es Kopi Susu'], ['badge_color' => '#6E4528', 'sort_order' => 2]);
        $catNonKopi = Category::updateOrCreate(['name' => 'Teh & Non-Kopi'], ['badge_color' => '#6E5849', 'sort_order' => 3]);
        $catRoti = Category::updateOrCreate(['name' => 'Roti Bakar'], ['badge_color' => '#9E652E', 'sort_order' => 4]);

        // 6. Products (13 Menu dari Excel Buku Resep Klassiek Cafe)
        $productsData = [
            ['category_id' => $catKopiPanas->id, 'sku' => 'KLS-KP-01', 'name' => 'Kopi Tubruk Klassiek', 'hpp_price' => 3000, 'price' => 12000, 'has_variants' => false],
            ['category_id' => $catKopiPanas->id, 'sku' => 'KLS-KP-02', 'name' => 'Kopi Tubruk Susu Klassiek', 'hpp_price' => 3500, 'price' => 15000, 'has_variants' => false],
            ['category_id' => $catKopiPanas->id, 'sku' => 'KLS-KP-03', 'name' => 'Vietnam Drip', 'hpp_price' => 4500, 'price' => 16000, 'has_variants' => false],
            ['category_id' => $catKopiDingin->id, 'sku' => 'KLS-EK-01', 'name' => 'Es Kopi Susu Gula Aren', 'hpp_price' => 7000, 'price' => 18000, 'has_variants' => false],
            ['category_id' => $catKopiDingin->id, 'sku' => 'KLS-EK-02', 'name' => 'Es Kopi Susu Butterscotch', 'hpp_price' => 8000, 'price' => 20000, 'has_variants' => false],
            ['category_id' => $catKopiDingin->id, 'sku' => 'KLS-EK-03', 'name' => 'Es Kopi Susu Salted Caramel', 'hpp_price' => 8000, 'price' => 20000, 'has_variants' => false],
            ['category_id' => $catKopiDingin->id, 'sku' => 'KLS-EK-04', 'name' => 'Es Kopi Susu', 'hpp_price' => 6500, 'price' => 17000, 'has_variants' => false],
            ['category_id' => $catNonKopi->id, 'sku' => 'KLS-NK-01', 'name' => 'Es Teh Jumbo', 'hpp_price' => 2500, 'price' => 8000, 'has_variants' => false],
            ['category_id' => $catNonKopi->id, 'sku' => 'KLS-NK-02', 'name' => 'Matcha Latte', 'hpp_price' => 9500, 'price' => 22000, 'has_variants' => false],
            ['category_id' => $catNonKopi->id, 'sku' => 'KLS-NK-03', 'name' => 'Coklat Klasziek', 'hpp_price' => 5500, 'price' => 16000, 'has_variants' => false],
            ['category_id' => $catRoti->id, 'sku' => 'KLS-RB-01', 'name' => 'Roti Bakar Coklat', 'hpp_price' => 6000, 'price' => 15000, 'has_variants' => false],
            ['category_id' => $catRoti->id, 'sku' => 'KLS-RB-02', 'name' => 'Roti Bakar Keju', 'hpp_price' => 7000, 'price' => 16000, 'has_variants' => false],
            ['category_id' => $catRoti->id, 'sku' => 'KLS-RB-03', 'name' => 'Roti Bakar Srikaya', 'hpp_price' => 6500, 'price' => 15000, 'has_variants' => false],
        ];
        $createdProducts = [];
        foreach ($productsData as $p) {
            $createdProducts[$p['sku']] = Product::updateOrCreate(['sku' => $p['sku']], array_merge($p, ['is_available' => true]));
        }

        // 7. Raw Materials (19 Bahan Baku dari Excel Buku Resep Klassiek Cafe)
        $rawBijiKopi = RawMaterial::updateOrCreate(['code' => 'BHN-001'], ['name' => 'Biji Kopi', 'unit' => 'gram', 'current_stock' => 5000, 'min_stock' => 1000, 'last_buy_price' => 145, 'standard_cost' => 145]);
        $rawGulaPasir = RawMaterial::updateOrCreate(['code' => 'BHN-002'], ['name' => 'Gula Pasir', 'unit' => 'gram', 'current_stock' => 5000, 'min_stock' => 1000, 'last_buy_price' => 18, 'standard_cost' => 18]);
        $rawAirPanas = RawMaterial::updateOrCreate(['code' => 'BHN-003'], ['name' => 'Air Panas', 'unit' => 'ml', 'current_stock' => 50000, 'min_stock' => 5000, 'last_buy_price' => 1, 'standard_cost' => 1]);
        $rawAirBiasa = RawMaterial::updateOrCreate(['code' => 'BHN-004'], ['name' => 'Air Biasa', 'unit' => 'ml', 'current_stock' => 50000, 'min_stock' => 5000, 'last_buy_price' => 1, 'standard_cost' => 1]);
        $rawSkm = RawMaterial::updateOrCreate(['code' => 'BHN-005'], ['name' => 'Susu SKM', 'unit' => 'gram', 'current_stock' => 3000, 'min_stock' => 500, 'last_buy_price' => 35, 'standard_cost' => 35]);
        $rawEspresso = RawMaterial::updateOrCreate(['code' => 'BHN-006'], ['name' => 'Espresso', 'unit' => 'ml', 'current_stock' => 3000, 'min_stock' => 500, 'last_buy_price' => 90, 'standard_cost' => 90]);
        $rawSusuUht = RawMaterial::updateOrCreate(['code' => 'BHN-007'], ['name' => 'Susu UHT Full Cream', 'unit' => 'ml', 'current_stock' => 10000, 'min_stock' => 2000, 'last_buy_price' => 20, 'standard_cost' => 20]);
        $rawSirupAren = RawMaterial::updateOrCreate(['code' => 'BHN-008'], ['name' => 'Sirup Gula Aren', 'unit' => 'ml', 'current_stock' => 2000, 'min_stock' => 500, 'last_buy_price' => 45, 'standard_cost' => 45]);
        $rawEsBatu = RawMaterial::updateOrCreate(['code' => 'BHN-009'], ['name' => 'Es Batu', 'unit' => 'gram', 'current_stock' => 15000, 'min_stock' => 3000, 'last_buy_price' => 5, 'standard_cost' => 5]);
        $rawTehHitam = RawMaterial::updateOrCreate(['code' => 'BHN-010'], ['name' => 'Teh Hitam Seduh Pekat', 'unit' => 'ml', 'current_stock' => 5000, 'min_stock' => 1000, 'last_buy_price' => 10, 'standard_cost' => 10]);
        $rawSirupButter = RawMaterial::updateOrCreate(['code' => 'BHN-011'], ['name' => 'Sirup Butterscotch', 'unit' => 'ml', 'current_stock' => 1500, 'min_stock' => 300, 'last_buy_price' => 110, 'standard_cost' => 110]);
        $rawSirupCaramel = RawMaterial::updateOrCreate(['code' => 'BHN-012'], ['name' => 'Sirup Salted Caramel', 'unit' => 'ml', 'current_stock' => 1500, 'min_stock' => 300, 'last_buy_price' => 110, 'standard_cost' => 110]);
        $rawMatcha = RawMaterial::updateOrCreate(['code' => 'BHN-013'], ['name' => 'Powder Matcha', 'unit' => 'gram', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 250, 'standard_cost' => 250]);
        $rawCoklat = RawMaterial::updateOrCreate(['code' => 'BHN-014'], ['name' => 'Powder Coklat', 'unit' => 'gram', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 150, 'standard_cost' => 150]);
        $rawMeses = RawMaterial::updateOrCreate(['code' => 'BHN-015'], ['name' => 'Meses Coklat', 'unit' => 'gram', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 80, 'standard_cost' => 80]);
        $rawRoti = RawMaterial::updateOrCreate(['code' => 'BHN-016'], ['name' => 'Roti', 'unit' => 'pcs', 'current_stock' => 100, 'min_stock' => 20, 'last_buy_price' => 2500, 'standard_cost' => 2500]);
        $rawMentega = RawMaterial::updateOrCreate(['code' => 'BHN-017'], ['name' => 'Mentega', 'unit' => 'gram', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 60, 'standard_cost' => 60]);
        $rawKeju = RawMaterial::updateOrCreate(['code' => 'BHN-018'], ['name' => 'Keju Balok', 'unit' => 'gram', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 120, 'standard_cost' => 120]);
        $rawSrikaya = RawMaterial::updateOrCreate(['code' => 'BHN-019'], ['name' => 'Selai Srikaya', 'unit' => 'gram', 'current_stock' => 1000, 'min_stock' => 200, 'last_buy_price' => 75, 'standard_cost' => 75]);

        // 8. Recipes (BOM) sesuai Excel Buku Resep Klassiek Cafe
        $recipeService = app(\App\Services\RecipeService::class);
        $productRecipes = [
            'KLS-KP-01' => [
                ['raw_material_id' => $rawBijiKopi->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Grinder ukuran gilingan 2'],
                ['raw_material_id' => $rawGulaPasir->id, 'qty' => 20, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirPanas->id, 'qty' => 100, 'unit' => 'ml', 'variant_temperature' => 'all', 'notes' => 'Excel: 100 gram'],
            ],
            'KLS-KP-02' => [
                ['raw_material_id' => $rawBijiKopi->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Grinder ukuran gilingan 2'],
                ['raw_material_id' => $rawSkm->id, 'qty' => 15, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawGulaPasir->id, 'qty' => 10, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirPanas->id, 'qty' => 100, 'unit' => 'ml', 'variant_temperature' => 'all', 'notes' => 'Excel: 100 gram'],
            ],
            'KLS-EK-01' => [
                ['raw_material_id' => $rawEspresso->id, 'qty' => 30, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusuUht->id, 'qty' => 100, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSirupAren->id, 'qty' => 20, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
            'KLS-NK-01' => [
                ['raw_material_id' => $rawTehHitam->id, 'qty' => 150, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawGulaPasir->id, 'qty' => 35, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Excel: 35 ml'],
                ['raw_material_id' => $rawAirPanas->id, 'qty' => 25, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirBiasa->id, 'qty' => 100, 'unit' => 'ml', 'variant_temperature' => 'all'],
            ],
            'KLS-EK-02' => [
                ['raw_material_id' => $rawEspresso->id, 'qty' => 30, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusuUht->id, 'qty' => 100, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSirupButter->id, 'qty' => 20, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
            'KLS-EK-03' => [
                ['raw_material_id' => $rawEspresso->id, 'qty' => 30, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusuUht->id, 'qty' => 100, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSirupCaramel->id, 'qty' => 20, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
            'KLS-EK-04' => [
                ['raw_material_id' => $rawSusuUht->id, 'qty' => 110, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSkm->id, 'qty' => 8, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEspresso->id, 'qty' => 45, 'unit' => 'ml', 'variant_temperature' => 'all', 'notes' => 'Excel: 45 gram'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
            'KLS-KP-03' => [
                ['raw_material_id' => $rawBijiKopi->id, 'qty' => 15, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Grinder grind size 3'],
                ['raw_material_id' => $rawSkm->id, 'qty' => 30, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirPanas->id, 'qty' => 140, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawGulaPasir->id, 'qty' => 25, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Pisah tempat kecil'],
            ],
            'KLS-NK-02' => [
                ['raw_material_id' => $rawMatcha->id, 'qty' => 30, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusuUht->id, 'qty' => 60, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirBiasa->id, 'qty' => 60, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirPanas->id, 'qty' => 40, 'unit' => 'ml', 'variant_temperature' => 'all', 'notes' => 'Excel: 40 gram'],
            ],
            'KLS-NK-03' => [
                ['raw_material_id' => $rawCoklat->id, 'qty' => 9, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawGulaPasir->id, 'qty' => 23, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSkm->id, 'qty' => 17, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAirPanas->id, 'qty' => 150, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusuUht->id, 'qty' => 50, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawEsBatu->id, 'qty' => 150, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
            'KLS-RB-01' => [
                ['raw_material_id' => $rawMeses->id, 'qty' => 30, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawRoti->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawMentega->id, 'qty' => 5, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Secukupnya'],
            ],
            'KLS-RB-02' => [
                ['raw_material_id' => $rawKeju->id, 'qty' => 30, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawRoti->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawMentega->id, 'qty' => 5, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Secukupnya'],
            ],
            'KLS-RB-03' => [
                ['raw_material_id' => $rawSrikaya->id, 'qty' => 40, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawRoti->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawMentega->id, 'qty' => 5, 'unit' => 'gram', 'variant_temperature' => 'all', 'notes' => 'Secukupnya'],
            ],
        ];
        foreach ($productRecipes as $sku => $lines) {
            if (isset($createdProducts[$sku]) && $createdProducts[$sku]->recipeItems()->count() === 0) {
                $recipeService->saveRecipe($createdProducts[$sku], $lines);
            }
        }
    }
}
