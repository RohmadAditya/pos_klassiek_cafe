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

Route::get('/pos', fn (Request $r) => $renderShell($r, 'pos'));
Route::get('/riwayat', fn (Request $r) => $renderShell($r, 'history'));
Route::get('/shift', fn (Request $r) => $renderShell($r, 'shift'));
Route::get('/gudang', fn (Request $r) => $renderShell($r, 'warehouse'));
Route::get('/gudang/stock-out', fn (Request $r) => $renderShell($r, 'warehouse-stock-out'));

Route::get('/gudang/opname', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Kasir tidak memiliki akses ke modul Stok Opname.');
    }
    return $renderShell($r, 'warehouse-opname');
});

Route::get('/gudang/mutasi', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Kasir tidak memiliki akses ke Kartu Mutasi Gudang.');
    }
    return $renderShell($r, 'warehouse-movements');
});

Route::get('/dashboard', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Kasir tidak memiliki akses ke modul Dashboard.');
    }
    return $renderShell($r, 'dashboard');
});

Route::get('/pembelian', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul Stock In Bahan Baku.');
    }
    return $renderShell($r, 'purchases-stock-in');
});

Route::get('/gudang/stock-in', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul Stock In Bahan Baku.');
    }
    return $renderShell($r, 'purchases-stock-in');
});

Route::get('/operasional-non-stock', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv', 'kasir')) {
        abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul Operasional Harian.');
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
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner', 'spv')) {
        abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul Master.');
    }
    $map = [
        'categories' => 'master-categories',
        'products' => 'master-products',
        'raw_materials' => 'master-raw-materials',
        'raw-materials' => 'master-raw-materials',
        'promos' => 'master-promos',
        'suppliers' => 'master-suppliers',
        'payment_methods' => 'master-payment-methods',
        'payment-methods' => 'master-payment-methods',
        'addons' => 'master-addons',
    ];
    return $renderShell($r, $map[$section ?? 'products'] ?? 'master-products');
});

Route::get('/laporan/{type?}', function (Request $r, ?string $type = null) use ($renderShell) {
    $user = $r->user();
    if ($user) {
        if (! $user->hasRole('superadmin', 'owner', 'spv')) {
            abort(403, '403 Forbidden: Kasir tidak memiliki akses ke modul Laporan.');
        }
        if (in_array($type, ['laba-rugi', 'buku-besar', 'hpp-margin'], true) && ! $user->canSeeHpp()) {
            abort(403, '403 Forbidden: Laporan keuangan sensitif hanya untuk Superadmin & Owner.');
        }
    }
    return $renderShell($r, 'reports');
});

Route::get('/pengaturan', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner')) {
        abort(403, '403 Forbidden: Pengaturan sistem hanya untuk Superadmin & Owner.');
    }
    return $renderShell($r, 'settings');
});

Route::get('/pengguna', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner')) {
        abort(403, '403 Forbidden: Manajemen Pengguna hanya untuk Superadmin & Owner.');
    }
    return $renderShell($r, 'users');
});

Route::get('/activity-log', function (Request $r) use ($renderShell) {
    if ($r->user() && ! $r->user()->hasRole('superadmin', 'owner')) {
        abort(403, '403 Forbidden: Log Aktivitas hanya untuk Superadmin & Owner.');
    }
    return $renderShell($r, 'activity-log');
});
