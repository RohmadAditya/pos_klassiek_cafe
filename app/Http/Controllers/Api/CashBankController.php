<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\ChartOfAccount;
use App\Models\Purchase;
use App\Models\User;
use App\Services\CashBankService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class CashBankController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $accounts = CashBankAccount::with('coa')->orderBy('id')->get();
        $totalLiquidity = round((float) $accounts->where('is_active', true)->sum('current_balance'), 2);

        $transactions = CashBankTransaction::with(['fromAccount', 'toAccount', 'coa', 'user'])
            ->latest('trx_date')
            ->latest('id')
            ->limit(100)
            ->get();

        // Friendly COA choices for Non-Cashier transactions (no Debit/Credit jargon exposed)
        $nonCashierCategories = ChartOfAccount::query()
            ->whereIn('code', ['5202', '5201', '3102', '3101', '4201'])
            ->orderBy('code')
            ->get();

        return response()->json([
            'accounts' => $accounts,
            'total_liquidity' => $totalLiquidity,
            'transactions' => $transactions,
            'non_cashier_categories' => $nonCashierCategories,
        ]);
    }

    public function storeAccount(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'account_type' => ['required', 'in:central_cash,bank_account'],
            'account_number' => ['nullable', 'string', 'max:64'],
            'current_balance' => ['nullable', 'numeric', 'min:0'],
        ]);

        $coaCode = $validated['account_type'] === 'central_cash' ? '1102' : '1103';
        $coa = ChartOfAccount::where('code', $coaCode)->firstOrFail();

        $account = CashBankAccount::create([
            'coa_id' => $coa->id,
            'name' => $validated['name'],
            'account_type' => $validated['account_type'],
            'account_number' => $validated['account_number'] ?? null,
            'current_balance' => round((float) ($validated['current_balance'] ?? 0), 2),
            'is_active' => true,
        ])->load('coa');

        return response()->json([
            'message' => "Akun {$account->name} berhasil ditambahkan.",
            'account' => $account,
        ], 201);
    }

    public function updateAccount(Request $request, CashBankAccount $account): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'account_number' => ['nullable', 'string', 'max:64'],
            'is_active' => ['boolean'],
        ]);

        $account->update($validated);

        return response()->json([
            'message' => "Akun {$account->name} diperbarui.",
            'account' => $account->fresh('coa'),
        ]);
    }

    public function destroyAccount(CashBankAccount $account): JsonResponse
    {
        if ($account->account_type === 'cash_drawer') {
            return response()->json(['message' => 'Akun utama Laci Kasir (1101) tidak dapat dihapus.'], 422);
        }

        if ($account->paymentMethods()->exists()) {
            return response()->json(['message' => 'Akun masih tertaut pada Metode Bayar aktif.'], 422);
        }

        $hasTrx = CashBankTransaction::where('from_account_id', $account->id)
            ->orWhere('to_account_id', $account->id)
            ->exists();
        $hasPurchases = Purchase::where('cash_bank_account_id', $account->id)->exists();

        if ($hasTrx || $hasPurchases) {
            return response()->json(['message' => 'Akun sudah memiliki riwayat transaksi dan tidak dapat dihapus. Silakan nonaktifkan melalui Edit.'], 422);
        }

        $name = $account->name;
        $account->delete();

        return response()->json(['message' => "Akun {$name} berhasil dihapus."]);
    }

    public function transfer(Request $request, CashBankService $service): JsonResponse
    {
        $validated = $request->validate([
            'from_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
            'to_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'trx_date' => ['nullable', 'date'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        $trx = $service->transfer($request->user(), $validated);

        return response()->json([
            'message' => "Mutasi / Setor Kas {$trx->trx_no} berhasil dicatat.",
            'transaction' => $trx,
        ], 201);
    }

    public function nonCashierTransaction(Request $request, CashBankService $service): JsonResponse
    {
        $validated = $request->validate([
            'type' => ['required', 'in:cash_in,cash_out'],
            'account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
            'coa_id' => ['required', 'integer', 'exists:chart_of_accounts,id'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'trx_date' => ['nullable', 'date'],
            'description' => ['required', 'string', 'max:500'],
        ]);

        $trx = $service->recordNonCashierTransaction($request->user(), $validated);

        return response()->json([
            'message' => "Transaksi kas non-kasir {$trx->trx_no} berhasil disimpan.",
            'transaction' => $trx,
        ], 201);
    }

    public function updateTransaction(Request $request, CashBankTransaction $transaction, CashBankService $service): JsonResponse
    {
        if ($transaction->type !== 'transfer' && ! $request->user()->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER)) {
            return response()->json(['message' => '403 Forbidden: Hanya Owner atau Superadmin yang dapat mengubah transaksi non-kasir.'], 403);
        }

        if ($transaction->type === 'transfer') {
            $validated = $request->validate([
                'from_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
                'to_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
                'amount' => ['required', 'numeric', 'gt:0'],
                'trx_date' => ['nullable', 'date'],
                'description' => ['nullable', 'string', 'max:500'],
            ]);
        } else {
            $validated = $request->validate([
                'type' => ['required', 'in:cash_in,cash_out'],
                'account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
                'coa_id' => ['required', 'integer', 'exists:chart_of_accounts,id'],
                'amount' => ['required', 'numeric', 'gt:0'],
                'trx_date' => ['nullable', 'date'],
                'description' => ['required', 'string', 'max:500'],
            ]);
        }

        $updated = $service->updateTransaction($transaction, $validated);

        return response()->json([
            'message' => "Transaksi {$updated->trx_no} berhasil diperbarui.",
            'transaction' => $updated,
        ]);
    }

    public function destroyTransaction(Request $request, CashBankTransaction $transaction, CashBankService $service): JsonResponse
    {
        if ($transaction->type !== 'transfer' && ! $request->user()->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER)) {
            return response()->json(['message' => '403 Forbidden: Hanya Owner atau Superadmin yang dapat menghapus transaksi non-kasir.'], 403);
        }

        $trxNo = $transaction->trx_no;
        $service->deleteTransaction($transaction);

        return response()->json(['message' => "Transaksi {$trxNo} berhasil dihapus dan saldo akun telah disesuaikan."]);
    }
}
