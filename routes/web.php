<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

$renderShell = fn (Request $request, ?string $initialView = null) => view('app', [
    'initialView' => $initialView,
]);

Route::get('/', fn (Request $r) => $renderShell($r, null))->name('home');
Route::get('/login', fn (Request $r) => $renderShell($r, 'login'))->name('login');
Route::get('/manifest.webmanifest', function () {
    return response()->json([
        'id' => '/',
        'name' => 'Klassiek POS — Kasir, Gudang & Keuangan Kafe',
        'short_name' => 'Klassiek POS',
        'description' => 'Sistem Kasir POS, Gudang & Keuangan Kafe Offline-First PWA untuk Klassiek.',
        'start_url' => '/',
        'scope' => '/',
        'display' => 'standalone',
        'background_color' => '#FAF6F0',
        'theme_color' => '#3E2415',
        'orientation' => 'any',
        'icons' => [
            [
                'src' => '/icons/icon-192x192.png',
                'sizes' => '192x192',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/icon-192x192.png',
                'sizes' => '192x192',
                'type' => 'image/png',
                'purpose' => 'maskable',
            ],
            [
                'src' => '/icons/icon-512x512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/icon-512x512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'maskable',
            ],
        ],
    ], 200, ['Content-Type' => 'application/manifest+json; charset=utf-8']);
});

Route::get('/pos', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('pos.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Kasir (POS).');
    }
    return $renderShell($r, 'pos');
});

Route::get('/riwayat', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('history.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Riwayat & Void.');
    }
    return $renderShell($r, 'history');
});

Route::get('/shift', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('shift.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Shift.');
    }
    return $renderShell($r, 'shift');
});

Route::get('/gudang', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('warehouse.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Stok Gudang.');
    }
    return $renderShell($r, 'warehouse');
});

Route::get('/gudang/stock-out', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('warehouse_stock_out.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Stock Out Bahan Baku.');
    }
    return $renderShell($r, 'warehouse-stock-out');
});

Route::get('/gudang/opname', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('warehouse_opname.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Stok Opname.');
    }
    return $renderShell($r, 'warehouse-opname');
});

Route::get('/gudang/mutasi', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('warehouse_movements.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke Kartu Mutasi Gudang.');
    }
    return $renderShell($r, 'warehouse-movements');
});

Route::get('/dashboard', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('dashboard.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Dashboard.');
    }
    return $renderShell($r, 'dashboard');
});

Route::get('/pembelian', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('purchases_stock_in.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Stock In Bahan Baku.');
    }
    return $renderShell($r, 'purchases-stock-in');
});

Route::get('/gudang/stock-in', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('purchases_stock_in.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Stock In Bahan Baku.');
    }
    return $renderShell($r, 'purchases-stock-in');
});

Route::get('/operasional-non-stock', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('purchases_non_stock.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Operasional Harian.');
    }
    return $renderShell($r, 'purchases-non-stock');
});

Route::get('/kas-bank', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul Kas & Bank.');
    }
    return $renderShell($r, 'cashbank');
});

Route::get('/kas-bank/mutasi', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul Mutasi Kas.');
    }
    return $renderShell($r, 'cashbank-transfers');
});

Route::get('/kas-bank/non-kasir', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner')) {
        abort(403, '403 Forbidden: Transaksi Non-Kasir hanya untuk Superadmin & Owner.');
    }
    return $renderShell($r, 'cashbank-non-cashier');
});

Route::get('/master/{section?}', function (Request $r, ?string $section = 'products') use ($renderShell) {
    $map = [
        'categories' => ['view' => 'master-categories', 'perm' => 'master_categories.read'],
        'products' => ['view' => 'master-products', 'perm' => 'master_products.read'],
        'raw_materials' => ['view' => 'master-raw-materials', 'perm' => 'master_raw_materials.read'],
        'raw-materials' => ['view' => 'master-raw-materials', 'perm' => 'master_raw_materials.read'],
        'promos' => ['view' => 'master-promos', 'perm' => 'master_promos.read'],
        'suppliers' => ['view' => 'master-suppliers', 'perm' => 'master_suppliers.read'],
        'payment_methods' => ['view' => 'master-payment-methods', 'perm' => 'master_payment_methods.read'],
        'payment-methods' => ['view' => 'master-payment-methods', 'perm' => 'master_payment_methods.read'],
        'addons' => ['view' => 'master-addons', 'perm' => 'master_addons.read'],
    ];
    $entry = $map[$section ?? 'products'] ?? $map['products'];
    if ($r->user() && ! $r->user()->hasPermission($entry['perm'])) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Master ini.');
    }
    return $renderShell($r, $entry['view']);
});

Route::get('/laporan/{type?}', function (Request $r, ?string $type = null) use ($renderShell) {
    $user = $r->user();
    if ($user) {
        if (! $user->hasPermission('reports.read')) {
            abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul Laporan.');
        }
        if (in_array($type, ['laba-rugi', 'buku-besar', 'hpp-margin'], true) && ! $user->canSeeHpp()) {
            abort(403, '403 Forbidden: Laporan keuangan sensitif memerlukan akses Lihat HPP.');
        }
    }
    return $renderShell($r, 'reports');
});

Route::get('/pengaturan', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('settings.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke Pengaturan Sistem.');
    }
    return $renderShell($r, 'settings');
});

Route::get('/pengguna', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('users.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke Manajemen Pengguna.');
    }
    return $renderShell($r, 'users');
});

Route::get('/activity-log', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasPermission('activity_log.read')) {
        abort(403, '403 Forbidden: Anda tidak memiliki akses ke Log Aktivitas.');
    }
    return $renderShell($r, 'activity-log');
});
