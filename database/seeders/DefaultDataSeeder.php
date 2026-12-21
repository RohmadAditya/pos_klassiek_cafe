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
    public function run(): void
    {
        $this->call(ChartOfAccountSeeder::class);

        // 1. Seed Settings
        $defaults = [
            'cafe_name' => 'KLASSIEK',
            'cafe_subtitle' => 'authentic coffee and traditional drinks',
            'cafe_address' => 'Jl. Klassiek Heritage No. 18, Yogyakarta',
            'cafe_phone' => '(0274) 555-0198',
            'receipt_footer' => 'Terima kasih telah berkunjung ke Klassiek.',
            'printer_mode' => 'bluetooth_escpos',
            'auto_print' => '0',
            'pb1_enabled' => '0',
            'pb1_rate' => '10',
            'default_drawer_float' => '300000',
        ];
        foreach ($defaults as $key => $val) {
            Setting::setValue($key, $val);
        }

        // 2. Seed Users (4 RBAC Roles)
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
        $catKopi = Category::updateOrCreate(['name' => 'Kopi Klassiek'], ['badge_color' => '#3E2415', 'sort_order' => 1]);
        $catTrad = Category::updateOrCreate(['name' => 'Minuman Tradisional'], ['badge_color' => '#B87A3D', 'sort_order' => 2]);
        $catNonKopi = Category::updateOrCreate(['name' => 'Teh & Non-Kopi'], ['badge_color' => '#6E5849', 'sort_order' => 3]);
        $catFood = Category::updateOrCreate(['name' => 'Pastry & Kudapan'], ['badge_color' => '#9E652E', 'sort_order' => 4]);

        // 6. Products
        $productsData = [
            ['category_id' => $catKopi->id, 'sku' => 'KLS-KOPI-01', 'name' => 'Kopi Susu Klassiek', 'hpp_price' => 8500, 'price' => 20000, 'has_variants' => true],
            ['category_id' => $catKopi->id, 'sku' => 'KLS-KOPI-02', 'name' => 'Espresso Double Klassiek', 'hpp_price' => 5500, 'price' => 16000, 'has_variants' => true],
            ['category_id' => $catKopi->id, 'sku' => 'KLS-KOPI-03', 'name' => 'Cappuccino Heritage', 'hpp_price' => 9500, 'price' => 24000, 'has_variants' => true],
            ['category_id' => $catKopi->id, 'sku' => 'KLS-KOPI-04', 'name' => 'V60 Single Origin', 'hpp_price' => 10000, 'price' => 26000, 'has_variants' => true],
            ['category_id' => $catTrad->id, 'sku' => 'KLS-TRAD-01', 'name' => 'Wedang Jahe Klassiek', 'hpp_price' => 5000, 'price' => 18000, 'has_variants' => true],
            ['category_id' => $catTrad->id, 'sku' => 'KLS-TRAD-02', 'name' => 'Wedang Uwuh Keraton', 'hpp_price' => 6000, 'price' => 19000, 'has_variants' => true],
            ['category_id' => $catTrad->id, 'sku' => 'KLS-TRAD-03', 'name' => 'Bajigur Gula Aren', 'hpp_price' => 6500, 'price' => 20000, 'has_variants' => true],
            ['category_id' => $catNonKopi->id, 'sku' => 'KLS-NON-01', 'name' => 'Matcha Latte Uji', 'hpp_price' => 11000, 'price' => 26000, 'has_variants' => true],
            ['category_id' => $catNonKopi->id, 'sku' => 'KLS-NON-02', 'name' => 'Teh Tarik Rempah', 'hpp_price' => 6000, 'price' => 18000, 'has_variants' => true],
            ['category_id' => $catFood->id, 'sku' => 'KLS-FOOD-01', 'name' => 'Butter Croissant Klassiek', 'hpp_price' => 11000, 'price' => 25000, 'has_variants' => false],
            ['category_id' => $catFood->id, 'sku' => 'KLS-FOOD-02', 'name' => 'Pisang Goreng Gula Aren', 'hpp_price' => 7500, 'price' => 21000, 'has_variants' => false],
            ['category_id' => $catFood->id, 'sku' => 'KLS-FOOD-03', 'name' => 'Singkong Keju Rempah', 'hpp_price' => 6500, 'price' => 18000, 'has_variants' => false],
        ];
        $createdProducts = [];
        foreach ($productsData as $p) {
            $createdProducts[$p['sku']] = Product::updateOrCreate(['sku' => $p['sku']], array_merge($p, ['is_available' => true]));
        }

        // 7. Add-Ons
        $addonEspresso = ProductAddon::updateOrCreate(['name' => 'Extra Espresso'], ['hpp_price' => 2500, 'sell_price' => 6000, 'is_active' => true]);
        $addonOatMilk = ProductAddon::updateOrCreate(['name' => 'Oat Milk'], ['hpp_price' => 4000, 'sell_price' => 8000, 'is_active' => true]);
        ProductAddon::updateOrCreate(['name' => 'Caramel Drizzle'], ['hpp_price' => 1500, 'sell_price' => 4000, 'is_active' => true]);
        $addonAren = ProductAddon::updateOrCreate(['name' => 'Gula Aren Tambahan'], ['hpp_price' => 1200, 'sell_price' => 3500, 'is_active' => true]);

        // 8. Raw Materials
        $rawKop = RawMaterial::updateOrCreate(['code' => 'BHN-001'], ['name' => 'Biji Kopi House Blend', 'unit' => 'kg', 'current_stock' => 12.5, 'min_stock' => 3, 'last_buy_price' => 145000]);
        $rawSusu = RawMaterial::updateOrCreate(['code' => 'BHN-002'], ['name' => 'Susu UHT Full Cream', 'unit' => 'ml', 'current_stock' => 20000, 'min_stock' => 5000, 'last_buy_price' => 18]);
        $rawOat = RawMaterial::updateOrCreate(['code' => 'BHN-003'], ['name' => 'Oat Milk Barista', 'unit' => 'ml', 'current_stock' => 6000, 'min_stock' => 2000, 'last_buy_price' => 42]);
        $rawAren = RawMaterial::updateOrCreate(['code' => 'BHN-004'], ['name' => 'Gula Aren Cair Organik', 'unit' => 'ml', 'current_stock' => 4500, 'min_stock' => 1500, 'last_buy_price' => 25]);
        $rawJahe = RawMaterial::updateOrCreate(['code' => 'BHN-005'], ['name' => 'Jahe Merah Segar', 'unit' => 'gram', 'current_stock' => 3500, 'min_stock' => 1000, 'last_buy_price' => 45]);
        $rawMatcha = RawMaterial::updateOrCreate(['code' => 'BHN-006'], ['name' => 'Bubuk Matcha Premium', 'unit' => 'gram', 'current_stock' => 600, 'min_stock' => 200, 'last_buy_price' => 650]);
        $rawCup = RawMaterial::updateOrCreate(['code' => 'BHN-007'], ['name' => 'Cup & Lid 12oz Klassiek', 'unit' => 'pcs', 'current_stock' => 420, 'min_stock' => 100, 'last_buy_price' => 850]);

        // 8b. Default Recipes (BOM) — only seed if owner has no recipe yet so manual edits persist
        $recipeService = app(\App\Services\RecipeService::class);
        $productRecipes = [
            'KLS-KOPI-01' => [
                ['raw_material_id' => $rawKop->id, 'qty' => 18, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusu->id, 'qty' => 150, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAren->id, 'qty' => 25, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawCup->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'ice'],
            ],
            'KLS-KOPI-02' => [
                ['raw_material_id' => $rawKop->id, 'qty' => 18, 'unit' => 'gram', 'variant_temperature' => 'all'],
            ],
            'KLS-KOPI-03' => [
                ['raw_material_id' => $rawKop->id, 'qty' => 18, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusu->id, 'qty' => 160, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawCup->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'ice'],
            ],
            'KLS-KOPI-04' => [
                ['raw_material_id' => $rawKop->id, 'qty' => 15, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawCup->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'ice'],
            ],
            'KLS-TRAD-01' => [
                ['raw_material_id' => $rawJahe->id, 'qty' => 40, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawAren->id, 'qty' => 25, 'unit' => 'ml', 'variant_temperature' => 'all'],
            ],
            'KLS-NON-01' => [
                ['raw_material_id' => $rawMatcha->id, 'qty' => 8, 'unit' => 'gram', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawSusu->id, 'qty' => 180, 'unit' => 'ml', 'variant_temperature' => 'all'],
                ['raw_material_id' => $rawCup->id, 'qty' => 1, 'unit' => 'pcs', 'variant_temperature' => 'ice'],
            ],
        ];
        foreach ($productRecipes as $sku => $lines) {
            if (isset($createdProducts[$sku]) && $createdProducts[$sku]->recipeItems()->count() === 0) {
                $recipeService->saveRecipe($createdProducts[$sku], $lines);
            }
        }

        $addonRecipes = [
            [$addonEspresso, [['raw_material_id' => $rawKop->id, 'qty' => 9, 'unit' => 'gram', 'variant_temperature' => 'all']]],
            [$addonOatMilk, [['raw_material_id' => $rawOat->id, 'qty' => 120, 'unit' => 'ml', 'variant_temperature' => 'all']]],
            [$addonAren, [['raw_material_id' => $rawAren->id, 'qty' => 20, 'unit' => 'ml', 'variant_temperature' => 'all']]],
        ];
        foreach ($addonRecipes as [$addon, $lines]) {
            if ($addon->recipeItems()->count() === 0) {
                $recipeService->saveRecipe($addon, $lines);
            }
        }

        // 9. Promos
        Promo::updateOrCreate(['code' => 'KLASSIEK10'], [
            'name' => 'Diskon Heritage 10%',
            'discount_type' => 'percentage',
            'discount_value' => 10,
            'min_purchase' => 50000,
            'valid_from' => now()->subDays(10)->toDateString(),
            'valid_until' => now()->addMonths(3)->toDateString(),
            'is_active' => true,
        ]);
        Promo::updateOrCreate(['code' => 'NGOPI5K'], [
            'name' => 'Potongan Sore Rp 5.000',
            'discount_type' => 'fixed',
            'discount_value' => 5000,
            'min_purchase' => 35000,
            'valid_from' => now()->subDays(10)->toDateString(),
            'valid_until' => now()->addMonths(3)->toDateString(),
            'is_active' => true,
        ]);

        // 10. Suppliers
        $supRoastery = Supplier::updateOrCreate(['name' => 'Roastery Nusantara'], [
            'phone' => '0812-2700-1122',
            'address' => 'Jl. Kaliurang KM 7, Sleman',
            'supply_category' => 'Biji Kopi & Teh',
        ]);
        Supplier::updateOrCreate(['name' => 'Dairy Fresh Indo'], [
            'phone' => '0813-9001-4455',
            'address' => 'Kawasan Industri Ringroad Selatan',
            'supply_category' => 'Susu & Oat Milk',
        ]);
        Supplier::updateOrCreate(['name' => 'Pasar Rempah Heritage'], [
            'phone' => '0856-4300-9988',
            'address' => 'Pasar Beringharjo Blok B',
            'supply_category' => 'Jahe, Gula Aren & Rempah',
        ]);

        // 11. Sample historical transactions (only if no sales exist yet) so dashboard & reports show rich real data
        if (\App\Models\Sale::count() === 0) {
            $pos = app(PosTransactionService::class);
            $inv = app(InventoryService::class);
            $cb = app(CashBankService::class);

            $yesterday = now()->subDay();
            $shift = $pos->openShift($kasir, [
                'client_uuid' => Str::uuid()->toString(),
                'shift_code' => 'S01',
                'opened_at' => $yesterday->copy()->setTime(8, 0),
                'opening_cash' => 300000,
                'notes' => 'Shift pagi contoh awal sistem',
            ]);

            $pos->createSale($kasir, [
                'client_uuid' => Str::uuid()->toString(),
                'shift_id' => $shift->id,
                'order_type' => 'dine_in',
                'table_no' => '02',
                'customer_name' => 'Rina',
                'payment_method_id' => $pmTunai->id,
                'paid_amount' => 100000,
                'created_at' => $yesterday->copy()->setTime(10, 15),
                'items' => [
                    [
                        'product_id' => $createdProducts['KLS-KOPI-01']->id,
                        'qty' => 2,
                        'temperature' => 'Iced',
                        'sugar' => 'Less Sugar',
                        'addon_ids' => [$addonOatMilk->id],
                    ],
                    [
                        'product_id' => $createdProducts['KLS-FOOD-01']->id,
                        'qty' => 1,
                    ],
                ],
            ]);

            $pos->createSale($kasir, [
                'client_uuid' => Str::uuid()->toString(),
                'shift_id' => $shift->id,
                'order_type' => 'takeaway',
                'customer_name' => 'Andi',
                'payment_method_id' => $pmQris->id,
                'paid_amount' => 62000,
                'created_at' => $yesterday->copy()->setTime(13, 30),
                'items' => [
                    [
                        'product_id' => $createdProducts['KLS-TRAD-01']->id,
                        'qty' => 2,
                        'temperature' => 'Hot',
                        'sugar' => 'Normal',
                    ],
                    [
                        'product_id' => $createdProducts['KLS-KOPI-03']->id,
                        'qty' => 1,
                        'temperature' => 'Hot',
                        'sugar' => 'Normal',
                        'addon_ids' => [$addonEspresso->id],
                    ],
                ],
            ]);

            $inv->createPurchase($spv, [
                'supplier_id' => $supRoastery->id,
                'shift_id' => $shift->id,
                'expense_type' => 'raw_material_stock',
                'funding_source' => 'central_transfer',
                'cash_bank_account_id' => $bankAccount->id,
                'purchase_date' => $yesterday->copy()->setTime(14, 0),
                'expense_notes' => 'Restok mingguan biji kopi',
                'items' => [
                    ['raw_material_id' => $rawKop->id, 'qty' => 2, 'unit_cost' => 145000],
                ],
            ]);

            $expectedClose = $pos->computeExpectedCash($shift);
            $closedShift = $pos->closeShift($shift, $kasir, [
                'actual_cash' => $expectedClose,
                'closed_at' => $yesterday->copy()->setTime(17, 0),
                'notes' => 'Tutup shift contoh pas sesuai sistem',
            ]);

            // Transfer excess cash back to Bank so Drawer (1101) stays cleanly at default Rp 300.000 float
            $excess = round((float) $closedShift->actual_cash - 300000, 2);
            if ($excess > 0) {
                $cb->transfer($spv, [
                    'from_account_id' => $drawerAccount->id,
                    'to_account_id' => $bankAccount->id,
                    'amount' => $excess,
                    'trx_date' => $yesterday->copy()->setTime(17, 15),
                    'description' => 'Setor kelebihan kas shift kemarin ke Bank BCA',
                ]);
            }
        }
    }
}
