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
Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:login');

Route::middleware('auth:sanctum')->group(function () {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::get('/bootstrap', [AuthController::class, 'bootstrap']);

    // Dashboard
    Route::get('/dashboard', [DashboardController::class, 'index'])
        ->middleware('permission:dashboard.read');

    // Current shift info (needed by shell/sidebar shift card for all active users)
    Route::get('/shifts/current', [ShiftController::class, 'current']);

    // Shifts
    Route::get('/shifts', [ShiftController::class, 'index'])->middleware('permission:shift.read');
    Route::post('/shifts/open', [ShiftController::class, 'open'])->middleware('permission:shift.create');
    Route::post('/shifts/{shift}/adjust-cash', [ShiftController::class, 'adjustCash'])->middleware('permission:shift.update');
    Route::post('/shifts/{shift}/close', [ShiftController::class, 'close'])->middleware('permission:shift.update');
    Route::put('/shifts/{shift}', [ShiftController::class, 'update'])->middleware('permission:shift.update');
    Route::delete('/shifts/{shift}', [ShiftController::class, 'destroy'])->middleware('permission:shift.delete');
    Route::post('/shifts/sync', [ShiftController::class, 'sync'])->middleware('permission:shift.create,shift.update');

    // Sales & Void
    Route::get('/sales', [SaleController::class, 'index'])->middleware('permission:history.read,pos.read');
    Route::get('/sales/{sale}', [SaleController::class, 'show'])->middleware('permission:history.read,pos.read');
    Route::post('/sales', [SaleController::class, 'store'])->middleware('permission:pos.create');
    Route::post('/sales/{sale}/void', [SaleController::class, 'void'])->middleware(['permission:history.delete', 'throttle:void-pin']);
    Route::post('/sync/outbox', [SaleController::class, 'syncBatch'])
        ->middleware('permission:pos.create,history.delete,shift.create,shift.update,warehouse_stock_out.create');

    // Warehouse overview & Stock Out
    Route::get('/warehouse/overview', [WarehouseController::class, 'overview'])
        ->middleware('permission:warehouse.read,warehouse_stock_out.read,warehouse_movements.read,purchases_stock_in.read,warehouse_opname.read');
    Route::get('/warehouse/movements', [WarehouseController::class, 'movements'])
        ->middleware('permission:warehouse_movements.read');
    Route::post('/warehouse/opening-stock', [WarehouseController::class, 'openingStock'])->middleware('permission:special.approve_opname');
    Route::post('/warehouse/stock-out', [WarehouseController::class, 'stockOut'])->middleware('permission:warehouse_stock_out.create');
    Route::put('/warehouse/stock-out/{movement}', [WarehouseController::class, 'updateStockOut'])->middleware('permission:warehouse_stock_out.update');
    Route::delete('/warehouse/stock-out/{movement}', [WarehouseController::class, 'destroyStockOut'])->middleware('permission:warehouse_stock_out.delete');

    // Purchases (Stock In & Operasional Non-Stock — further scoped by expense_type inside controller)
    Route::get('/purchases', [PurchaseController::class, 'index'])->middleware('permission:purchases_non_stock.read,purchases_stock_in.read');
    Route::post('/purchases', [PurchaseController::class, 'store'])->middleware('permission:purchases_non_stock.create,purchases_stock_in.create');
    Route::post('/purchases/{purchase}/void', [PurchaseController::class, 'void'])->middleware(['permission:purchases_non_stock.delete,purchases_stock_in.delete', 'throttle:void-pin']);
    Route::put('/purchases/{purchase}', [PurchaseController::class, 'update'])->middleware('permission:purchases_non_stock.update,purchases_stock_in.update');
    Route::delete('/purchases/{purchase}', [PurchaseController::class, 'destroy'])->middleware('permission:purchases_non_stock.delete,purchases_stock_in.delete');

    // Stock Opname
    Route::get('/warehouse/opnames', [WarehouseController::class, 'opnames'])->middleware('permission:warehouse_opname.read');
    Route::post('/warehouse/opnames', [WarehouseController::class, 'createOpname'])->middleware('permission:warehouse_opname.create');
    Route::put('/warehouse/opnames/{opname}', [WarehouseController::class, 'updateOpname'])->middleware('permission:warehouse_opname.update');
    Route::delete('/warehouse/opnames/{opname}', [WarehouseController::class, 'destroyOpname'])->middleware('permission:warehouse_opname.delete');
    Route::post('/warehouse/opnames/{opname}/approve', [WarehouseController::class, 'approveOpname'])->middleware('permission:special.approve_opname');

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

    // Master Data
    Route::prefix('master')->group(function () {
        // Categories
        Route::get('/categories', [MasterController::class, 'categoriesIndex'])->middleware('permission:master_categories.read,master_products.read');
        Route::post('/categories', [MasterController::class, 'categoriesStore'])->middleware('permission:master_categories.create');
        Route::put('/categories/{category}', [MasterController::class, 'categoriesUpdate'])->middleware('permission:master_categories.update');
        Route::delete('/categories/{category}', [MasterController::class, 'categoriesDestroy'])->middleware('permission:master_categories.delete');

        // Products & Recipes
        Route::get('/products', [MasterController::class, 'productsIndex'])->middleware('permission:master_products.read');
        Route::post('/products', [MasterController::class, 'productsStore'])->middleware('permission:master_products.create');
        Route::put('/products/{product}', [MasterController::class, 'productsUpdate'])->middleware('permission:master_products.update');
        Route::post('/products/{product}', [MasterController::class, 'productsUpdate'])->middleware('permission:master_products.update');
        Route::delete('/products/{product}', [MasterController::class, 'productsDestroy'])->middleware('permission:master_products.delete');
        Route::get('/products/{product}/recipe', [MasterController::class, 'productRecipeShow'])->middleware('permission:special.manage_recipes');
        Route::put('/products/{product}/recipe', [MasterController::class, 'productRecipeSave'])->middleware('permission:special.manage_recipes');

        // Addons & Recipes
        Route::get('/addons', [MasterController::class, 'addonsIndex'])->middleware('permission:master_addons.read');
        Route::post('/addons', [MasterController::class, 'addonsStore'])->middleware('permission:master_addons.create');
        Route::put('/addons/{addon}', [MasterController::class, 'addonsUpdate'])->middleware('permission:master_addons.update');
        Route::delete('/addons/{addon}', [MasterController::class, 'addonsDestroy'])->middleware('permission:master_addons.delete');
        Route::get('/addons/{addon}/recipe', [MasterController::class, 'addonRecipeShow'])->middleware('permission:special.manage_recipes');
        Route::put('/addons/{addon}/recipe', [MasterController::class, 'addonRecipeSave'])->middleware('permission:special.manage_recipes');

        // Raw Materials
        Route::get('/raw-materials', [MasterController::class, 'rawMaterialsIndex'])
            ->middleware('permission:master_raw_materials.read,special.manage_recipes,purchases_stock_in.read,warehouse_stock_out.read,warehouse_opname.read');
        Route::post('/raw-materials', [MasterController::class, 'rawMaterialsStore'])->middleware('permission:master_raw_materials.create');
        Route::put('/raw-materials/{rawMaterial}', [MasterController::class, 'rawMaterialsUpdate'])->middleware('permission:master_raw_materials.update');
        Route::delete('/raw-materials/{rawMaterial}', [MasterController::class, 'rawMaterialsDestroy'])->middleware('permission:master_raw_materials.delete');

        // Promos
        Route::get('/promos', [MasterController::class, 'promosIndex'])->middleware('permission:master_promos.read');
        Route::post('/promos', [MasterController::class, 'promosStore'])->middleware('permission:master_promos.create');
        Route::put('/promos/{promo}', [MasterController::class, 'promosUpdate'])->middleware('permission:master_promos.update');
        Route::delete('/promos/{promo}', [MasterController::class, 'promosDestroy'])->middleware('permission:master_promos.delete');

        // Suppliers
        Route::get('/suppliers', [MasterController::class, 'suppliersIndex'])->middleware('permission:master_suppliers.read,purchases_stock_in.read');
        Route::post('/suppliers', [MasterController::class, 'suppliersStore'])->middleware('permission:master_suppliers.create');
        Route::put('/suppliers/{supplier}', [MasterController::class, 'suppliersUpdate'])->middleware('permission:master_suppliers.update');
        Route::delete('/suppliers/{supplier}', [MasterController::class, 'suppliersDestroy'])->middleware('permission:master_suppliers.delete');

        // Payment Methods
        Route::get('/payment-methods', [MasterController::class, 'paymentMethodsIndex'])->middleware('permission:master_payment_methods.read');
        Route::post('/payment-methods', [MasterController::class, 'paymentMethodsStore'])->middleware('permission:master_payment_methods.create');
        Route::put('/payment-methods/{paymentMethod}', [MasterController::class, 'paymentMethodsUpdate'])->middleware('permission:master_payment_methods.update');
        Route::delete('/payment-methods/{paymentMethod}', [MasterController::class, 'paymentMethodsDestroy'])->middleware('permission:master_payment_methods.delete');
    });

    // Reports
    Route::prefix('reports')->group(function () {
        Route::middleware(['permission:reports.read', 'permission:special.see_hpp'])->group(function () {
            Route::get('/profit-loss', [ReportController::class, 'profitLoss']);
            Route::get('/general-ledger', [ReportController::class, 'generalLedger']);
            Route::get('/cogs', [ReportController::class, 'cogs']);
        });

        Route::middleware('permission:reports.read')->group(function () {
            Route::get('/cash-flow', [ReportController::class, 'cashFlow']);
            Route::get('/sales-void', [ReportController::class, 'salesVoid']);
            Route::get('/warehouse', [ReportController::class, 'warehouse']);
            $exportTypes = \App\Services\ReportExportService::ALLOWED_TYPES;
            Route::get('/export/{type}', [ReportController::class, 'exportCsv'])->whereIn('type', $exportTypes);
            Route::get('/export-excel/{type}', [ReportController::class, 'exportExcel'])->whereIn('type', $exportTypes);
            Route::get('/export-pdf/{type}', [ReportController::class, 'exportPdf'])->whereIn('type', $exportTypes);
        });
    });

    // Settings, Users & Activity Logs
    Route::get('/settings', [SettingController::class, 'index'])->middleware('permission:settings.read');
    Route::put('/settings', [SettingController::class, 'update'])->middleware('permission:settings.update');

    Route::get('/settings/permissions/meta', [SettingController::class, 'permissionsMeta'])->middleware('permission:users.read,users.update');
    Route::get('/settings/users', [SettingController::class, 'usersIndex'])->middleware('permission:users.read');
    Route::post('/settings/users', [SettingController::class, 'usersStore'])->middleware('permission:users.create');
    Route::put('/settings/users/{user}', [SettingController::class, 'usersUpdate'])->middleware('permission:users.update');
    Route::put('/settings/users/{user}/permissions', [SettingController::class, 'usersUpdatePermissions'])->middleware('permission:users.update');
    Route::delete('/settings/users/{user}', [SettingController::class, 'usersDestroy'])->middleware('permission:users.delete');
    Route::post('/settings/users/{user}/void-pin', [SettingController::class, 'updateVoidPin'])->middleware('permission:users.update');

    Route::get('/activity-logs', [SettingController::class, 'activityLogs'])->middleware('permission:activity_log.read');

    Route::middleware('permission:special.system_maintenance')->group(function () {
        Route::get('/settings/backup', [SettingController::class, 'backup']);
        Route::get('/settings/backups', [SettingController::class, 'savedBackups']);
        Route::post('/settings/backups/run', [SettingController::class, 'runServerBackup']);
        Route::get('/settings/backups/{filename}', [SettingController::class, 'downloadSavedBackup']);
        Route::post('/settings/restore', [SettingController::class, 'restore']);
        Route::post('/settings/reset', [SettingController::class, 'resetSystem']);
    });
});
