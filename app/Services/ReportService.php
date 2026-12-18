<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\Purchase;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Shift;
use App\Models\StockOpname;
use App\Models\WarehouseMovement;
use Carbon\Carbon;

class ReportService
{
    public function parseDateRange(?string $startDate, ?string $endDate): array
    {
        $start = $startDate ? Carbon::parse($startDate)->startOfDay() : now()->startOfMonth()->startOfDay();
        $end = $endDate ? Carbon::parse($endDate)->endOfDay() : now()->endOfDay();
        return [$start, $end];
    }

    public function dashboardSummary(?string $startDate, ?string $endDate, bool $canSeeHpp): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $completedSales = Sale::query()
            ->where('status', 'completed')
            ->whereBetween('created_at', [$start, $end])
            ->with(['paymentMethod', 'items.product.category'])
            ->get();

        $netRevenue = round((float) $completedSales->sum('grand_total'), 2);
        $totalTransactions = $completedSales->count();
        $avgOrderValue = $totalTransactions > 0 ? round($netRevenue / $totalTransactions, 2) : 0.0;

        // Previous period comparison (same span immediately preceding $start)
        $periodDays = max(1, (int) $start->copy()->startOfDay()->diffInDays($end->copy()->startOfDay()) + 1);
        $prevEnd = $start->copy()->subDay()->endOfDay();
        $prevStart = $prevEnd->copy()->subDays($periodDays - 1)->startOfDay();
        $prevSalesQuery = Sale::query()
            ->where('status', 'completed')
            ->whereBetween('created_at', [$prevStart, $prevEnd]);
        $prevRevenue = round((float) (clone $prevSalesQuery)->sum('grand_total'), 2);
        $prevTransactions = (int) (clone $prevSalesQuery)->count();

        $calcPctChange = static function (float $current, float $previous): ?float {
            if ($previous > 0) {
                return round((($current - $previous) / $previous) * 100, 1);
            }
            return $current > 0 ? 100.0 : 0.0;
        };

        $activePurchases = Purchase::query()
            ->where('status', 'active')
            ->whereBetween('purchase_date', [$start, $end])
            ->sum('total_amount');

        $totalHpp = round((float) $completedSales->sum(
            fn (Sale $sale) => $sale->items->sum(fn (SaleItem $i) => $i->qty * $i->unit_hpp_price)
        ), 2);

        // Daily trend series
        $dailySales = $completedSales->groupBy(fn (Sale $s) => $s->created_at->format('Y-m-d'));
        $dailyPurchases = Purchase::query()
            ->where('status', 'active')
            ->whereBetween('purchase_date', [$start, $end])
            ->get()
            ->groupBy(fn (Purchase $p) => $p->purchase_date->format('Y-m-d'));

        $labels = [];
        $salesTrend = [];
        $purchaseTrend = [];
        $cursor = $start->copy()->startOfDay();
        $limit = 0;
        while ($cursor->lte($end) && $limit < 62) {
            $key = $cursor->format('Y-m-d');
            $labels[] = $cursor->format('d M');
            $salesTrend[] = round((float) ($dailySales->get($key)?->sum('grand_total') ?? 0), 2);
            $purchaseTrend[] = round((float) ($dailyPurchases->get($key)?->sum('total_amount') ?? 0), 2);
            $cursor->addDay();
            $limit++;
        }

        // Peak hours by order count
        $hourlyBuckets = $completedSales->groupBy(fn (Sale $s) => (int) $s->created_at->format('G'));
        $activeHours = $hourlyBuckets->keys()->all();
        $minHour = ! empty($activeHours) ? min(8, min($activeHours)) : 8;
        $maxHour = ! empty($activeHours) ? max(22, max($activeHours)) : 22;

        $peakLabels = [];
        $peakOrders = [];
        $peakRevenues = [];
        $busiestHour = null;
        $busiestCount = 0;

        for ($h = $minHour; $h <= $maxHour; $h++) {
            $bucket = $hourlyBuckets->get($h);
            $cnt = $bucket ? $bucket->count() : 0;
            $rev = $bucket ? round((float) $bucket->sum('grand_total'), 2) : 0.0;
            $label = sprintf('%02d:00', $h);
            $peakLabels[] = $label;
            $peakOrders[] = $cnt;
            $peakRevenues[] = $rev;
            if ($cnt > $busiestCount) {
                $busiestCount = $cnt;
                $busiestHour = $label;
            }
        }

        // Dine-In vs Takeaway mix
        $dineInSales = $completedSales->where('order_type', 'dine_in');
        $takeawaySales = $completedSales->where('order_type', 'takeaway');
        $dineInCount = $dineInSales->count();
        $takeawayCount = $takeawaySales->count();
        $orderTypeMix = [
            'dine_in' => [
                'count' => $dineInCount,
                'total' => round((float) $dineInSales->sum('grand_total'), 2),
                'pct' => $totalTransactions > 0 ? round(($dineInCount / $totalTransactions) * 100, 1) : 0.0,
            ],
            'takeaway' => [
                'count' => $takeawayCount,
                'total' => round((float) $takeawaySales->sum('grand_total'), 2),
                'pct' => $totalTransactions > 0 ? round(($takeawayCount / $totalTransactions) * 100, 1) : 0.0,
            ],
        ];

        // Category revenue mix
        $categoryMix = $completedSales
            ->flatMap(fn (Sale $s) => $s->items)
            ->groupBy(fn (SaleItem $item) => $item->product?->category?->name ?? 'Lainnya')
            ->map(function ($group, $name) use ($netRevenue) {
                $first = $group->first();
                $total = round((float) $group->sum('subtotal'), 2);
                return [
                    'name' => $name,
                    'badge_color' => $first?->product?->category?->badge_color ?? '#B87A3D',
                    'qty' => (int) $group->sum('qty'),
                    'total' => $total,
                    'pct' => $netRevenue > 0 ? round(($total / $netRevenue) * 100, 1) : 0.0,
                ];
            })
            ->sortByDesc('total')
            ->values();

        // Void control summary
        $voidQuery = Sale::query()
            ->where('status', 'void')
            ->whereBetween('created_at', [$start, $end]);
        $voidSummary = [
            'count' => (int) (clone $voidQuery)->count(),
            'total' => round((float) (clone $voidQuery)->sum('grand_total'), 2),
        ];

        // Payment composition
        $paymentMix = $completedSales
            ->groupBy(fn (Sale $s) => $s->paymentMethod?->name ?? 'Lainnya')
            ->map(fn ($group, $name) => [
                'name' => $name,
                'count' => $group->count(),
                'total' => round((float) $group->sum('grand_total'), 2),
            ])
            ->values();

        // Top 5 best selling products
        $topProducts = SaleItem::query()
            ->whereHas('sale', fn ($q) => $q->where('status', 'completed')->whereBetween('created_at', [$start, $end]))
            ->selectRaw('product_name, SUM(qty) as total_qty, SUM(subtotal) as total_sales')
            ->groupBy('product_name')
            ->orderByDesc('total_qty')
            ->limit(5)
            ->get()
            ->map(fn ($r) => [
                'product_name' => $r->product_name,
                'total_qty' => (int) $r->total_qty,
                'total_sales' => round((float) $r->total_sales, 2),
            ]);

        $recentSales = Sale::query()
            ->with(['paymentMethod', 'user'])
            ->whereBetween('created_at', [$start, $end])
            ->latest('created_at')
            ->limit(8)
            ->get()
            ->map(fn (Sale $s) => [
                'id' => $s->id,
                'invoice_no' => $s->invoice_no,
                'order_type' => $s->order_type,
                'table_no' => $s->table_no,
                'customer_name' => $s->customer_name,
                'payment_method' => $s->paymentMethod?->name,
                'cashier' => $s->user?->name,
                'grand_total' => (float) $s->grand_total,
                'status' => $s->status,
                'created_at' => $s->created_at?->toIso8601String(),
            ]);

        $kpis = [
            'net_revenue' => $netRevenue,
            'prev_revenue' => $prevRevenue,
            'revenue_change_pct' => $calcPctChange($netRevenue, $prevRevenue),
            'total_purchases' => round((float) $activePurchases, 2),
            'total_transactions' => $totalTransactions,
            'prev_transactions' => $prevTransactions,
            'transactions_change_pct' => $calcPctChange((float) $totalTransactions, (float) $prevTransactions),
            'avg_order_value' => $avgOrderValue,
        ];

        if ($canSeeHpp) {
            $grossProfit = round($netRevenue - $totalHpp, 2);
            $grossMarginPct = $netRevenue > 0 ? round(($grossProfit / $netRevenue) * 100, 1) : 0.0;
            $kpis['total_hpp'] = $totalHpp;
            $kpis['gross_profit'] = $grossProfit;
            $kpis['gross_margin_pct'] = $grossMarginPct;
        }

        return [
            'period' => [
                'start' => $start->toDateString(),
                'end' => $end->toDateString(),
            ],
            'kpis' => $kpis,
            'trend' => [
                'labels' => $labels,
                'sales' => $salesTrend,
                'purchases' => $purchaseTrend,
            ],
            'peak_hours' => [
                'labels' => $peakLabels,
                'orders' => $peakOrders,
                'revenues' => $peakRevenues,
                'busiest_hour' => $busiestHour,
                'busiest_count' => $busiestCount,
            ],
            'order_type_mix' => $orderTypeMix,
            'category_mix' => $categoryMix,
            'void_summary' => $voidSummary,
            'payment_mix' => $paymentMix,
            'top_products' => $topProducts,
            'recent_sales' => $recentSales,
        ];
    }

    /**
     * Kartu Laporan Laba Rugi (Superadmin & Owner).
     */
    public function profitLoss(?string $startDate, ?string $endDate): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $sales = Sale::with('items')
            ->whereBetween('created_at', [$start, $end])
            ->get();

        $completedSales = $sales->where('status', 'completed');
        $voidSales = $sales->where('status', 'void');

        $completedGross = round((float) $completedSales->sum(fn ($s) => $s->subtotal + $s->tax_amount), 2);
        $promoDiscounts = round((float) $completedSales->sum('discount_amount'), 2);
        $voidTotal = round((float) $voidSales->sum('grand_total'), 2);
        $grossSalesBeforeDiscount = round($completedGross + $voidTotal, 2);
        $netSales = round((float) $completedSales->sum('grand_total'), 2);

        $totalCogs = round((float) $completedSales->sum(
            fn (Sale $s) => $s->items->sum(fn (SaleItem $i) => $i->qty * $i->unit_hpp_price)
        ), 2);

        $grossProfit = round($netSales - $totalCogs, 2);

        // Petty cash non-stock expenses (5201) — excludes raw material purchases (1201) to prevent double counting
        $pettyCashExpenses = round((float) Purchase::query()
            ->where('status', 'active')
            ->where('expense_type', 'operational_petty_cash')
            ->whereBetween('purchase_date', [$start, $end])
            ->sum('total_amount'), 2);

        // Non-cashier operating expenses & other income (excluding Equity 3101/3102)
        $coa5201 = ChartOfAccount::where('code', '5201')->first();
        $coa5202 = ChartOfAccount::where('code', '5202')->first();
        $coa4201 = ChartOfAccount::where('code', '4201')->first();

        $nonCashier5201 = $coa5201 ? round((float) CashBankTransaction::query()
            ->where('status', 'posted')
            ->where('type', 'cash_out')
            ->where('coa_id', $coa5201->id)
            ->whereBetween('trx_date', [$start, $end])
            ->sum('amount'), 2) : 0.0;

        $utilitySalaryRent = $coa5202 ? round((float) CashBankTransaction::query()
            ->where('status', 'posted')
            ->where('type', 'cash_out')
            ->where('coa_id', $coa5202->id)
            ->whereBetween('trx_date', [$start, $end])
            ->sum('amount'), 2) : 0.0;

        $otherIncome = $coa4201 ? round((float) CashBankTransaction::query()
            ->where('status', 'posted')
            ->where('type', 'cash_in')
            ->where('coa_id', $coa4201->id)
            ->whereBetween('trx_date', [$start, $end])
            ->sum('amount'), 2) : 0.0;

        // Opname & shift variances from ledger (5203)
        $coa5203 = ChartOfAccount::where('code', '5203')->first();
        $varianceNetExpense = 0.0;
        if ($coa5203) {
            $deb = (float) LedgerEntry::where('coa_id', $coa5203->id)->whereBetween('entry_date', [$start, $end])->sum('debit');
            $cred = (float) LedgerEntry::where('coa_id', $coa5203->id)->whereBetween('entry_date', [$start, $end])->sum('credit');
            $varianceNetExpense = round($deb - $cred, 2);
        }

        $totalOperationalPettyCash = round($pettyCashExpenses + $nonCashier5201, 2);
        $totalOperatingExpenses = round($totalOperationalPettyCash + $utilitySalaryRent + $varianceNetExpense, 2);
        $netOperatingProfit = round($grossProfit + $otherIncome - $totalOperatingExpenses, 2);

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'gross_sales' => $grossSalesBeforeDiscount,
            'promo_discounts' => $promoDiscounts,
            'void_amount' => $voidTotal,
            'net_sales' => $netSales,
            'total_cogs' => $totalCogs,
            'gross_profit' => $grossProfit,
            'other_income' => $otherIncome,
            'petty_cash_expenses' => $totalOperationalPettyCash,
            'utility_salary_rent' => $utilitySalaryRent,
            'inventory_and_shift_variance' => $varianceNetExpense,
            'total_operating_expenses' => $totalOperatingExpenses,
            'net_operating_profit' => $netOperatingProfit,
        ];
    }

    /**
     * Kartu Laporan Arus Kas (Cash Flow).
     */
    public function cashFlow(?string $startDate, ?string $endDate, ?string $role = null): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $drawerSalesIn = round((float) Sale::query()
            ->where('status', 'completed')
            ->whereBetween('created_at', [$start, $end])
            ->whereHas('paymentMethod', fn ($q) => $q->where('cash_flow_type', 'cash_drawer'))
            ->sum('grand_total'), 2);

        $nonCashSalesIn = round((float) Sale::query()
            ->where('status', 'completed')
            ->whereBetween('created_at', [$start, $end])
            ->whereHas('paymentMethod', fn ($q) => $q->where('cash_flow_type', 'non_cash'))
            ->sum('grand_total'), 2);

        $drawerPurchasesOut = round((float) Purchase::query()
            ->where('status', 'active')
            ->where('funding_source', 'cash_drawer')
            ->whereBetween('purchase_date', [$start, $end])
            ->sum('total_amount'), 2);

        $centralPurchasesOut = round((float) Purchase::query()
            ->where('status', 'active')
            ->where('funding_source', 'central_transfer')
            ->whereBetween('purchase_date', [$start, $end])
            ->sum('total_amount'), 2);

        $nonCashierTrx = CashBankTransaction::with(['fromAccount', 'toAccount', 'coa'])
            ->where('status', 'posted')
            ->whereBetween('trx_date', [$start, $end])
            ->get();

        $nonCashierInDrawer = 0.0;
        $nonCashierInBankCentral = 0.0;
        $nonCashierOutDrawer = 0.0;
        $nonCashierOutBankCentral = 0.0;
        $transfers = [];

        foreach ($nonCashierTrx as $trx) {
            if ($trx->type === 'transfer') {
                $transfers[] = [
                    'trx_no' => $trx->trx_no,
                    'trx_date' => $trx->trx_date?->toDateTimeString(),
                    'from' => $trx->fromAccount?->name,
                    'to' => $trx->toAccount?->name,
                    'amount' => (float) $trx->amount,
                    'description' => $trx->description,
                ];
            } elseif ($trx->type === 'cash_in') {
                if ($trx->toAccount?->account_type === 'cash_drawer') {
                    $nonCashierInDrawer += (float) $trx->amount;
                } else {
                    $nonCashierInBankCentral += (float) $trx->amount;
                }
            } elseif ($trx->type === 'cash_out') {
                if ($trx->fromAccount?->account_type === 'cash_drawer') {
                    $nonCashierOutDrawer += (float) $trx->amount;
                } else {
                    $nonCashierOutBankCentral += (float) $trx->amount;
                }
            }
        }

        $shiftOpeningTotal = round((float) Shift::whereBetween('opened_at', [$start, $end])->sum('opening_cash'), 2);
        $totalInflow = round($drawerSalesIn + $nonCashSalesIn + $nonCashierInDrawer + $nonCashierInBankCentral, 2);
        $totalOutflow = round($drawerPurchasesOut + $centralPurchasesOut + $nonCashierOutDrawer + $nonCashierOutBankCentral, 2);

        if ($role === 'spv') {
            $activeShift = Shift::where('status', 'open')->latest('opened_at')->first();
            return [
                'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
                'scope' => 'shift_only',
                'active_shift' => $activeShift,
                'drawer_channel' => [
                    'opening_cash' => $activeShift ? (float) $activeShift->opening_cash : 0.0,
                    'sales_in' => $drawerSalesIn,
                    'non_cashier_in' => round($nonCashierInDrawer, 2),
                    'purchases_out' => $drawerPurchasesOut,
                    'non_cashier_out' => round($nonCashierOutDrawer, 2),
                ],
                'non_cash_sales_in' => $nonCashSalesIn,
                'transfers' => $transfers,
            ];
        }

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'scope' => 'all_accounts',
            'shift_opening_total' => $shiftOpeningTotal,
            'drawer_channel' => [
                'sales_in' => $drawerSalesIn,
                'non_cashier_in' => round($nonCashierInDrawer, 2),
                'purchases_out' => $drawerPurchasesOut,
                'non_cashier_out' => round($nonCashierOutDrawer, 2),
                'net' => round($drawerSalesIn + $nonCashierInDrawer - $drawerPurchasesOut - $nonCashierOutDrawer, 2),
            ],
            'non_cash_channel' => [
                'sales_in' => $nonCashSalesIn,
                'non_cashier_in' => round($nonCashierInBankCentral, 2),
                'purchases_out' => $centralPurchasesOut,
                'non_cashier_out' => round($nonCashierOutBankCentral, 2),
                'net' => round($nonCashSalesIn + $nonCashierInBankCentral - $centralPurchasesOut - $nonCashierOutBankCentral, 2),
            ],
            'total_inflow' => $totalInflow,
            'total_outflow' => $totalOutflow,
            'net_cash_flow' => round($totalInflow - $totalOutflow, 2),
            'transfers' => $transfers,
            'account_balances' => CashBankAccount::with('coa')->where('is_active', true)->get(),
        ];
    }

    /**
     * Kartu Rincian Transaksi Buku Besar (Superadmin & Owner).
     */
    public function generalLedger(?string $startDate, ?string $endDate, ?int $coaId = null): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $query = LedgerEntry::with('coa')
            ->whereBetween('entry_date', [$start, $end])
            ->orderBy('entry_date')
            ->orderBy('id');

        if ($coaId) {
            $query->where('coa_id', $coaId);
        }

        $entries = $query->get();
        $runningBalance = 0.0;
        $rows = [];

        foreach ($entries as $entry) {
            $runningBalance = round($runningBalance + (float) $entry->debit - (float) $entry->credit, 2);
            $rows[] = [
                'id' => $entry->id,
                'entry_date' => $entry->entry_date?->toIso8601String(),
                'reference_no' => $entry->reference_no,
                'source_type' => $entry->source_type,
                'coa_id' => $entry->coa_id,
                'coa_code' => $entry->coa?->code,
                'account_name' => $entry->account_name,
                'debit' => (float) $entry->debit,
                'credit' => (float) $entry->credit,
                'running_balance' => $runningBalance,
                'description' => $entry->description,
            ];
        }

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'total_debit' => round((float) $entries->sum('debit'), 2),
            'total_credit' => round((float) $entries->sum('credit'), 2),
            'entries' => $rows,
        ];
    }

    /**
     * Kartu Laporan Penjualan & Void.
     */
    public function salesAndVoid(?string $startDate, ?string $endDate, bool $canSeeHpp): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $sales = Sale::with(['items', 'paymentMethod', 'user', 'voidAuthorizedByUser'])
            ->whereBetween('created_at', [$start, $end])
            ->latest('created_at')
            ->get();

        $completed = [];
        $voids = [];

        foreach ($sales as $s) {
            $hppTotal = (float) $s->items->sum(fn ($i) => $i->qty * $i->unit_hpp_price);
            $row = [
                'id' => $s->id,
                'invoice_no' => $s->invoice_no,
                'created_at' => $s->created_at?->toIso8601String(),
                'order_type' => $s->order_type,
                'table_no' => $s->table_no,
                'customer_name' => $s->customer_name,
                'cashier' => $s->user?->name,
                'payment_method' => $s->paymentMethod?->name,
                'items_count' => (int) $s->items->sum('qty'),
                'subtotal' => (float) $s->subtotal,
                'discount_amount' => (float) $s->discount_amount,
                'tax_amount' => (float) $s->tax_amount,
                'grand_total' => (float) $s->grand_total,
                'status' => $s->status,
            ];

            if ($canSeeHpp) {
                $row['total_hpp'] = round($hppTotal, 2);
                $row['gross_profit'] = round((float) $s->grand_total - $hppTotal, 2);
            }

            if ($s->status === 'void') {
                $row['void_reason'] = $s->void_reason;
                $row['void_authorized_by'] = $s->voidAuthorizedByUser?->name;
                $row['voided_at'] = $s->voided_at?->toIso8601String();
                $voids[] = $row;
            } else {
                $completed[] = $row;
            }
        }

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'summary' => [
                'completed_count' => count($completed),
                'completed_total' => round(collect($completed)->sum('grand_total'), 2),
                'void_count' => count($voids),
                'void_total' => round(collect($voids)->sum('grand_total'), 2),
            ],
            'sales' => $completed,
            'voids' => $voids,
        ];
    }

    /**
     * Kartu Laporan Mutasi & Opname Gudang.
     */
    public function warehouseReport(?string $startDate, ?string $endDate): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $materials = RawMaterial::orderBy('name')->get();
        $movements = WarehouseMovement::whereBetween('created_at', [$start, $end])->get();
        $movementsAfter = WarehouseMovement::where('created_at', '>', $end)->get();

        $rows = $materials->map(function (RawMaterial $mat) use ($movements, $movementsAfter) {
            $matMoves = $movements->where('raw_material_id', $mat->id);
            $stockIn = round((float) $matMoves->where('type', 'stock_in')->sum('qty'), 3);
            $stockOut = round((float) $matMoves->where('type', 'stock_out')->sum('qty'), 3);
            $opnameAdj = round((float) $matMoves->where('type', 'stock_opname')->sum('qty'), 3);

            $afterNet = (float) $movementsAfter->where('raw_material_id', $mat->id)->sum(function ($m) {
                return $m->type === 'stock_out' ? -(float) $m->qty : (float) $m->qty;
            });

            $endPeriodStock = round((float) $mat->current_stock - $afterNet, 3);
            $netPeriodChange = round($stockIn - $stockOut + $opnameAdj, 3);
            $startPeriodStock = round($endPeriodStock - $netPeriodChange, 3);

            return [
                'raw_material_id' => $mat->id,
                'code' => $mat->code,
                'name' => $mat->name,
                'unit' => $mat->unit,
                'start_stock' => $startPeriodStock,
                'stock_in' => $stockIn,
                'stock_out' => $stockOut,
                'opname_adjustment' => $opnameAdj,
                'end_stock' => $endPeriodStock,
                'current_stock' => (float) $mat->current_stock,
                'min_stock' => (float) $mat->min_stock,
                'last_buy_price' => (float) $mat->last_buy_price,
                'asset_value' => round((float) $mat->current_stock * (float) $mat->last_buy_price, 2),
                'status' => $mat->stockStatus(),
            ];
        });

        $opnames = StockOpname::with(['user', 'approvedByUser'])
            ->whereBetween('opname_date', [$start->toDateString(), $end->toDateString()])
            ->latest('opname_date')
            ->get();

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'total_asset_value' => round((float) $rows->sum('asset_value'), 2),
            'items' => $rows->values(),
            'opnames' => $opnames,
        ];
    }

    /**
     * Kartu Laporan HPP & Analisis Margin (COGS Report) - Superadmin & Owner only.
     * Uses snapshot unit_hpp_price recorded at sale time.
     */
    public function cogsAnalysis(?string $startDate, ?string $endDate, ?int $categoryId = null, ?string $search = null): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $itemsQuery = SaleItem::query()
            ->with(['product.category', 'sale'])
            ->whereHas('sale', fn ($q) => $q->where('status', 'completed')->whereBetween('created_at', [$start, $end]));

        if ($categoryId) {
            $itemsQuery->whereHas('product', fn ($q) => $q->where('category_id', $categoryId));
        }

        if ($search && trim($search) !== '') {
            $term = '%' . trim($search) . '%';
            $itemsQuery->where('product_name', 'like', $term);
        }

        $saleItems = $itemsQuery->get();

        $totalNetRevenue = round((float) Sale::query()
            ->where('status', 'completed')
            ->whereBetween('created_at', [$start, $end])
            ->sum('grand_total'), 2);

        $grouped = $saleItems->groupBy(fn (SaleItem $i) => $i->product_id . '|' . $i->product_name);

        $rows = $grouped->map(function ($group) {
            $first = $group->first();
            $qtySold = (int) $group->sum('qty');
            $totalHpp = round((float) $group->sum(fn (SaleItem $i) => $i->qty * $i->unit_hpp_price), 2);
            $totalSales = round((float) $group->sum('subtotal'), 2);
            $avgUnitHpp = $qtySold > 0 ? round($totalHpp / $qtySold, 2) : 0.0;
            $grossProfit = round($totalSales - $totalHpp, 2);
            $marginPct = $totalSales > 0 ? round(($grossProfit / $totalSales) * 100, 1) : 0.0;

            return [
                'product_id' => $first->product_id,
                'product_name' => $first->product_name,
                'category_name' => $first->product?->category?->name ?? '-',
                'qty_sold' => $qtySold,
                'unit_hpp_snapshot' => $avgUnitHpp,
                'total_hpp' => $totalHpp,
                'total_sales' => $totalSales,
                'gross_profit' => $grossProfit,
                'gross_margin_pct' => $marginPct,
            ];
        })->sortByDesc('total_sales')->values();

        $totalHpp = round((float) $rows->sum('total_hpp'), 2);
        $totalItemSales = round((float) $rows->sum('total_sales'), 2);
        $revenueBase = ($categoryId || $search) ? $totalItemSales : ($totalNetRevenue > 0 ? $totalNetRevenue : $totalItemSales);
        $totalGrossProfit = round($revenueBase - $totalHpp, 2);
        $foodCostRatio = $revenueBase > 0 ? round(($totalHpp / $revenueBase) * 100, 1) : 0.0;

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'summary' => [
                'total_hpp' => $totalHpp,
                'net_revenue' => $revenueBase,
                'gross_profit' => $totalGrossProfit,
                'food_cost_ratio_pct' => $foodCostRatio,
            ],
            'items' => $rows,
        ];
    }
}
