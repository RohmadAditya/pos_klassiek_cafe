<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\PaymentMethod;
use App\Models\Purchase;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Shift;
use App\Models\StockOpname;
use App\Models\User;
use App\Models\WarehouseMovement;
use Carbon\Carbon;

class ReportService
{
    public function parseDateRange(?string $startDate, ?string $endDate): array
    {
        $start = $startDate ? Carbon::parse($startDate)->startOfDay() : now()->startOfMonth()->startOfDay();
        $end = $endDate ? Carbon::parse($endDate)->endOfDay() : now()->endOfDay();
        if ($start->gt($end)) {
            $tmp = $start->copy()->startOfDay();
            $start = $end->copy()->startOfDay();
            $end = $tmp->endOfDay();
        }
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
        $metrics = $this->computeProfitLossMetrics($start, $end);

        $periodDays = max(1, (int) $start->copy()->startOfDay()->diffInDays($end->copy()->startOfDay()) + 1);
        $prevEnd = $start->copy()->subDay()->endOfDay();
        $prevStart = $prevEnd->copy()->subDays($periodDays - 1)->startOfDay();
        $prev = $this->computeProfitLossMetrics($prevStart, $prevEnd);

        $pctDelta = static function (float $current, float $previous): float {
            if (abs($previous) > 0.0001) {
                return round((($current - $previous) / abs($previous)) * 100, 1);
            }
            return $current > 0 ? 100.0 : ($current < 0 ? -100.0 : 0.0);
        };

        $metrics['period'] = ['start' => $start->toDateString(), 'end' => $end->toDateString()];
        $metrics['previous_period'] = [
            'start' => $prevStart->toDateString(),
            'end' => $prevEnd->toDateString(),
            'net_sales' => $prev['net_sales'],
            'net_operating_profit' => $prev['net_operating_profit'],
            'revenue_change_pct' => $pctDelta($metrics['net_sales'], $prev['net_sales']),
            'profit_change_pct' => $pctDelta($metrics['net_operating_profit'], $prev['net_operating_profit']),
        ];

        return $metrics;
    }

    private function computeProfitLossMetrics(Carbon $start, Carbon $end): array
    {
        $sales = Sale::with('items')
            ->whereBetween('created_at', [$start, $end])
            ->get();

        $completedSales = $sales->where('status', 'completed');
        $voidSales = $sales->where('status', 'void');

        $completedGross = round((float) $completedSales->sum(fn ($s) => $s->subtotal + $s->tax_amount), 2);
        $promoDiscounts = round((float) $completedSales->sum('discount_amount'), 2);
        $taxCollected = round((float) $completedSales->sum('tax_amount'), 2);
        $voidTotal = round((float) $voidSales->sum('grand_total'), 2);
        $grossSalesBeforeDiscount = round($completedGross + $voidTotal, 2);
        $netSales = round((float) $completedSales->sum('grand_total'), 2);
        $netSalesExTax = round($netSales - $taxCollected, 2);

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

        $grossMarginPct = $netSales > 0 ? round(($grossProfit / $netSales) * 100, 1) : 0.0;
        $netMarginPct = $netSales > 0 ? round(($netOperatingProfit / $netSales) * 100, 1) : 0.0;
        $expenseRatioPct = $netSales > 0 ? round(($totalOperatingExpenses / $netSales) * 100, 1) : 0.0;

        return [
            'gross_sales' => $grossSalesBeforeDiscount,
            'promo_discounts' => $promoDiscounts,
            'void_amount' => $voidTotal,
            'tax_collected' => $taxCollected,
            'net_sales' => $netSales,
            'net_sales_ex_tax' => $netSalesExTax,
            'total_cogs' => $totalCogs,
            'gross_profit' => $grossProfit,
            'gross_margin_pct' => $grossMarginPct,
            'other_income' => $otherIncome,
            'petty_cash_expenses' => $totalOperationalPettyCash,
            'utility_salary_rent' => $utilitySalaryRent,
            'inventory_and_shift_variance' => $varianceNetExpense,
            'total_operating_expenses' => $totalOperatingExpenses,
            'expense_ratio_pct' => $expenseRatioPct,
            'net_operating_profit' => $netOperatingProfit,
            'net_margin_pct' => $netMarginPct,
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

        $selectedCoa = $coaId ? ChartOfAccount::find($coaId) : null;
        $normalCredit = false;
        if ($selectedCoa) {
            $isCreditCategory = in_array($selectedCoa->category, ['equity', 'revenue', 'liability'], true);
            $isContra = in_array($selectedCoa->code, ['3102', '4102'], true);
            $normalCredit = $isCreditCategory && ! $isContra;
        }

        $openingBalance = 0.0;
        if ($coaId) {
            $prior = LedgerEntry::query()
                ->where('coa_id', $coaId)
                ->where('entry_date', '<', $start)
                ->selectRaw('COALESCE(SUM(debit), 0) as deb, COALESCE(SUM(credit), 0) as cred')
                ->first();
            $pDeb = (float) ($prior->deb ?? 0);
            $pCred = (float) ($prior->cred ?? 0);
            $openingBalance = round($normalCredit ? ($pCred - $pDeb) : ($pDeb - $pCred), 2);
        }

        $query = LedgerEntry::with('coa')
            ->whereBetween('entry_date', [$start, $end])
            ->orderBy('entry_date')
            ->orderBy('id');

        if ($coaId) {
            $query->where('coa_id', $coaId);
        }

        $entries = $query->get();
        $runningBalance = $openingBalance;
        $rows = [];

        foreach ($entries as $entry) {
            $delta = $normalCredit
                ? ((float) $entry->credit - (float) $entry->debit)
                : ((float) $entry->debit - (float) $entry->credit);
            $runningBalance = round($runningBalance + $delta, 2);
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
            'coa_id' => $coaId,
            'normal_balance' => $normalCredit ? 'credit' : 'debit',
            'opening_balance' => $openingBalance,
            'total_debit' => round((float) $entries->sum('debit'), 2),
            'total_credit' => round((float) $entries->sum('credit'), 2),
            'closing_balance' => $runningBalance,
            'entries' => $rows,
        ];
    }

    /**
     * Kartu Laporan Penjualan & Void.
     */
    public function salesAndVoid(
        ?string $startDate,
        ?string $endDate,
        bool $canSeeHpp,
        ?int $paymentMethodId = null,
        ?int $userId = null,
        ?string $orderType = null
    ): array {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        $applyFilters = static function ($query) use ($paymentMethodId, $userId, $orderType) {
            if ($paymentMethodId) {
                $query->where('payment_method_id', $paymentMethodId);
            }
            if ($userId) {
                $query->where('user_id', $userId);
            }
            if ($orderType && in_array($orderType, ['dine_in', 'takeaway'], true)) {
                $query->where('order_type', $orderType);
            }
        };

        $completedQuery = Sale::with(['items', 'paymentMethod', 'user', 'voidAuthorizedByUser'])
            ->where('status', 'completed')
            ->whereBetween('created_at', [$start, $end]);
        $applyFilters($completedQuery);

        $voidQuery = Sale::with(['items', 'paymentMethod', 'user', 'voidAuthorizedByUser'])
            ->where('status', 'void')
            ->where(function ($q) use ($start, $end) {
                $q->whereBetween('voided_at', [$start, $end])
                    ->orWhere(function ($fallback) use ($start, $end) {
                        $fallback->whereNull('voided_at')
                            ->whereBetween('created_at', [$start, $end]);
                    });
            });
        $applyFilters($voidQuery);

        $completedModels = $completedQuery->latest('created_at')->get();
        $voidModels = $voidQuery->orderByDesc('voided_at')->orderByDesc('created_at')->get();

        $mapRow = static function (Sale $s, bool $isVoid) use ($canSeeHpp): array {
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

            if ($isVoid) {
                $row['void_reason'] = $s->void_reason;
                $row['void_authorized_by'] = $s->voidAuthorizedByUser?->name;
                $row['voided_at'] = $s->voided_at?->toIso8601String();
            }

            return $row;
        };

        $completed = $completedModels->map(fn (Sale $s) => $mapRow($s, false))->values()->all();
        $voids = $voidModels->map(fn (Sale $s) => $mapRow($s, true))->values()->all();

        $completedTotal = round((float) $completedModels->sum('grand_total'), 2);
        $voidTotal = round((float) $voidModels->sum('grand_total'), 2);
        $totalAttempts = count($completed) + count($voids);

        $paymentBreakdown = $completedModels
            ->groupBy(fn (Sale $s) => $s->paymentMethod?->name ?? 'Lainnya')
            ->map(fn ($group, $name) => [
                'name' => $name,
                'count' => $group->count(),
                'total' => round((float) $group->sum('grand_total'), 2),
            ])
            ->sortByDesc('total')
            ->values();

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'summary' => [
                'completed_count' => count($completed),
                'completed_total' => $completedTotal,
                'total_discount' => round((float) $completedModels->sum('discount_amount'), 2),
                'total_tax' => round((float) $completedModels->sum('tax_amount'), 2),
                'void_count' => count($voids),
                'void_total' => $voidTotal,
                'void_rate_pct' => $totalAttempts > 0 ? round((count($voids) / $totalAttempts) * 100, 1) : 0.0,
                'payment_breakdown' => $paymentBreakdown,
            ],
            'filters' => [
                'payment_methods' => PaymentMethod::orderBy('name')->get(['id', 'name']),
                'cashiers' => User::orderBy('name')->get(['id', 'name']),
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

        $periodAgg = WarehouseMovement::query()
            ->whereBetween('created_at', [$start, $end])
            ->selectRaw('raw_material_id, type, reference_type, SUM(qty) as total_qty')
            ->groupBy('raw_material_id', 'type', 'reference_type')
            ->get()
            ->groupBy('raw_material_id');

        $afterNetByMat = WarehouseMovement::query()
            ->where('created_at', '>', $end)
            ->selectRaw("raw_material_id, SUM(CASE WHEN type = 'stock_out' THEN -qty ELSE qty END) as after_net")
            ->groupBy('raw_material_id')
            ->pluck('after_net', 'raw_material_id');

        $rows = $materials->map(function (RawMaterial $mat) use ($periodAgg, $afterNetByMat) {
            $agg = $periodAgg->get($mat->id) ?? collect();
            $openingStock = round((float) $agg->where('type', 'opening_stock')->sum('total_qty'), 3);
            $stockIn = round((float) $agg->where('type', 'stock_in')->sum('total_qty'), 3);
            $stockOutRows = $agg->where('type', 'stock_out');
            $stockOut = round((float) $stockOutRows->sum('total_qty'), 3);
            $stockOutPos = round((float) $stockOutRows->where('reference_type', 'sale')->sum('total_qty'), 3);
            $stockOutManual = round((float) $stockOutRows->where('reference_type', 'stock_out_manual')->sum('total_qty'), 3);
            $opnameAdj = round((float) $agg->where('type', 'stock_opname')->sum('total_qty'), 3);

            $afterNet = (float) ($afterNetByMat->get($mat->id) ?? 0);
            $endPeriodStock = round((float) $mat->current_stock - $afterNet, 3);
            $netPeriodChange = round($openingStock + $stockIn - $stockOut + $opnameAdj, 3);
            $startPeriodStock = round($endPeriodStock - $netPeriodChange, 3);

            $assetValue = round($endPeriodStock * (float) $mat->last_buy_price, 2);

            return [
                'raw_material_id' => $mat->id,
                'code' => $mat->code,
                'name' => $mat->name,
                'unit' => $mat->unit,
                'start_stock' => $startPeriodStock,
                'opening_stock' => $openingStock,
                'stock_in' => $stockIn,
                'stock_out' => $stockOut,
                'stock_out_pos' => $stockOutPos,
                'stock_out_manual' => $stockOutManual,
                'opname_adjustment' => $opnameAdj,
                'end_stock' => $endPeriodStock,
                'current_stock' => (float) $mat->current_stock,
                'min_stock' => (float) $mat->min_stock,
                'last_buy_price' => (float) $mat->last_buy_price,
                'asset_value' => $assetValue,
                'status' => $mat->stockStatus(),
            ];
        });

        $opnames = StockOpname::with(['user', 'approvedByUser'])
            ->whereBetween('opname_date', [$start->toDateString(), $end->toDateString()])
            ->latest('opname_date')
            ->get()
            ->map(fn (StockOpname $op) => [
                'id' => $op->id,
                'opname_no' => $op->opname_no,
                'opname_date' => $op->opname_date?->toDateString(),
                'status' => $op->status,
                'user_name' => $op->user?->name,
                'approved_by_name' => $op->approvedByUser?->name,
                'approved_at' => $op->approved_at?->toIso8601String(),
                'total_variance_value' => (float) $op->total_variance_value,
                'notes' => $op->notes,
            ]);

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

        $query = SaleItem::query()
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->leftJoin('products', 'products.id', '=', 'sale_items.product_id')
            ->leftJoin('categories', 'categories.id', '=', 'products.category_id')
            ->where('sales.status', 'completed')
            ->whereBetween('sales.created_at', [$start, $end]);

        if ($categoryId) {
            $query->where('products.category_id', $categoryId);
        }

        if ($search && trim($search) !== '') {
            $term = '%' . trim($search) . '%';
            $query->where('sale_items.product_name', 'like', $term);
        }

        $grouped = $query
            ->selectRaw('sale_items.product_id, sale_items.product_name, MAX(categories.name) as category_name, SUM(sale_items.qty) as qty_sold, SUM(sale_items.qty * sale_items.unit_hpp_price) as total_hpp, SUM(sale_items.subtotal) as total_sales')
            ->groupBy('sale_items.product_id', 'sale_items.product_name')
            ->orderByDesc('total_sales')
            ->get();

        $totalNetRevenue = round((float) Sale::query()
            ->where('status', 'completed')
            ->whereBetween('created_at', [$start, $end])
            ->sum('grand_total'), 2);

        $totalItemSales = round((float) $grouped->sum('total_sales'), 2);
        $totalHpp = round((float) $grouped->sum('total_hpp'), 2);
        $isFiltered = (bool) ($categoryId || ($search && trim($search) !== ''));
        $revenueBase = $isFiltered ? $totalItemSales : ($totalNetRevenue > 0 ? $totalNetRevenue : $totalItemSales);
        $discountTaxDiff = $isFiltered ? 0.0 : round($revenueBase - $totalItemSales, 2);

        $zeroHppCount = 0;
        $rows = $grouped->map(function ($r) use ($totalItemSales, &$zeroHppCount) {
            $qtySold = (int) $r->qty_sold;
            $rowHpp = round((float) $r->total_hpp, 2);
            $rowSales = round((float) $r->total_sales, 2);
            $avgUnitHpp = $qtySold > 0 ? round($rowHpp / $qtySold, 2) : 0.0;
            $grossProfit = round($rowSales - $rowHpp, 2);
            $marginPct = $rowSales > 0 ? round(($grossProfit / $rowSales) * 100, 1) : 0.0;
            $revenueSharePct = $totalItemSales > 0 ? round(($rowSales / $totalItemSales) * 100, 1) : 0.0;
            $missingHpp = $qtySold > 0 && $avgUnitHpp <= 0;
            if ($missingHpp) {
                $zeroHppCount++;
            }

            return [
                'product_id' => $r->product_id,
                'product_name' => $r->product_name,
                'category_name' => $r->category_name ?? '-',
                'qty_sold' => $qtySold,
                'unit_hpp_snapshot' => $avgUnitHpp,
                'total_hpp' => $rowHpp,
                'total_sales' => $rowSales,
                'gross_profit' => $grossProfit,
                'gross_margin_pct' => $marginPct,
                'revenue_share_pct' => $revenueSharePct,
                'missing_hpp' => $missingHpp,
            ];
        })->values();

        $totalGrossProfit = round($revenueBase - $totalHpp, 2);
        $foodCostRatio = $revenueBase > 0 ? round(($totalHpp / $revenueBase) * 100, 1) : 0.0;

        return [
            'period' => ['start' => $start->toDateString(), 'end' => $end->toDateString()],
            'summary' => [
                'total_hpp' => $totalHpp,
                'total_item_sales' => $totalItemSales,
                'discount_tax_diff' => $discountTaxDiff,
                'net_revenue' => $revenueBase,
                'gross_profit' => $totalGrossProfit,
                'food_cost_ratio_pct' => $foodCostRatio,
                'zero_hpp_count' => $zeroHppCount,
            ],
            'items' => $rows,
        ];
    }
}
