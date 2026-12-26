<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\Purchase;
use App\Models\Sale;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\User;
use App\Services\PosTransactionService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ShiftController extends Controller
{
    public function index(Request $request, PosTransactionService $pos): JsonResponse
    {
        $user = $request->user();
        $query = Shift::with('user')->latest('opened_at');

        if (! $user->hasPermission('shift.delete', 'dashboard.read')) {
            $query->where(function ($q) use ($user) {
                $q->where('user_id', $user->id)->orWhere('status', 'open');
            });
        }

        if ($startDate = $request->query('start_date')) {
            $start = \Carbon\Carbon::parse($startDate, config('app.timezone'))->startOfDay();
            $query->where('opened_at', '>=', $start);
        }

        if ($endDate = $request->query('end_date')) {
            $end = \Carbon\Carbon::parse($endDate, config('app.timezone'))->endOfDay();
            $query->where('opened_at', '<=', $end);
        }

        $perPage = max(10, min(200, (int) $request->query('per_page', 30)));
        $paginator = $query->paginate($perPage);
        $shifts = collect($paginator->items())->map(function (Shift $s) use ($pos) {
            return $this->formatShift($s, $pos);
        })->values();

        return response()->json([
            'shifts' => $shifts,
            'pagination' => [
                'current_page' => $paginator->currentPage(),
                'last_page' => $paginator->lastPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'from' => $paginator->firstItem() ?? 0,
                'to' => $paginator->lastItem() ?? 0,
            ],
        ]);
    }

    public function current(PosTransactionService $pos): JsonResponse
    {
        $activeShift = Shift::with('user')->where('status', 'open')->latest('opened_at')->first();
        $drawerAccount = CashBankAccount::where('account_type', 'cash_drawer')->where('is_active', true)->first();
        $defaultFloat = (float) Setting::getValue('default_drawer_float', '300000');

        return response()->json([
            'active_shift' => $activeShift ? $this->formatShift($activeShift, $pos) : null,
            'drawer_balance' => $drawerAccount ? (float) $drawerAccount->current_balance : 0.0,
            'default_drawer_float' => $defaultFloat,
            'drawer_account' => $drawerAccount,
        ]);
    }

    public function open(Request $request, PosTransactionService $pos): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['nullable', 'string', 'max:64'],
            'shift_code' => ['nullable', 'string', 'max:10'],
            'opening_cash' => ['required', 'numeric', 'min:0'],
            'opened_at' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $shift = $pos->openShift($request->user(), $validated);
        $drawerAccount = CashBankAccount::where('account_type', 'cash_drawer')->where('is_active', true)->first();

        return response()->json([
            'message' => "Shift {$shift->shift_code} berhasil dibuka.",
            'shift' => $this->formatShift($shift, $pos),
            'drawer_balance' => $drawerAccount ? (float) $drawerAccount->current_balance : (float) $shift->opening_cash,
        ], 201);
    }

    public function close(Request $request, Shift $shift, PosTransactionService $pos): JsonResponse
    {
        $validated = $request->validate([
            'actual_cash' => ['required', 'numeric', 'min:0'],
            'closed_at' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $closed = $pos->closeShift($shift, $request->user(), $validated);
        $defaultFloat = (float) Setting::getValue('default_drawer_float', '300000');
        $excessCash = max(0.0, round((float) $closed->actual_cash - $defaultFloat, 2));
        $retainedFloat = round(min((float) $closed->actual_cash, $defaultFloat), 2);

        $drawerAccount = CashBankAccount::where('account_type', 'cash_drawer')->where('is_active', true)->first();
        $destinations = CashBankAccount::whereIn('account_type', ['central_cash', 'bank_account'])
            ->where('is_active', true)
            ->orderBy('id')
            ->get();

        return response()->json([
            'message' => $excessCash >= 0.01
                ? "Shift {$closed->shift_code} ditutup. Kelebihan kas Rp " . number_format($excessCash, 0, ',', '.') . " otomatis dicatat sebagai setoran ke Owner."
                : "Shift {$closed->shift_code} berhasil ditutup.",
            'shift' => $this->formatShift($closed, $pos),
            'default_drawer_float' => $defaultFloat,
            'retained_drawer_float' => $retainedFloat,
            'excess_cash' => $excessCash,
            'owner_handover_cash' => $excessCash,
            'auto_transferred_to_owner' => $excessCash >= 0.01 && $destinations->isNotEmpty(),
            'drawer_balance' => $drawerAccount ? (float) $drawerAccount->current_balance : $retainedFloat,
            'drawer_account_id' => $drawerAccount?->id,
            'transfer_destinations' => $destinations,
        ]);
    }

    public function sync(Request $request, PosTransactionService $pos): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['required', 'string', 'max:64'],
            'shift_code' => ['nullable', 'string', 'max:10'],
            'opening_cash' => ['required', 'numeric', 'min:0', 'max:9999999999'],
            'opened_at' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
            'actual_cash' => ['nullable', 'numeric', 'min:0', 'max:9999999999'],
            'closed_at' => ['nullable', 'date'],
            'status' => ['nullable', 'in:open,closed'],
        ]);

        $user = $request->user();
        $existingShift = Shift::where('client_uuid', $validated['client_uuid'])->first();

        if (! $existingShift && ! $user->hasPermission('shift.create')) {
            return response()->json(['message' => '403 Forbidden: Anda tidak memiliki izin membuka shift.'], 403);
        }

        $wantsClose = ($validated['status'] ?? 'open') === 'closed' && isset($validated['actual_cash']);
        if ($wantsClose && ! $user->hasPermission('shift.update')) {
            return response()->json(['message' => '403 Forbidden: Anda tidak memiliki izin menutup shift.'], 403);
        }

        $shift = $existingShift ?? $pos->openShift($user, $validated);
        if ($wantsClose) {
            $shift = $pos->closeShift($shift, $user, $validated);
        }

        return response()->json([
            'shift' => $this->formatShift($shift, $pos),
        ]);
    }

    public function update(Request $request, Shift $shift, PosTransactionService $pos, \App\Services\AuditLogService $auditLog): JsonResponse
    {
        $user = $request->user();
        if (! $user->hasRole(\App\Models\User::ROLE_SUPERADMIN, \App\Models\User::ROLE_OWNER, \App\Models\User::ROLE_SPV) && $shift->user_id !== $user->id) {
            return response()->json(['message' => '403 Forbidden: Anda hanya dapat mengubah catatan shift milik Anda sendiri.'], 403);
        }

        $validated = $request->validate([
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $oldNotes = $shift->notes;
        $shift->update([
            'notes' => $validated['notes'] ?? null,
        ]);

        $auditLog->record($user, 'update_shift_notes', 'shift', $shift->id, ['notes' => $oldNotes], ['notes' => $shift->notes]);

        return response()->json([
            'message' => "Catatan Shift {$shift->shift_code} diperbarui.",
            'shift' => $this->formatShift($shift->fresh('user'), $pos),
        ]);
    }

    public function destroy(Request $request, Shift $shift): JsonResponse
    {
        if ($shift->status === 'open') {
            return response()->json(['message' => 'Shift yang masih aktif tidak dapat dihapus. Tutup shift terlebih dahulu.'], 422);
        }

        if ($shift->sales()->exists() || $shift->purchases()->exists()) {
            return response()->json(['message' => 'Shift sudah memiliki riwayat penjualan/pembelian dan tidak dapat dihapus.'], 422);
        }

        $code = $shift->shift_code;
        \App\Models\LedgerEntry::where('source_type', 'shift_discrepancy')
            ->where('source_id', $shift->id)
            ->delete();
        $shift->delete();

        return response()->json(['message' => "Sesi Shift {$code} berhasil dihapus."]);
    }

    public function adjustCash(Request $request, Shift $shift, PosTransactionService $pos): JsonResponse
    {
        $user = $request->user();
        if (! $user->hasRole(\App\Models\User::ROLE_SUPERADMIN, \App\Models\User::ROLE_OWNER, \App\Models\User::ROLE_SPV) && $shift->user_id !== $user->id) {
            return response()->json(['message' => '403 Forbidden: Anda hanya dapat menyesuaikan kas pada shift milik Anda sendiri.'], 403);
        }

        $validated = $request->validate([
            'type' => ['required', 'in:top_up,drop'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999'],
            'note' => ['required', 'string', 'min:2', 'max:300'],
        ]);

        $result = $pos->adjustShiftCash($shift, $user, $validated);
        $label = $validated['type'] === 'top_up' ? 'Tambah modal laci' : 'Setor kas ke Owner';

        return response()->json([
            'message' => "{$label} sebesar Rp " . number_format((float) $validated['amount'], 0, ',', '.') . " berhasil dicatat.",
            'shift' => $this->formatShift($result['shift'], $pos),
            'drawer_balance' => $result['drawer_balance'],
            'transaction' => $result['transaction'],
        ]);
    }

    private function formatShift(Shift $shift, PosTransactionService $pos): array
    {
        $completedSales = Sale::where('shift_id', $shift->id)
            ->where('status', 'completed')
            ->with('paymentMethod')
            ->get();

        $cashSales = (float) $completedSales
            ->filter(fn (Sale $s) => $s->paymentMethod?->cash_flow_type === 'cash_drawer')
            ->sum('grand_total');

        $nonCashSales = (float) $completedSales
            ->filter(fn (Sale $s) => $s->paymentMethod?->cash_flow_type === 'non_cash')
            ->sum('grand_total');

        $paymentBreakdown = $completedSales
            ->groupBy('payment_method_id')
            ->map(function ($group) {
                $pm = $group->first()->paymentMethod;
                return [
                    'payment_method_id' => $pm?->id,
                    'name' => $pm?->name ?? 'Lainnya',
                    'cash_flow_type' => $pm?->cash_flow_type ?? 'non_cash',
                    'trx_count' => $group->count(),
                    'total' => round((float) $group->sum('grand_total'), 2),
                ];
            })
            ->sortBy([
                fn ($a, $b) => ($a['cash_flow_type'] === 'cash_drawer' ? 0 : 1) <=> ($b['cash_flow_type'] === 'cash_drawer' ? 0 : 1),
                fn ($a, $b) => strcmp($a['name'], $b['name']),
            ])
            ->values()
            ->all();

        $cashPurchases = (float) Purchase::where('shift_id', $shift->id)
            ->where('status', 'active')
            ->where('funding_source', 'cash_drawer')
            ->sum('total_amount');

        $adjustments = \App\Models\CashBankTransaction::with('user')
            ->where('shift_id', $shift->id)
            ->where('status', 'posted')
            ->orderByDesc('trx_date')
            ->get();

        $topUpTotal = (float) $adjustments->where('type', 'cash_in')->sum('amount');
        $dropTotal = (float) $adjustments->where('type', 'cash_out')->sum('amount');

        $expectedCash = $shift->status === 'open'
            ? $pos->computeExpectedCash($shift)
            : (float) $shift->expected_cash;

        return [
            'id' => $shift->id,
            'client_uuid' => $shift->client_uuid,
            'shift_code' => $shift->shift_code,
            'user_id' => $shift->user_id,
            'user_name' => $shift->user?->name,
            'opened_at' => $shift->opened_at?->toIso8601String(),
            'closed_at' => $shift->closed_at?->toIso8601String(),
            'opening_cash' => (float) $shift->opening_cash,
            'cash_sales_total' => round($cashSales, 2),
            'non_cash_sales_total' => round($nonCashSales, 2),
            'payment_method_breakdown' => $paymentBreakdown,
            'cash_drawer_purchases_total' => round($cashPurchases, 2),
            'cash_top_up_total' => round($topUpTotal, 2),
            'cash_drop_total' => round($dropTotal, 2),
            'cash_adjustments' => $adjustments->map(fn ($t) => [
                'id' => $t->id,
                'trx_no' => $t->trx_no,
                'type' => $t->type === 'cash_in' ? 'top_up' : 'drop',
                'amount' => (float) $t->amount,
                'description' => $t->description,
                'user_name' => $t->user?->name,
                'trx_date' => $t->trx_date?->toIso8601String(),
            ])->values(),
            'expected_cash' => round($expectedCash, 2),
            'actual_cash' => $shift->actual_cash !== null ? (float) $shift->actual_cash : null,
            'discrepancy' => (float) $shift->discrepancy,
            'notes' => $shift->notes,
            'status' => $shift->status,
        ];
    }
}
