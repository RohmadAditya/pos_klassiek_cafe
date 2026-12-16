<?php

namespace Database\Seeders;

use App\Models\ChartOfAccount;
use Illuminate\Database\Seeder;

class ChartOfAccountSeeder extends Seeder
{
    public function run(): void
    {
        $accounts = [
            ['code' => '1101', 'name' => 'Kas Laci Kasir', 'category' => 'asset'],
            ['code' => '1102', 'name' => 'Kas Pusat / Brankas Tunai', 'category' => 'asset'],
            ['code' => '1103', 'name' => 'Rekening Bank', 'category' => 'asset'],
            ['code' => '1201', 'name' => 'Persediaan Bahan Baku Gudang', 'category' => 'asset'],
            ['code' => '3101', 'name' => 'Modal Pemilik (Owner Equity)', 'category' => 'equity'],
            ['code' => '3102', 'name' => 'Prive / Penarikan Pemilik', 'category' => 'equity'],
            ['code' => '4101', 'name' => 'Pendapatan Penjualan Kafe', 'category' => 'revenue'],
            ['code' => '4102', 'name' => 'Potongan Promo & Void Penjualan', 'category' => 'revenue'],
            ['code' => '4201', 'name' => 'Pendapatan Lain-Lain', 'category' => 'revenue'],
            ['code' => '5101', 'name' => 'Harga Pokok Penjualan (HPP / COGS)', 'category' => 'cogs'],
            ['code' => '5201', 'name' => 'Beban Operasional Harian & Petty Cash', 'category' => 'expense'],
            ['code' => '5202', 'name' => 'Beban Utilitas, Gaji & Sewa', 'category' => 'expense'],
            ['code' => '5203', 'name' => 'Selisih Kas Shift & Penyesuaian Stok Opname', 'category' => 'expense'],
        ];

        foreach ($accounts as $account) {
            ChartOfAccount::updateOrCreate(
                ['code' => $account['code']],
                [
                    'name' => $account['name'],
                    'category' => $account['category'],
                    'is_system' => true,
                ]
            );
        }
    }
}
