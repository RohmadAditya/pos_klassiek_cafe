<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CashBankController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\HealthController;
use App\Http\Controllers\Api\MasterController;
use App\Http\Controllers\Api\PurchaseController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\SaleController;
use App\Http\Controllers\Api\SettingController;
use App\Http\Controllers\Api\ShiftController;
use App\Http\Controllers\Api\WarehouseController;
use Illuminate\Support\Facades\Route;

Route::get('/health', HealthController::class);
Route::post('/auth/login', [AuthController::class, 'login']);

Route::middleware('auth:sanctum')->group(function () {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::get('/bootstrap', [AuthController::class, 'bootstrap']);

    // Dashboard (Superadmin, Owner, SPV)
    Route::get('/dashboard', [DashboardController::class, 'index'])
        ->middleware('role:superadmin,owner,spv');

    // Operasional: Shifts, Sales, Voids, Offline Sync (All 4 roles)
    Route::middleware('role:superadmin,owner,spv,kasir')->group(function () {
        Route::get('/shifts', [ShiftController::class, 'index']);
        Route::get('/shifts/current', [ShiftController::class, 'current']);
        Route::post('/shifts/open', [ShiftController::class, 'open']);
        Route::post('/shifts/{shift}/adjust-cash', [ShiftController::class, 'adjustCash']);
        Route::post('/shifts/{shift}/close', [ShiftController::class, 'close']);
        Route::put('/shifts/{shift}', [ShiftController::class, 'update']);
        Route::delete('/shifts/{shift}', [ShiftController::class, 'destroy']);
        Route::post('/shifts/sync', [ShiftController::class, 'sync']);

        Route::get('/sales', [SaleController::class, 'index']);
        Route::get('/sales/{sale}', [SaleController::class, 'show']);
        Route::post('/sales', [SaleController::class, 'store']);
        Route::post('/sales/{sale}/void', [SaleController::class, 'void']);
        Route::post('/sync/outbox', [SaleController::class, 'syncBatch']);

        // Warehouse overview & Stock Out (Kasir allowed for Stock Out)
        Route::get('/warehouse/overview', [WarehouseController::class, 'overview']);
        Route::post('/warehouse/stock-out', [WarehouseController::class, 'stockOut']);
        Route::put('/warehouse/stock-out/{movement}', [WarehouseController::class, 'updateStockOut']);
        Route::delete('/warehouse/stock-out/{movement}', [WarehouseController::class, 'destroyStockOut']);

        // Operasional Non-Stock (Kasir allowed for petty cash via cash_drawer & PIN-protected void)
        Route::get('/purchases', [PurchaseController::class, 'index']);
        Route::post('/purchases', [PurchaseController::class, 'store']);
        Route::post('/purchases/{purchase}/void', [PurchaseController::class, 'void']);
    });

    // Logistik: Purchases Edit/Delete & Stock Opname (Superadmin, Owner, SPV)
    Route::middleware('role:superadmin,owner,spv')->group(function () {
        Route::put('/purchases/{purchase}', [PurchaseController::class, 'update']);
        Route::delete('/purchases/{purchase}', [PurchaseController::class, 'destroy']);

        Route::get('/warehouse/opnames', [WarehouseController::class, 'opnames']);
        Route::post('/warehouse/opnames', [WarehouseController::class, 'createOpname']);
        Route::put('/warehouse/opnames/{opname}', [WarehouseController::class, 'updateOpname']);
        Route::delete('/warehouse/opnames/{opname}', [WarehouseController::class, 'destroyOpname']);
        Route::post('/warehouse/opnames/{opname}/approve', [WarehouseController::class, 'approveOpname']);
    });

    // Keuangan: Kas & Bank
    Route::middleware('role:superadmin,owner,spv')->group(function () {
        Route::get('/cash-bank', [CashBankController::class, 'index']);
        Route::post('/cash-bank/transfer', [CashBankController::class, 'transfer']);
        Route::put('/cash-bank/transactions/{transaction}', [CashBankController::class, 'updateTransaction']);
        Route::delete('/cash-bank/transactions/{transaction}', [CashBankController::class, 'destroyTransaction']);
    });
    Route::middleware('role:superadmin,owner')->group(function () {
        Route::post('/cash-bank/accounts', [CashBankController::class, 'storeAccount']);
        Route::put('/cash-bank/accounts/{account}', [CashBankController::class, 'updateAccount']);
        Route::delete('/cash-bank/accounts/{account}', [CashBankController::class, 'destroyAccount']);
        Route::post('/cash-bank/non-cashier', [CashBankController::class, 'nonCashierTransaction']);
    });

    // Master Data (Kasir 403 Forbidden)
    Route::prefix('master')->group(function () {
        Route::middleware('role:superadmin,owner,spv')->group(function () {
            Route::get('/categories', [MasterController::class, 'categoriesIndex']);
            Route::get('/products', [MasterController::class, 'productsIndex']);
            Route::put('/products/{product}', [MasterController::class, 'productsUpdate']);
            Route::post('/products/{product}', [MasterController::class, 'productsUpdate']);
            Route::get('/addons', [MasterController::class, 'addonsIndex']);
            Route::get('/suppliers', [MasterController::class, 'suppliersIndex']);
            Route::get('/payment-methods', [MasterController::class, 'paymentMethodsIndex']);

            // SPV can manage Raw Materials & Promos
            Route::get('/raw-materials', [MasterController::class, 'rawMaterialsIndex']);
            Route::post('/raw-materials', [MasterController::class, 'rawMaterialsStore']);
            Route::put('/raw-materials/{rawMaterial}', [MasterController::class, 'rawMaterialsUpdate']);
            Route::delete('/raw-materials/{rawMaterial}', [MasterController::class, 'rawMaterialsDestroy']);

            Route::get('/promos', [MasterController::class, 'promosIndex']);
            Route::post('/promos', [MasterController::class, 'promosStore']);
            Route::put('/promos/{promo}', [MasterController::class, 'promosUpdate']);
            Route::delete('/promos/{promo}', [MasterController::class, 'promosDestroy']);
        });

        Route::middleware('role:superadmin,owner')->group(function () {
            Route::post('/categories', [MasterController::class, 'categoriesStore']);
            Route::put('/categories/{category}', [MasterController::class, 'categoriesUpdate']);
            Route::delete('/categories/{category}', [MasterController::class, 'categoriesDestroy']);

            Route::post('/products', [MasterController::class, 'productsStore']);
            Route::delete('/products/{product}', [MasterController::class, 'productsDestroy']);
            Route::get('/products/{product}/recipe', [MasterController::class, 'productRecipeShow']);
            Route::put('/products/{product}/recipe', [MasterController::class, 'productRecipeSave']);

            Route::post('/addons', [MasterController::class, 'addonsStore']);
            Route::put('/addons/{addon}', [MasterController::class, 'addonsUpdate']);
            Route::delete('/addons/{addon}', [MasterController::class, 'addonsDestroy']);
            Route::get('/addons/{addon}/recipe', [MasterController::class, 'addonRecipeShow']);
            Route::put('/addons/{addon}/recipe', [MasterController::class, 'addonRecipeSave']);

            Route::post('/suppliers', [MasterController::class, 'suppliersStore']);
            Route::put('/suppliers/{supplier}', [MasterController::class, 'suppliersUpdate']);
            Route::delete('/suppliers/{supplier}', [MasterController::class, 'suppliersDestroy']);

            Route::post('/payment-methods', [MasterController::class, 'paymentMethodsStore']);
            Route::put('/payment-methods/{paymentMethod}', [MasterController::class, 'paymentMethodsUpdate']);
            Route::delete('/payment-methods/{paymentMethod}', [MasterController::class, 'paymentMethodsDestroy']);
        });
    });

    // Reports
    Route::prefix('reports')->group(function () {
        Route::middleware('role:superadmin,owner')->group(function () {
            Route::get('/profit-loss', [ReportController::class, 'profitLoss']);
            Route::get('/general-ledger', [ReportController::class, 'generalLedger']);
            Route::get('/cogs', [ReportController::class, 'cogs']);
        });

        Route::middleware('role:superadmin,owner,spv')->group(function () {
            Route::get('/cash-flow', [ReportController::class, 'cashFlow']);
            Route::get('/sales-void', [ReportController::class, 'salesVoid']);
            Route::get('/warehouse', [ReportController::class, 'warehouse']);
            Route::get('/export/{type}', [ReportController::class, 'exportCsv']);
        });
    });

    // Settings & Activity Logs
    Route::middleware('role:superadmin,owner')->group(function () {
        Route::get('/settings', [SettingController::class, 'index']);
        Route::put('/settings', [SettingController::class, 'update']);
        Route::get('/settings/users', [SettingController::class, 'usersIndex']);
        Route::post('/settings/users', [SettingController::class, 'usersStore']);
        Route::put('/settings/users/{user}', [SettingController::class, 'usersUpdate']);
        Route::delete('/settings/users/{user}', [SettingController::class, 'usersDestroy']);
        Route::post('/settings/users/{user}/void-pin', [SettingController::class, 'updateVoidPin']);
        Route::get('/activity-logs', [SettingController::class, 'activityLogs']);
    });

    Route::middleware('role:superadmin')->group(function () {
        Route::get('/settings/backup', [SettingController::class, 'backup']);
        Route::post('/settings/reset', [SettingController::class, 'resetSystem']);
    });
});
