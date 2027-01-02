<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\CashBankTransaction;
use App\Models\ChartOfAccount;
use App\Models\LedgerEntry;
use App\Models\Purchase;
use App\Models\Sale;
use App\Models\Shift;
use App\Models\StockOpname;
use Carbon\Carbon;
use RuntimeException;

class AccountingLedgerService
{
    public function coa(string $code): ChartOfAccount
    {
        $coa = ChartOfAccount::where('code', $code)->first();
        if (! $coa) {
            throw new RuntimeException("Kode akun COA {$code} belum tersedia.");
        }
        return $coa;
    }

    /**
     * Post balanced double-entry journal lines.
     *
     * @param  array<int, array{coa: ChartOfAccount, debit?: float, credit?: float, description?: string}>  $lines
     */
    public function postEntries(
        string $referenceNo,
        string $sourceType,
        ?int $sourceId,
        Carbon|string $date,
        array $lines,
        ?string $defaultDescription = null
    ): void {
        $entryDate = ($date instanceof Carbon ? $date->copy() : Carbon::parse($date))->setTimezone(config('app.timezone'));
        $totalDebit = 0.0;
        $totalCredit = 0.0;

        $normalized = [];
        foreach ($lines as $line) {
            $debit = round((float) ($line['debit'] ?? 0), 2);
            $credit = round((float) ($line['credit'] ?? 0), 2);
            if ($debit <= 0 && $credit <= 0) {
                continue;
            }
            $totalDebit += $debit;
            $totalCredit += $credit;
            $normalized[] = [
                'coa_id' => $line['coa']->id,
                'entry_date' => $entryDate,
                'reference_no' => $referenceNo,
                'source_type' => $sourceType,
                'source_id' => $sourceId,
                'account_name' => $line['coa']->code . ' - ' . $line['coa']->name,
                'debit' => $debit,
                'credit' => $credit,
                'description' => $line['description'] ?? $defaultDescription,
            ];
        }

        if (empty($normalized)) {
            return;
        }

        if (abs($totalDebit - $totalCredit) > 0.05) {
            throw new RuntimeException(
                "Jurnal tidak seimbang untuk {$referenceNo}: Debit={$totalDebit}, Kredit={$totalCredit}."
            );
        }

        foreach ($normalized as $row) {
            LedgerEntry::create($row);
        }
    }

    public function recordSale(Sale $sale, CashBankAccount $targetAccount, float $totalHpp): void
    {
        $targetCoa = $targetAccount->coa ?? $this->coa('1101');
        $revenueCoa = $this->coa('4101');
        $promoVoidCoa = $this->coa('4102');
        $hppCoa = $this->coa('5101');
        $inventoryCoa = $this->coa('1201');

        $grossPlusTax = round((float) $sale->subtotal + (float) $sale->tax_amount, 2);
        $discount = round((float) $sale->discount_amount, 2);
        $grandTotal = round((float) $sale->grand_total, 2);

        $lines = [
            [
                'coa' => $targetCoa,
                'debit' => $grandTotal,
                'description' => "Penjualan POS {$sale->invoice_no} ({$targetAccount->name})",
            ],
            [
                'coa' => $promoVoidCoa,
                'debit' => $discount,
                'description' => "Potongan promo penjualan {$sale->invoice_no}",
            ],
            [
                'coa' => $revenueCoa,
                'credit' => $grossPlusTax,
                'description' => "Pendapatan penjualan kafe {$sale->invoice_no}",
            ],
        ];

        if ($totalHpp > 0) {
            $lines[] = [
                'coa' => $hppCoa,
                'debit' => round($totalHpp, 2),
                'description' => "HPP penjualan {$sale->invoice_no}",
            ];
            $lines[] = [
                'coa' => $inventoryCoa,
                'credit' => round($totalHpp, 2),
                'description' => "Pengurangan persediaan atas HPP {$sale->invoice_no}",
            ];
        }

        $this->postEntries(
            $sale->invoice_no,
            'sale',
            $sale->id,
            $sale->created_at ?? now(),
            $lines
        );
    }

    public function reverseSale(Sale $sale, CashBankAccount $targetAccount, float $totalHpp, bool $reverseHpp = true): void
    {
        $targetCoa = $targetAccount->coa ?? $this->coa('1101');
        $promoVoidCoa = $this->coa('4102');
        $hppCoa = $this->coa('5101');
        $inventoryCoa = $this->coa('1201');
        $grandTotal = round((float) $sale->grand_total, 2);

        $lines = [
            [
                'coa' => $promoVoidCoa,
                'debit' => $grandTotal,
                'description' => "Void penjualan {$sale->invoice_no}: {$sale->void_reason}",
            ],
            [
                'coa' => $targetCoa,
                'credit' => $grandTotal,
                'description' => "Pengembalian kas/bank void {$sale->invoice_no}",
            ],
        ];

        if ($reverseHpp && $totalHpp > 0) {
            $lines[] = [
                'coa' => $inventoryCoa,
                'debit' => round($totalHpp, 2),
                'description' => "Pembalikan HPP void {$sale->invoice_no}",
            ];
            $lines[] = [
                'coa' => $hppCoa,
                'credit' => round($totalHpp, 2),
                'description' => "Koreksi beban HPP void {$sale->invoice_no}",
            ];
        }

        $this->postEntries(
            $sale->invoice_no . '-VOID',
            'sale_void',
            $sale->id,
            $sale->voided_at ?? now(),
            $lines
        );
    }

    public function recordPurchase(Purchase $purchase, CashBankAccount $sourceAccount): void
    {
        $sourceCoa = $sourceAccount->coa ?? $this->coa('1101');
        $debitCoa = $purchase->expense_type === 'operational_petty_cash'
            ? $this->coa('5201')
            : $this->coa('1201');

        $label = $purchase->expense_type === 'operational_petty_cash'
            ? "Pengeluaran Operasional Non-Stok (Petty Cash) {$purchase->purchase_no}"
            : "Pembelian Bahan Baku Gudang {$purchase->purchase_no}";

        $this->postEntries(
            $purchase->purchase_no,
            'purchase',
            $purchase->id,
            $purchase->purchase_date ?? now(),
            [
                [
                    'coa' => $debitCoa,
                    'debit' => (float) $purchase->total_amount,
                    'description' => $label . ($purchase->expense_notes ? " — {$purchase->expense_notes}" : ''),
                ],
                [
                    'coa' => $sourceCoa,
                    'credit' => (float) $purchase->total_amount,
                    'description' => "Sumber dana: {$sourceAccount->name} ({$purchase->purchase_no})",
                ],
            ]
        );
    }

    public function reversePurchase(Purchase $purchase, CashBankAccount $sourceAccount): void
    {
        $sourceCoa = $sourceAccount->coa ?? $this->coa('1101');
        $creditCoa = $purchase->expense_type === 'operational_petty_cash'
            ? $this->coa('5201')
            : $this->coa('1201');

        $this->postEntries(
            $purchase->purchase_no . '-VOID',
            'purchase_void',
            $purchase->id,
            $purchase->voided_at ?? now(),
            [
                [
                    'coa' => $sourceCoa,
                    'debit' => (float) $purchase->total_amount,
                    'description' => "Pembalikan sumber dana void nota {$purchase->purchase_no}",
                ],
                [
                    'coa' => $creditCoa,
                    'credit' => (float) $purchase->total_amount,
                    'description' => "Void nota pembelian {$purchase->purchase_no}: {$purchase->void_reason}",
                ],
            ]
        );
    }

    public function recordStockOpnameAdjustment(StockOpname $opname): void
    {
        $variance = round((float) $opname->total_variance_value, 2);
        if (abs($variance) < 0.01) {
            return;
        }

        $inventoryCoa = $this->coa('1201');
        $varianceCoa = $this->coa('5203');
        $absAmount = abs($variance);

        if ($variance < 0) {
            // Shrinkage / loss
            $lines = [
                [
                    'coa' => $varianceCoa,
                    'debit' => $absAmount,
                    'description' => "Selisih kurang Stok Opname {$opname->opname_no}",
                ],
                [
                    'coa' => $inventoryCoa,
                    'credit' => $absAmount,
                    'description' => "Penyesuaian persediaan gudang {$opname->opname_no}",
                ],
            ];
        } else {
            // Surplus
            $lines = [
                [
                    'coa' => $inventoryCoa,
                    'debit' => $absAmount,
                    'description' => "Selisih lebih Stok Opname {$opname->opname_no}",
                ],
                [
                    'coa' => $varianceCoa,
                    'credit' => $absAmount,
                    'description' => "Kredit selisih lebih Stok Opname {$opname->opname_no}",
                ],
            ];
        }

        $this->postEntries(
            $opname->opname_no,
            'stock_opname',
            $opname->id,
            $opname->approved_at ?? now(),
            $lines
        );
    }

    public function recordShiftDiscrepancy(Shift $shift, CashBankAccount $drawerAccount): void
    {
        $discrepancy = round((float) $shift->discrepancy, 2);
        if (abs($discrepancy) < 0.01) {
            return;
        }

        $drawerCoa = $drawerAccount->coa ?? $this->coa('1101');
        $varianceCoa = $this->coa('5203');
        $absAmount = abs($discrepancy);

        if ($discrepancy < 0) {
            $lines = [
                [
                    'coa' => $varianceCoa,
                    'debit' => $absAmount,
                    'description' => "Selisih kurang kas tutup shift {$shift->shift_code}",
                ],
                [
                    'coa' => $drawerCoa,
                    'credit' => $absAmount,
                    'description' => "Penyesuaian kas laci tutup shift {$shift->shift_code}",
                ],
            ];
        } else {
            $lines = [
                [
                    'coa' => $drawerCoa,
                    'debit' => $absAmount,
                    'description' => "Selisih lebih kas tutup shift {$shift->shift_code}",
                ],
                [
                    'coa' => $varianceCoa,
                    'credit' => $absAmount,
                    'description' => "Kredit selisih lebih tutup shift {$shift->shift_code}",
                ],
            ];
        }

        $this->postEntries(
            'SHIFT-' . $shift->shift_code . '-' . $shift->id,
            'shift_discrepancy',
            $shift->id,
            $shift->closed_at ?? now(),
            $lines
        );
    }

    public function recordCashTransfer(CashBankTransaction $trx, CashBankAccount $from, CashBankAccount $to): void
    {
        $fromCoa = $from->coa ?? $this->coa('1101');
        $toCoa = $to->coa ?? $this->coa('1103');

        $this->postEntries(
            $trx->trx_no,
            'cash_transfer',
            $trx->id,
            $trx->trx_date ?? now(),
            [
                [
                    'coa' => $toCoa,
                    'debit' => (float) $trx->amount,
                    'description' => "Mutasi kas masuk ke {$to->name}" . ($trx->description ? " — {$trx->description}" : ''),
                ],
                [
                    'coa' => $fromCoa,
                    'credit' => (float) $trx->amount,
                    'description' => "Mutasi setor kas dari {$from->name}" . ($trx->description ? " — {$trx->description}" : ''),
                ],
            ]
        );
    }

    public function recordNonCashierTransaction(
        CashBankTransaction $trx,
        CashBankAccount $account,
        ChartOfAccount $contraCoa
    ): void {
        $accountCoa = $account->coa ?? $this->coa('1103');

        if ($trx->type === 'cash_in') {
            $lines = [
                [
                    'coa' => $accountCoa,
                    'debit' => (float) $trx->amount,
                    'description' => "Pemasukan kas non-kasir ke {$account->name}: {$trx->description}",
                ],
                [
                    'coa' => $contraCoa,
                    'credit' => (float) $trx->amount,
                    'description' => "{$contraCoa->name}: {$trx->description}",
                ],
            ];
        } else {
            $lines = [
                [
                    'coa' => $contraCoa,
                    'debit' => (float) $trx->amount,
                    'description' => "{$contraCoa->name}: {$trx->description}",
                ],
                [
                    'coa' => $accountCoa,
                    'credit' => (float) $trx->amount,
                    'description' => "Pengeluaran kas non-kasir dari {$account->name}: {$trx->description}",
                ],
            ];
        }

        $this->postEntries(
            $trx->trx_no,
            'non_cashier_trx',
            $trx->id,
            $trx->trx_date ?? now(),
            $lines
        );
    }

    public function recordOpeningBalance(CashBankAccount $account, float $amount): void
    {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            return;
        }

        $accountCoa = $account->coa ?? $this->coa($account->account_type === 'central_cash' ? '1102' : '1103');
        $equityCoa = $this->coa('3101');

        $this->postEntries(
            'OPEN-' . $account->id . '-' . now()->format('ymd'),
            'opening_balance',
            $account->id,
            now(),
            [
                [
                    'coa' => $accountCoa,
                    'debit' => $amount,
                    'description' => "Saldo awal rekening {$account->name}",
                ],
                [
                    'coa' => $equityCoa,
                    'credit' => $amount,
                    'description' => "Modal saldo awal {$account->name}",
                ],
            ]
        );
    }

    public function recordCashTransferReversal(
        CashBankTransaction $trx,
        CashBankAccount $from,
        CashBankAccount $to,
        float $amount,
        string $reason = 'Pembalikan mutasi kas'
    ): void {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            return;
        }

        $fromCoa = $from->coa ?? $this->coa('1101');
        $toCoa = $to->coa ?? $this->coa('1103');

        $this->postEntries(
            $trx->trx_no . '-REV',
            'cash_transfer_reversal',
            $trx->id,
            now(),
            [
                [
                    'coa' => $fromCoa,
                    'debit' => $amount,
                    'description' => "{$reason} — pengembalian ke {$from->name}",
                ],
                [
                    'coa' => $toCoa,
                    'credit' => $amount,
                    'description' => "{$reason} — pembalikan dari {$to->name}",
                ],
            ]
        );
    }

    public function recordNonCashierReversal(
        CashBankTransaction $trx,
        string $originalType,
        CashBankAccount $account,
        ChartOfAccount $contraCoa,
        float $amount,
        string $reason = 'Pembalikan transaksi non-kasir'
    ): void {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            return;
        }

        $accountCoa = $account->coa ?? $this->coa('1103');

        if ($originalType === 'cash_in') {
            $lines = [
                [
                    'coa' => $contraCoa,
                    'debit' => $amount,
                    'description' => "{$reason}: {$contraCoa->name} ({$trx->trx_no})",
                ],
                [
                    'coa' => $accountCoa,
                    'credit' => $amount,
                    'description' => "{$reason} dari {$account->name} ({$trx->trx_no})",
                ],
            ];
        } else {
            $lines = [
                [
                    'coa' => $accountCoa,
                    'debit' => $amount,
                    'description' => "{$reason} ke {$account->name} ({$trx->trx_no})",
                ],
                [
                    'coa' => $contraCoa,
                    'credit' => $amount,
                    'description' => "{$reason}: {$contraCoa->name} ({$trx->trx_no})",
                ],
            ];
        }

        $this->postEntries(
            $trx->trx_no . '-REV',
            'non_cashier_trx_reversal',
            $trx->id,
            now(),
            $lines
        );
    }

    public function recordOpeningStock(
        string $referenceNo,
        float $totalValue,
        Carbon|string|null $date = null,
        ?string $notes = null
    ): void {
        $amount = round($totalValue, 2);
        if ($amount <= 0) {
            return;
        }

        $inventoryCoa = $this->coa('1201');
        $equityCoa = $this->coa('3101');
        $suffix = $notes ? " — {$notes}" : '';

        $this->postEntries(
            $referenceNo,
            'opening_stock',
            null,
            $date ?? now(),
            [
                [
                    'coa' => $inventoryCoa,
                    'debit' => $amount,
                    'description' => "Stok awal persediaan bahan baku ({$referenceNo}){$suffix}",
                ],
                [
                    'coa' => $equityCoa,
                    'credit' => $amount,
                    'description' => "Modal pemilik atas stok awal bahan baku ({$referenceNo}){$suffix}",
                ],
            ]
        );
    }
}
