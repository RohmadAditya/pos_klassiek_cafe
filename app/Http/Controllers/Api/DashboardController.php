<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\RawMaterial;
use App\Services\ReportService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class DashboardController extends Controller
{
    public function index(Request $request, ReportService $reports): JsonResponse
    {
        $user = $request->user();
        $canSeeHpp = $user->canSeeHpp();

        $summary = $reports->dashboardSummary(
            $request->query('start_date'),
            $request->query('end_date'),
            $canSeeHpp
        );

        $lowStockAlerts = RawMaterial::query()
            ->whereColumn('current_stock', '<=', 'min_stock')
            ->orderBy('current_stock')
            ->limit(8)
            ->get()
            ->map(fn (RawMaterial $m) => [
                'id' => $m->id,
                'code' => $m->code,
                'name' => $m->name,
                'unit' => $m->unit,
                'current_stock' => (float) $m->current_stock,
                'min_stock' => (float) $m->min_stock,
                'status' => $m->stockStatus(),
            ]);

        $drawerBalance = (float) (CashBankAccount::where('account_type', 'cash_drawer')->value('current_balance') ?? 0);

        return response()->json(array_merge($summary, [
            'low_stock_alerts' => $lowStockAlerts,
            'drawer_balance' => $drawerBalance,
            'can_see_hpp' => $canSeeHpp,
        ]));
    }
}
