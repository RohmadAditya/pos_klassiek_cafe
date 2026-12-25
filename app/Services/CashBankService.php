<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\ChartOfAccount;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class CashBankService
{
    public function __construct(
        private readonly AccountingLedgerService $ledger
    ) {}

    public function transfer(User $user, array $data): CashBankTransaction
    {
        return DB::transaction(function () use ($user, $data) {
            $from = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($data['from_account_id']);
            $to = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($data['to_account_id']);

            if ($from->id === $to->id) {
                throw ValidationException::withMessages(['to_account_id' => ['Akun asal dan tujuan tidak boleh sama.']]);
            }

            $amount = round((float) $data['amount'], 2);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => ['Nominal mutasi kas harus lebih dari 0.']]);
            }

            $trxDate = isset($data['trx_date']) ? Carbon::parse($data['trx_date'])->setTimezone(config('app.timezone')) : now();
            $trxNo = 'TRF-' . $trxDate->format('ymd') . '-' . strtoupper(Str::random(4));

            $from->current_balance = round((float) $from->current_balance - $amount, 2);
            $from->save();

            $to->current_balance = round((float) $to->current_balance + $amount, 2);
            $to->save();

            $trx = CashBankTransaction::create([
                'trx_no' => $trxNo,
                'trx_date' => $trxDate,
                'type' => 'transfer',
                'from_account_id' => $from->id,
                'to_account_id' => $to->id,
                'coa_id' => $to->coa_id,
                'user_id' => $user->id,
                'amount' => $amount,
                'description' => $data['description'] ?? "Mutasi / Setor Kas {$from->name} -> {$to->name}",
                'status' => 'posted',
            ]);

            $this->ledger->recordCashTransfer($trx, $from, $to);

            return $trx->load(['fromAccount', 'toAccount', 'user', 'coa']);
        });
    }

    public function recordNonCashierTransaction(User $user, array $data): CashBankTransaction
    {
        return DB::transaction(function () use ($user, $data) {
            $type = $data['type']; // cash_in | cash_out
            if (! in_array($type, ['cash_in', 'cash_out'], true)) {
                throw ValidationException::withMessages(['type' => ['Jenis transaksi harus Pemasukan (cash_in) atau Pengeluaran (cash_out).']]);
            }

            $account = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($data['account_id']);
            $contraCoa = ChartOfAccount::findOrFail($data['coa_id']);
            $amount = round((float) $data['amount'], 2);

            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => ['Nominal transaksi harus lebih dari 0.']]);
            }

            $trxDate = isset($data['trx_date']) ? Carbon::parse($data['trx_date'])->setTimezone(config('app.timezone')) : now();
            $prefix = $type === 'cash_in' ? 'CIN' : 'COUT';
            $trxNo = $prefix . '-' . $trxDate->format('ymd') . '-' . strtoupper(Str::random(4));

            if ($type === 'cash_in') {
                $account->current_balance = round((float) $account->current_balance + $amount, 2);
            } else {
                $account->current_balance = round((float) $account->current_balance - $amount, 2);
            }
            $account->save();

            $trx = CashBankTransaction::create([
                'trx_no' => $trxNo,
                'trx_date' => $trxDate,
                'type' => $type,
                'from_account_id' => $type === 'cash_out' ? $account->id : null,
                'to_account_id' => $type === 'cash_in' ? $account->id : null,
                'coa_id' => $contraCoa->id,
                'user_id' => $user->id,
                'shift_id' => $data['shift_id'] ?? null,
                'amount' => $amount,
                'description' => $data['description'] ?? $contraCoa->name,
                'status' => 'posted',
            ]);

            $this->ledger->recordNonCashierTransaction($trx, $account, $contraCoa);

            return $trx->load(['fromAccount', 'toAccount', 'user', 'coa']);
        });
    }

    public function updateTransaction(CashBankTransaction $transaction, array $data): CashBankTransaction
    {
        return DB::transaction(function () use ($transaction, $data) {
            $trx = CashBankTransaction::lockForUpdate()->findOrFail($transaction->id);
            $oldAmount = round((float) $trx->amount, 2);

            if ($trx->type === 'transfer') {
                $oldFrom = CashBankAccount::lockForUpdate()->findOrFail($trx->from_account_id);
                $oldTo = CashBankAccount::lockForUpdate()->findOrFail($trx->to_account_id);
                $oldFrom->current_balance = round((float) $oldFrom->current_balance + $oldAmount, 2);
                $oldFrom->save();
                $oldTo->current_balance = round((float) $oldTo->current_balance - $oldAmount, 2);
                $oldTo->save();

                $from = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($data['from_account_id']);
                $to = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($data['to_account_id']);
                if ($from->id === $to->id) {
                    throw ValidationException::withMessages(['to_account_id' => ['Akun asal dan tujuan tidak boleh sama.']]);
                }

                $amount = round((float) $data['amount'], 2);
                if ($amount <= 0) {
                    throw ValidationException::withMessages(['amount' => ['Nominal mutasi kas harus lebih dari 0.']]);
                }

                $from->current_balance = round((float) $from->current_balance - $amount, 2);
                $from->save();
                $to->current_balance = round((float) $to->current_balance + $amount, 2);
                $to->save();

                $trx->update([
                    'from_account_id' => $from->id,
                    'to_account_id' => $to->id,
                    'coa_id' => $to->coa_id,
                    'amount' => $amount,
                    'trx_date' => isset($data['trx_date']) ? Carbon::parse($data['trx_date'])->setTimezone(config('app.timezone')) : $trx->trx_date,
                    'description' => $data['description'] ?? "Mutasi / Setor Kas {$from->name} -> {$to->name}",
                ]);

                \App\Models\LedgerEntry::where('source_type', 'cash_transfer')
                    ->where('source_id', $trx->id)
                    ->delete();
                $this->ledger->recordCashTransfer($trx, $from, $to);
            } else {
                $oldAccId = $trx->type === 'cash_in' ? $trx->to_account_id : $trx->from_account_id;
                $oldAcc = CashBankAccount::lockForUpdate()->findOrFail($oldAccId);
                $oldAcc->current_balance = $trx->type === 'cash_in'
                    ? round((float) $oldAcc->current_balance - $oldAmount, 2)
                    : round((float) $oldAcc->current_balance + $oldAmount, 2);
                $oldAcc->save();

                $type = $data['type'] ?? $trx->type;
                if (! in_array($type, ['cash_in', 'cash_out'], true)) {
                    throw ValidationException::withMessages(['type' => ['Jenis transaksi harus Pemasukan (cash_in) atau Pengeluaran (cash_out).']]);
                }

                $account = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($data['account_id']);
                $contraCoa = ChartOfAccount::findOrFail($data['coa_id']);
                $amount = round((float) $data['amount'], 2);
                if ($amount <= 0) {
                    throw ValidationException::withMessages(['amount' => ['Nominal transaksi harus lebih dari 0.']]);
                }

                $account->current_balance = $type === 'cash_in'
                    ? round((float) $account->current_balance + $amount, 2)
                    : round((float) $account->current_balance - $amount, 2);
                $account->save();

                $trx->update([
                    'type' => $type,
                    'from_account_id' => $type === 'cash_out' ? $account->id : null,
                    'to_account_id' => $type === 'cash_in' ? $account->id : null,
                    'coa_id' => $contraCoa->id,
                    'amount' => $amount,
                    'trx_date' => isset($data['trx_date']) ? Carbon::parse($data['trx_date'])->setTimezone(config('app.timezone')) : $trx->trx_date,
                    'description' => $data['description'] ?? $contraCoa->name,
                ]);

                \App\Models\LedgerEntry::where('source_type', 'non_cashier_trx')
                    ->where('source_id', $trx->id)
                    ->delete();
                $this->ledger->recordNonCashierTransaction($trx, $account, $contraCoa);
            }

            return $trx->fresh(['fromAccount', 'toAccount', 'user', 'coa']);
        });
    }

    public function deleteTransaction(CashBankTransaction $transaction): void
    {
        DB::transaction(function () use ($transaction) {
            $trx = CashBankTransaction::lockForUpdate()->findOrFail($transaction->id);
            $amount = round((float) $trx->amount, 2);

            if ($trx->type === 'transfer') {
                $from = CashBankAccount::lockForUpdate()->findOrFail($trx->from_account_id);
                $to = CashBankAccount::lockForUpdate()->findOrFail($trx->to_account_id);
                $from->current_balance = round((float) $from->current_balance + $amount, 2);
                $from->save();
                $to->current_balance = round((float) $to->current_balance - $amount, 2);
                $to->save();

                \App\Models\LedgerEntry::where('source_type', 'cash_transfer')
                    ->where('source_id', $trx->id)
                    ->delete();
            } else {
                $accId = $trx->type === 'cash_in' ? $trx->to_account_id : $trx->from_account_id;
                $account = CashBankAccount::lockForUpdate()->findOrFail($accId);
                $account->current_balance = $trx->type === 'cash_in'
                    ? round((float) $account->current_balance - $amount, 2)
                    : round((float) $account->current_balance + $amount, 2);
                $account->save();

                \App\Models\LedgerEntry::where('source_type', 'non_cashier_trx')
                    ->where('source_id', $trx->id)
                    ->delete();
            }

            $trx->delete();
        });
    }
}
