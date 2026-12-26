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
    public const ALLOWED_NON_CASHIER_COA_CODES = ['5202', '5201', '3102', '3101', '4201'];

    public function __construct(
        private readonly AccountingLedgerService $ledger,
        private readonly AuditLogService $auditLog
    ) {}

    public function isSystemShiftTransaction(CashBankTransaction $trx): bool
    {
        if ($trx->shift_id !== null) {
            return true;
        }

        $desc = (string) $trx->description;

        return str_starts_with($desc, 'Tambah modal laci buka Shift ')
            || str_starts_with($desc, 'Tarik / setor modal laci buka Shift ')
            || str_starts_with($desc, 'Setor tunai hasil penjualan Shift ');
    }

    /**
     * Lock multiple accounts in deterministic ID order to prevent AB-BA deadlocks.
     *
     * @param  int[]  $ids
     * @return \Illuminate\Support\Collection<int, CashBankAccount>
     */
    private function lockAccountsOrdered(array $ids): \Illuminate\Support\Collection
    {
        $uniqueSorted = array_values(array_unique(array_filter(array_map('intval', $ids))));
        sort($uniqueSorted);

        $locked = CashBankAccount::whereIn('id', $uniqueSorted)
            ->with('coa')
            ->orderBy('id')
            ->lockForUpdate()
            ->get()
            ->keyBy('id');

        foreach ($uniqueSorted as $id) {
            if (! $locked->has($id)) {
                throw ValidationException::withMessages(['account_id' => ['Akun kas/bank tidak ditemukan.']]);
            }
        }

        return $locked;
    }

    public function transfer(User $user, array $data): CashBankTransaction
    {
        return DB::transaction(function () use ($user, $data) {
            $fromId = (int) $data['from_account_id'];
            $toId = (int) $data['to_account_id'];

            if ($fromId === $toId) {
                throw ValidationException::withMessages(['to_account_id' => ['Akun asal dan tujuan tidak boleh sama.']]);
            }

            $accounts = $this->lockAccountsOrdered([$fromId, $toId]);
            $from = $accounts->get($fromId);
            $to = $accounts->get($toId);

            if (! $from->is_active || ! $to->is_active) {
                throw ValidationException::withMessages(['from_account_id' => ['Akun asal dan tujuan mutasi harus berstatus aktif.']]);
            }

            $amount = round((float) $data['amount'], 2);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => ['Nominal mutasi kas harus lebih dari 0.']]);
            }

            if ((float) $from->current_balance < $amount) {
                throw ValidationException::withMessages([
                    'amount' => ["Saldo akun {$from->name} tidak mencukupi (tersedia Rp " . number_format((float) $from->current_balance, 0, ',', '.') . ').'],
                ]);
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

            $this->auditLog->record($user, 'cash_transfer', 'cash_bank_transaction', $trx->id, null, [
                'trx_no' => $trx->trx_no,
                'from_account_id' => $from->id,
                'to_account_id' => $to->id,
                'amount' => $amount,
                'description' => $trx->description,
            ]);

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
            if (! $account->is_active) {
                throw ValidationException::withMessages(['account_id' => ['Akun kas/bank yang dipilih sedang tidak aktif.']]);
            }

            $contraCoa = ChartOfAccount::findOrFail($data['coa_id']);
            if (! in_array($contraCoa->code, self::ALLOWED_NON_CASHIER_COA_CODES, true)) {
                throw ValidationException::withMessages([
                    'coa_id' => ['Kategori akun (COA) tidak diizinkan untuk transaksi kas non-kasir.'],
                ]);
            }

            $amount = round((float) $data['amount'], 2);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => ['Nominal transaksi harus lebih dari 0.']]);
            }

            if ($type === 'cash_out' && (float) $account->current_balance < $amount) {
                throw ValidationException::withMessages([
                    'amount' => ["Saldo akun {$account->name} tidak mencukupi (tersedia Rp " . number_format((float) $account->current_balance, 0, ',', '.') . ').'],
                ]);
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

            $this->auditLog->record($user, 'non_cashier_transaction', 'cash_bank_transaction', $trx->id, null, [
                'trx_no' => $trx->trx_no,
                'type' => $type,
                'account_id' => $account->id,
                'coa_code' => $contraCoa->code,
                'amount' => $amount,
                'shift_id' => $trx->shift_id,
                'description' => $trx->description,
            ]);

            return $trx->load(['fromAccount', 'toAccount', 'user', 'coa']);
        });
    }

    public function updateTransaction(CashBankTransaction $transaction, array $data, ?User $actor = null): CashBankTransaction
    {
        return DB::transaction(function () use ($transaction, $data, $actor) {
            $trx = CashBankTransaction::lockForUpdate()->with('coa')->findOrFail($transaction->id);

            if ($trx->status !== 'posted') {
                throw ValidationException::withMessages(['transaction' => ['Transaksi yang sudah dibatalkan (void) tidak dapat diubah.']]);
            }

            if ($this->isSystemShiftTransaction($trx)) {
                throw ValidationException::withMessages(['transaction' => ['Transaksi otomatis dari modul Shift tidak dapat diubah melalui Kas & Bank.']]);
            }

            $oldAmount = round((float) $trx->amount, 2);
            $oldSnapshot = [
                'trx_no' => $trx->trx_no,
                'type' => $trx->type,
                'from_account_id' => $trx->from_account_id,
                'to_account_id' => $trx->to_account_id,
                'coa_id' => $trx->coa_id,
                'amount' => $oldAmount,
                'description' => $trx->description,
            ];

            if ($trx->type === 'transfer') {
                $newFromId = (int) $data['from_account_id'];
                $newToId = (int) $data['to_account_id'];
                if ($newFromId === $newToId) {
                    throw ValidationException::withMessages(['to_account_id' => ['Akun asal dan tujuan tidak boleh sama.']]);
                }

                $amount = round((float) $data['amount'], 2);
                if ($amount <= 0) {
                    throw ValidationException::withMessages(['amount' => ['Nominal mutasi kas harus lebih dari 0.']]);
                }

                $accounts = $this->lockAccountsOrdered([
                    (int) $trx->from_account_id,
                    (int) $trx->to_account_id,
                    $newFromId,
                    $newToId,
                ]);

                $oldFrom = $accounts->get((int) $trx->from_account_id);
                $oldTo = $accounts->get((int) $trx->to_account_id);
                $from = $accounts->get($newFromId);
                $to = $accounts->get($newToId);

                if (! $from->is_active || ! $to->is_active) {
                    throw ValidationException::withMessages(['from_account_id' => ['Akun asal dan tujuan mutasi harus berstatus aktif.']]);
                }

                // Reverse old balances first
                $oldFrom->current_balance = round((float) $oldFrom->current_balance + $oldAmount, 2);
                $oldTo->current_balance = round((float) $oldTo->current_balance - $oldAmount, 2);

                if ((float) $from->current_balance < $amount) {
                    throw ValidationException::withMessages([
                        'amount' => ["Saldo akun {$from->name} tidak mencukupi untuk revisi mutasi ini."],
                    ]);
                }

                // Apply new balances
                $from->current_balance = round((float) $from->current_balance - $amount, 2);
                $to->current_balance = round((float) $to->current_balance + $amount, 2);

                foreach ($accounts as $acc) {
                    $acc->save();
                }

                $this->ledger->recordCashTransferReversal($trx, $oldFrom, $oldTo, $oldAmount, "Revisi mutasi {$trx->trx_no}");

                $trx->update([
                    'from_account_id' => $from->id,
                    'to_account_id' => $to->id,
                    'coa_id' => $to->coa_id,
                    'amount' => $amount,
                    'trx_date' => isset($data['trx_date']) ? Carbon::parse($data['trx_date'])->setTimezone(config('app.timezone')) : $trx->trx_date,
                    'description' => $data['description'] ?? "Mutasi / Setor Kas {$from->name} -> {$to->name}",
                ]);

                $this->ledger->recordCashTransfer($trx, $from, $to);
            } else {
                $oldType = $trx->type;
                $oldAccId = (int) ($oldType === 'cash_in' ? $trx->to_account_id : $trx->from_account_id);
                $oldContraCoa = $trx->coa ?? ChartOfAccount::findOrFail($trx->coa_id);

                $type = $data['type'] ?? $oldType;
                if (! in_array($type, ['cash_in', 'cash_out'], true)) {
                    throw ValidationException::withMessages(['type' => ['Jenis transaksi harus Pemasukan (cash_in) atau Pengeluaran (cash_out).']]);
                }

                $newAccId = (int) $data['account_id'];
                $contraCoa = ChartOfAccount::findOrFail($data['coa_id']);
                if (! in_array($contraCoa->code, self::ALLOWED_NON_CASHIER_COA_CODES, true)) {
                    throw ValidationException::withMessages([
                        'coa_id' => ['Kategori akun (COA) tidak diizinkan untuk transaksi kas non-kasir.'],
                    ]);
                }

                $amount = round((float) $data['amount'], 2);
                if ($amount <= 0) {
                    throw ValidationException::withMessages(['amount' => ['Nominal transaksi harus lebih dari 0.']]);
                }

                $accounts = $this->lockAccountsOrdered([$oldAccId, $newAccId]);
                $oldAcc = $accounts->get($oldAccId);
                $account = $accounts->get($newAccId);

                if (! $account->is_active) {
                    throw ValidationException::withMessages(['account_id' => ['Akun kas/bank yang dipilih sedang tidak aktif.']]);
                }

                // Reverse old balance
                $oldAcc->current_balance = $oldType === 'cash_in'
                    ? round((float) $oldAcc->current_balance - $oldAmount, 2)
                    : round((float) $oldAcc->current_balance + $oldAmount, 2);

                if ($type === 'cash_out' && (float) $account->current_balance < $amount) {
                    throw ValidationException::withMessages([
                        'amount' => ["Saldo akun {$account->name} tidak mencukupi untuk revisi pengeluaran ini."],
                    ]);
                }

                // Apply new balance
                $account->current_balance = $type === 'cash_in'
                    ? round((float) $account->current_balance + $amount, 2)
                    : round((float) $account->current_balance - $amount, 2);

                foreach ($accounts as $acc) {
                    $acc->save();
                }

                $this->ledger->recordNonCashierReversal($trx, $oldType, $oldAcc, $oldContraCoa, $oldAmount, "Revisi transaksi {$trx->trx_no}");

                $trx->update([
                    'type' => $type,
                    'from_account_id' => $type === 'cash_out' ? $account->id : null,
                    'to_account_id' => $type === 'cash_in' ? $account->id : null,
                    'coa_id' => $contraCoa->id,
                    'amount' => $amount,
                    'trx_date' => isset($data['trx_date']) ? Carbon::parse($data['trx_date'])->setTimezone(config('app.timezone')) : $trx->trx_date,
                    'description' => $data['description'] ?? $contraCoa->name,
                ]);

                $this->ledger->recordNonCashierTransaction($trx, $account, $contraCoa);
            }

            $this->auditLog->record($actor, 'update_cash_bank_transaction', 'cash_bank_transaction', $trx->id, $oldSnapshot, [
                'trx_no' => $trx->trx_no,
                'type' => $trx->type,
                'from_account_id' => $trx->from_account_id,
                'to_account_id' => $trx->to_account_id,
                'coa_id' => $trx->coa_id,
                'amount' => (float) $trx->amount,
                'description' => $trx->description,
            ]);

            return $trx->fresh(['fromAccount', 'toAccount', 'user', 'coa']);
        });
    }

    public function deleteTransaction(CashBankTransaction $transaction, ?User $actor = null): void
    {
        DB::transaction(function () use ($transaction, $actor) {
            $trx = CashBankTransaction::lockForUpdate()->with('coa')->findOrFail($transaction->id);

            if ($trx->status !== 'posted') {
                throw ValidationException::withMessages(['transaction' => ['Transaksi sudah berstatus dibatalkan (void).']]);
            }

            if ($this->isSystemShiftTransaction($trx)) {
                throw ValidationException::withMessages(['transaction' => ['Transaksi otomatis dari modul Shift tidak dapat dihapus melalui Kas & Bank.']]);
            }

            $amount = round((float) $trx->amount, 2);
            $oldSnapshot = [
                'trx_no' => $trx->trx_no,
                'type' => $trx->type,
                'from_account_id' => $trx->from_account_id,
                'to_account_id' => $trx->to_account_id,
                'coa_id' => $trx->coa_id,
                'amount' => $amount,
                'description' => $trx->description,
            ];

            if ($trx->type === 'transfer') {
                $accounts = $this->lockAccountsOrdered([(int) $trx->from_account_id, (int) $trx->to_account_id]);
                $from = $accounts->get((int) $trx->from_account_id);
                $to = $accounts->get((int) $trx->to_account_id);

                if ((float) $to->current_balance < $amount) {
                    throw ValidationException::withMessages([
                        'transaction' => ["Saldo akun tujuan {$to->name} tidak mencukupi untuk membatalkan mutasi ini."],
                    ]);
                }

                $from->current_balance = round((float) $from->current_balance + $amount, 2);
                $from->save();
                $to->current_balance = round((float) $to->current_balance - $amount, 2);
                $to->save();

                $this->ledger->recordCashTransferReversal($trx, $from, $to, $amount, "Pembatalan mutasi {$trx->trx_no}");
            } else {
                $accId = (int) ($trx->type === 'cash_in' ? $trx->to_account_id : $trx->from_account_id);
                $account = CashBankAccount::lockForUpdate()->with('coa')->findOrFail($accId);
                $contraCoa = $trx->coa ?? ChartOfAccount::findOrFail($trx->coa_id);

                if ($trx->type === 'cash_in' && (float) $account->current_balance < $amount) {
                    throw ValidationException::withMessages([
                        'transaction' => ["Saldo akun {$account->name} tidak mencukupi untuk membatalkan pemasukan ini."],
                    ]);
                }

                $account->current_balance = $trx->type === 'cash_in'
                    ? round((float) $account->current_balance - $amount, 2)
                    : round((float) $account->current_balance + $amount, 2);
                $account->save();

                $this->ledger->recordNonCashierReversal($trx, $trx->type, $account, $contraCoa, $amount, "Pembatalan transaksi {$trx->trx_no}");
            }

            $trx->update(['status' => 'void']);

            $this->auditLog->record($actor, 'void_cash_bank_transaction', 'cash_bank_transaction', $trx->id, $oldSnapshot, [
                'status' => 'void',
            ]);
        });
    }
}
