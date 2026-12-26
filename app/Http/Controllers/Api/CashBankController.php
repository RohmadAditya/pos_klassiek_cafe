<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\ChartOfAccount;
use App\Models\Purchase;
use App\Models\User;
use App\Services\AccountingLedgerService;
use App\Services\AuditLogService;
use App\Services\CashBankService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class CashBankController extends Controller
{
    public function __construct(
        private readonly AuditLogService $auditLog,
        private readonly AccountingLedgerService $ledger
    ) {}

    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $isOwnerLevel = $user->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER);

        $accounts = CashBankAccount::with('coa')->orderBy('id')->get();
        $totalLiquidity = $isOwnerLevel
            ? round((float) $accounts->where('is_active', true)->sum('current_balance'), 2)
            : round((float) $accounts->where('account_type', 'cash_drawer')->where('is_active', true)->sum('current_balance'), 2);

        $trxQuery = CashBankTransaction::with(['fromAccount', 'toAccount', 'coa', 'user'])
            ->where('status', 'posted')
            ->latest('trx_date')
            ->latest('id')
            ->limit(100);

        if (! $isOwnerLevel) {
            $drawerIds = $accounts->where('account_type', 'cash_drawer')->pluck('id')->all();
            $trxQuery->where('type', 'transfer')
                ->where(function ($q) use ($drawerIds) {
                    $q->whereIn('from_account_id', $drawerIds)
                        ->orWhereIn('to_account_id', $drawerIds);
                });
        }

        $transactions = $trxQuery->get();

        // Friendly COA choices for Non-Cashier transactions (no Debit/Credit jargon exposed)
        $nonCashierCategories = ChartOfAccount::query()
            ->whereIn('code', CashBankService::ALLOWED_NON_CASHIER_COA_CODES)
            ->orderBy('code')
            ->get();

        $formattedAccounts = $isOwnerLevel
            ? $accounts
            : $accounts->map(function (CashBankAccount $acc) {
                $arr = $acc->toArray();
                if ($acc->account_type !== 'cash_drawer') {
                    unset($arr['current_balance'], $arr['account_number']);
                }
                return $arr;
            })->values();

        return response()->json([
            'accounts' => $formattedAccounts,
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
            'current_balance' => ['nullable', 'numeric', 'min:0', 'max:9999999999'],
        ]);

        $coaCode = $validated['account_type'] === 'central_cash' ? '1102' : '1103';
        $coa = ChartOfAccount::where('code', $coaCode)->firstOrFail();
        $openingBalance = round((float) ($validated['current_balance'] ?? 0), 2);

        $account = DB::transaction(function () use ($validated, $coa, $openingBalance, $request) {
            $acc = new CashBankAccount([
                'coa_id' => $coa->id,
                'name' => $validated['name'],
                'account_type' => $validated['account_type'],
                'account_number' => $validated['account_number'] ?? null,
                'is_active' => true,
            ]);
            $acc->current_balance = $openingBalance;
            $acc->save();
            $acc->load('coa');

            if ($openingBalance > 0) {
                $this->ledger->recordOpeningBalance($acc, $openingBalance);
            }

            $this->auditLog->record($request->user(), 'create_cash_bank_account', 'cash_bank_account', $acc->id, null, [
                'name' => $acc->name,
                'account_type' => $acc->account_type,
                'opening_balance' => $openingBalance,
            ]);

            return $acc;
        });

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

        $nextActive = array_key_exists('is_active', $validated) ? (bool) $validated['is_active'] : $account->is_active;

        if (! $nextActive && $account->account_type === 'cash_drawer') {
            return response()->json(['message' => 'Akun utama Laci Kasir (1101) tidak dapat dinonaktifkan.'], 422);
        }

        if (! $nextActive && abs((float) $account->current_balance) >= 0.01) {
            return response()->json(['message' => 'Akun masih memiliki saldo aktif. Nolkan saldo melalui mutasi kas terlebih dahulu sebelum menonaktifkan.'], 422);
        }

        $old = [
            'name' => $account->name,
            'account_number' => $account->account_number,
            'is_active' => $account->is_active,
        ];

        $account->name = $validated['name'];
        $account->account_number = $validated['account_number'] ?? null;
        $account->is_active = $nextActive;
        $account->save();

        $this->auditLog->record($request->user(), 'update_cash_bank_account', 'cash_bank_account', $account->id, $old, [
            'name' => $account->name,
            'account_number' => $account->account_number,
            'is_active' => $account->is_active,
        ]);

        return response()->json([
            'message' => "Akun {$account->name} diperbarui.",
            'account' => $account->fresh('coa'),
        ]);
    }

    public function destroyAccount(Request $request, CashBankAccount $account): JsonResponse
    {
        return DB::transaction(function () use ($request, $account) {
            $locked = CashBankAccount::lockForUpdate()->findOrFail($account->id);

            if ($locked->account_type === 'cash_drawer') {
                return response()->json(['message' => 'Akun utama Laci Kasir (1101) tidak dapat dihapus.'], 422);
            }

            if (abs((float) $locked->current_balance) >= 0.01) {
                return response()->json(['message' => 'Akun masih memiliki saldo dan tidak dapat dihapus. Pindahkan saldo terlebih dahulu.'], 422);
            }

            if ($locked->paymentMethods()->exists()) {
                return response()->json(['message' => 'Akun masih tertaut pada Metode Bayar aktif.'], 422);
            }

            $hasTrx = CashBankTransaction::where('from_account_id', $locked->id)
                ->orWhere('to_account_id', $locked->id)
                ->exists();
            $hasPurchases = Purchase::where('cash_bank_account_id', $locked->id)->exists();

            if ($hasTrx || $hasPurchases) {
                return response()->json(['message' => 'Akun sudah memiliki riwayat transaksi dan tidak dapat dihapus. Silakan nonaktifkan melalui Edit.'], 422);
            }

            $name = $locked->name;
            $accountId = $locked->id;
            $locked->delete();

            $this->auditLog->record($request->user(), 'delete_cash_bank_account', 'cash_bank_account', $accountId, [
                'name' => $name,
                'account_type' => $locked->account_type,
            ], null);

            return response()->json(['message' => "Akun {$name} berhasil dihapus."]);
        });
    }

    public function transfer(Request $request, CashBankService $service): JsonResponse
    {
        $validated = $request->validate([
            'from_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
            'to_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999'],
            'trx_date' => ['nullable', 'date'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        $user = $request->user();
        if (! $user->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER)) {
            $involvesDrawer = CashBankAccount::whereIn('id', [$validated['from_account_id'], $validated['to_account_id']])
                ->where('account_type', 'cash_drawer')
                ->exists();
            if (! $involvesDrawer) {
                return response()->json([
                    'message' => '403 Forbidden: SPV hanya diizinkan melakukan mutasi kas yang melibatkan Laci Kasir.',
                ], 403);
            }
        }

        $trx = $service->transfer($user, $validated);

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
            'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999'],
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
        $user = $request->user();
        $isOwnerLevel = $user->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER);

        if ($transaction->type !== 'transfer' && ! $isOwnerLevel) {
            return response()->json(['message' => '403 Forbidden: Hanya Owner atau Superadmin yang dapat mengubah transaksi non-kasir.'], 403);
        }

        if (! $isOwnerLevel && $transaction->user_id !== $user->id) {
            return response()->json(['message' => '403 Forbidden: SPV tidak dapat mengubah mutasi kas yang dibuat oleh akun lain.'], 403);
        }

        if ($transaction->type === 'transfer') {
            $validated = $request->validate([
                'from_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
                'to_account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
                'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999'],
                'trx_date' => ['nullable', 'date'],
                'description' => ['nullable', 'string', 'max:500'],
            ]);

            if (! $isOwnerLevel) {
                $involvesDrawer = CashBankAccount::whereIn('id', [$validated['from_account_id'], $validated['to_account_id']])
                    ->where('account_type', 'cash_drawer')
                    ->exists();
                if (! $involvesDrawer) {
                    return response()->json(['message' => '403 Forbidden: SPV hanya diizinkan melakukan mutasi kas yang melibatkan Laci Kasir.'], 403);
                }
            }
        } else {
            $validated = $request->validate([
                'type' => ['required', 'in:cash_in,cash_out'],
                'account_id' => ['required', 'integer', 'exists:cash_bank_accounts,id'],
                'coa_id' => ['required', 'integer', 'exists:chart_of_accounts,id'],
                'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999'],
                'trx_date' => ['nullable', 'date'],
                'description' => ['required', 'string', 'max:500'],
            ]);
        }

        $updated = $service->updateTransaction($transaction, $validated, $user);

        return response()->json([
            'message' => "Transaksi {$updated->trx_no} berhasil diperbarui.",
            'transaction' => $updated,
        ]);
    }

    public function destroyTransaction(Request $request, CashBankTransaction $transaction, CashBankService $service): JsonResponse
    {
        $user = $request->user();
        $isOwnerLevel = $user->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER);

        if ($transaction->type !== 'transfer' && ! $isOwnerLevel) {
            return response()->json(['message' => '403 Forbidden: Hanya Owner atau Superadmin yang dapat menghapus transaksi non-kasir.'], 403);
        }

        if (! $isOwnerLevel && $transaction->user_id !== $user->id) {
            return response()->json(['message' => '403 Forbidden: SPV tidak dapat membatalkan mutasi kas yang dibuat oleh akun lain.'], 403);
        }

        $trxNo = $transaction->trx_no;
        $service->deleteTransaction($transaction, $user);

        return response()->json(['message' => "Transaksi {$trxNo} berhasil dibatalkan dan saldo akun telah disesuaikan."]);
    }
}
