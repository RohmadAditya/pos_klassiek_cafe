<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\Promo;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class PosTransactionService
{
    public function __construct(
        private readonly AccountingLedgerService $ledger,
        private readonly VoidPinService $voidPin,
        private readonly AuditLogService $auditLog
    ) {}

    public function getDrawerAccount(): CashBankAccount
    {
        return CashBankAccount::where('account_type', 'cash_drawer')
            ->where('is_active', true)
            ->firstOrFail();
    }

    public function openShift(User $user, array $data): Shift
    {
        $clientUuid = (string) ($data['client_uuid'] ?? Str::uuid());

        return DB::transaction(function () use ($user, $data, $clientUuid) {
            if ($existing = Shift::where('client_uuid', $clientUuid)->first()) {
                return $existing->load('user');
            }

            $alreadyOpen = Shift::where('status', 'open')->first();
            if ($alreadyOpen) {
                throw ValidationException::withMessages([
                    'shift' => ["Masih ada shift aktif ({$alreadyOpen->shift_code} - {$alreadyOpen->user?->name}). Tutup shift aktif terlebih dahulu."],
                ]);
            }

            $openedAt = isset($data['opened_at']) ? Carbon::parse($data['opened_at']) : now();
            $todayCount = Shift::whereDate('opened_at', $openedAt->toDateString())->count();
            $shiftCode = $data['shift_code'] ?? ('S' . str_pad((string) ($todayCount + 1), 2, '0', STR_PAD_LEFT));
            $openingCash = round((float) ($data['opening_cash'] ?? $this->getDrawerAccount()->current_balance), 2);

            return Shift::create([
                'client_uuid' => $clientUuid,
                'shift_code' => $shiftCode,
                'user_id' => $user->id,
                'opened_at' => $openedAt,
                'opening_cash' => $openingCash,
                'expected_cash' => $openingCash,
                'notes' => $data['notes'] ?? null,
                'status' => 'open',
            ])->load('user');
        });
    }

    public function closeShift(Shift $shift, User $actor, array $data): Shift
    {
        return DB::transaction(function () use ($shift, $actor, $data) {
            $lockedShift = Shift::lockForUpdate()->findOrFail($shift->id);

            if ($lockedShift->status === 'closed') {
                return $lockedShift->load('user');
            }

            if ($actor->role === User::ROLE_KASIR && $lockedShift->user_id !== $actor->id) {
                abort(403, 'Kasir hanya dapat menutup shift miliknya sendiri.');
            }

            $expectedCash = $this->computeExpectedCash($lockedShift);
            $actualCash = round((float) $data['actual_cash'], 2);
            $discrepancy = round($actualCash - $expectedCash, 2);
            $closedAt = isset($data['closed_at']) ? Carbon::parse($data['closed_at']) : now();

            $lockedShift->update([
                'closed_at' => $closedAt,
                'expected_cash' => $expectedCash,
                'actual_cash' => $actualCash,
                'discrepancy' => $discrepancy,
                'notes' => $data['notes'] ?? $lockedShift->notes,
                'status' => 'closed',
            ]);

            if (abs($discrepancy) >= 0.01) {
                $drawerAccount = CashBankAccount::lockForUpdate()
                    ->where('account_type', 'cash_drawer')
                    ->firstOrFail();

                $drawerAccount->current_balance = round((float) $drawerAccount->current_balance + $discrepancy, 2);
                $drawerAccount->save();

                $this->ledger->recordShiftDiscrepancy($lockedShift, $drawerAccount);
            }

            return $lockedShift->fresh('user');
        });
    }

    public function computeExpectedCash(Shift $shift): float
    {
        $cashSales = (float) Sale::query()
            ->where('shift_id', $shift->id)
            ->where('status', 'completed')
            ->whereHas('paymentMethod', fn ($q) => $q->where('cash_flow_type', 'cash_drawer'))
            ->sum('grand_total');

        $cashPurchases = (float) $shift->purchases()
            ->where('status', 'active')
            ->where('funding_source', 'cash_drawer')
            ->sum('total_amount');

        return round((float) $shift->opening_cash + $cashSales - $cashPurchases, 2);
    }

    public function createSale(User $user, array $data): Sale
    {
        $clientUuid = (string) ($data['client_uuid'] ?? Str::uuid());

        return DB::transaction(function () use ($user, $data, $clientUuid) {
            if ($existing = Sale::where('client_uuid', $clientUuid)->with(['items', 'paymentMethod', 'promo', 'user', 'shift'])->first()) {
                return $existing;
            }

            $shift = null;
            if (! empty($data['shift_id'])) {
                $shift = Shift::lockForUpdate()->find($data['shift_id']);
            } elseif (! empty($data['shift_client_uuid'])) {
                $shift = Shift::lockForUpdate()->where('client_uuid', $data['shift_client_uuid'])->first();
            } else {
                $shift = Shift::lockForUpdate()->where('status', 'open')->latest('opened_at')->first();
            }

            if (! $shift) {
                throw ValidationException::withMessages([
                    'shift' => ['Buka shift terlebih dahulu sebelum melakukan transaksi kasir.'],
                ]);
            }

            $paymentMethod = PaymentMethod::with('cashBankAccount.coa')
                ->where('is_active', true)
                ->findOrFail($data['payment_method_id']);

            $rawItems = $data['items'] ?? [];
            if (empty($rawItems)) {
                throw ValidationException::withMessages([
                    'items' => ['Keranjang pesanan tidak boleh kosong.'],
                ]);
            }

            $productIds = collect($rawItems)->pluck('product_id')->filter()->unique()->values();
            $products = Product::whereIn('id', $productIds)->get()->keyBy('id');

            $allAddonIds = collect($rawItems)
                ->flatMap(fn ($i) => $i['addon_ids'] ?? [])
                ->filter()
                ->unique()
                ->values();
            $addonsMap = ProductAddon::whereIn('id', $allAddonIds)->get()->keyBy('id');

            $subtotal = 0.0;
            $totalHpp = 0.0;
            $preparedItems = [];

            foreach ($rawItems as $itemInput) {
                $product = $products->get($itemInput['product_id']);
                if (! $product) {
                    throw ValidationException::withMessages(['items' => ['Produk tidak ditemukan.']]);
                }
                if (! $product->is_available && empty($data['synced_from_offline'])) {
                    throw ValidationException::withMessages(['items' => ["Produk {$product->name} sedang habis."]]);
                }

                $qty = max(1, (int) ($itemInput['qty'] ?? 1));
                $addonIds = $itemInput['addon_ids'] ?? [];
                $addonSellTotal = 0.0;
                $addonHppTotal = 0.0;
                $addonDetails = [];

                foreach ($addonIds as $aid) {
                    if ($addon = $addonsMap->get($aid)) {
                        $addonSellTotal += (float) $addon->sell_price;
                        $addonHppTotal += (float) $addon->hpp_price;
                        $addonDetails[] = [
                            'id' => $addon->id,
                            'name' => $addon->name,
                            'sell_price' => (float) $addon->sell_price,
                            'hpp_price' => (float) $addon->hpp_price,
                        ];
                    }
                }

                $unitPrice = round((float) $product->price + $addonSellTotal, 2);
                $unitHpp = round((float) $product->hpp_price + $addonHppTotal, 2);
                $lineSubtotal = round($unitPrice * $qty, 2);

                $subtotal += $lineSubtotal;
                $totalHpp += round($unitHpp * $qty, 2);

                $variants = [
                    'temperature' => $itemInput['temperature'] ?? null,
                    'sugar' => $itemInput['sugar'] ?? null,
                    'addons' => $addonDetails,
                    'note' => $itemInput['note'] ?? null,
                ];

                $preparedItems[] = [
                    'product_id' => $product->id,
                    'product_name' => $product->name,
                    'variants_json' => $variants,
                    'qty' => $qty,
                    'unit_hpp_price' => $unitHpp,
                    'unit_price' => $unitPrice,
                    'subtotal' => $lineSubtotal,
                ];
            }

            // Promo calculation
            $promo = null;
            $discountAmount = 0.0;
            if (! empty($data['promo_id'])) {
                $promo = Promo::find($data['promo_id']);
            } elseif (! empty($data['promo_code'])) {
                $promo = Promo::where('code', strtoupper(trim($data['promo_code'])))->first();
            }

            if ($promo) {
                $today = now()->toDateString();
                $dateOk = (! $promo->valid_from || $today >= $promo->valid_from->toDateString())
                    && (! $promo->valid_until || $today <= $promo->valid_until->toDateString());
                if ($promo->is_active && $dateOk && $subtotal >= (float) $promo->min_purchase) {
                    if ($promo->discount_type === 'percentage') {
                        $discountAmount = round($subtotal * ((float) $promo->discount_value / 100), 2);
                    } else {
                        $discountAmount = round(min($subtotal, (float) $promo->discount_value), 2);
                    }
                } elseif (empty($data['synced_from_offline'])) {
                    throw ValidationException::withMessages([
                        'promo_code' => ['Promo tidak aktif atau belum memenuhi syarat minimal belanja.'],
                    ]);
                }
            }

            $netBeforeTax = max(0.0, round($subtotal - $discountAmount, 2));

            $pb1Enabled = Setting::getValue('pb1_enabled', '0') === '1';
            $pb1Rate = (float) Setting::getValue('pb1_rate', '10');
            $taxAmount = isset($data['tax_amount']) && ! empty($data['synced_from_offline'])
                ? round((float) $data['tax_amount'], 2)
                : ($pb1Enabled ? round($netBeforeTax * ($pb1Rate / 100), 2) : 0.0);

            $grandTotal = round($netBeforeTax + $taxAmount, 2);
            $paidAmount = isset($data['paid_amount']) ? round((float) $data['paid_amount'], 2) : $grandTotal;
            if ($paymentMethod->cash_flow_type === 'cash_drawer' && $paidAmount < $grandTotal && empty($data['synced_from_offline'])) {
                throw ValidationException::withMessages([
                    'paid_amount' => ['Uang diterima kurang dari total pembayaran.'],
                ]);
            }
            $changeAmount = max(0.0, round($paidAmount - $grandTotal, 2));

            $createdAt = isset($data['created_at']) ? Carbon::parse($data['created_at']) : now();
            $invoiceNo = $this->resolveUniqueInvoiceNo($data['invoice_no'] ?? null, $shift, $clientUuid, $createdAt);

            $sale = Sale::create([
                'client_uuid' => $clientUuid,
                'invoice_no' => $invoiceNo,
                'order_type' => $data['order_type'] ?? 'dine_in',
                'table_no' => ($data['order_type'] ?? 'dine_in') === 'dine_in' ? ($data['table_no'] ?? null) : null,
                'customer_name' => $data['customer_name'] ?? null,
                'shift_id' => $shift->id,
                'user_id' => $user->id,
                'payment_method_id' => $paymentMethod->id,
                'promo_id' => $promo?->id,
                'subtotal' => $subtotal,
                'discount_amount' => $discountAmount,
                'tax_amount' => $taxAmount,
                'grand_total' => $grandTotal,
                'paid_amount' => $paidAmount,
                'change_amount' => $changeAmount,
                'status' => 'completed',
                'synced_at' => now(),
                'created_at' => $createdAt,
                'updated_at' => $createdAt,
            ]);

            foreach ($preparedItems as $itemRow) {
                $sale->items()->create($itemRow);
            }

            $targetAccount = CashBankAccount::lockForUpdate()->findOrFail($paymentMethod->cash_bank_account_id);
            $targetAccount->current_balance = round((float) $targetAccount->current_balance + $grandTotal, 2);
            $targetAccount->save();

            if ($paymentMethod->cash_flow_type === 'cash_drawer' && $shift->status === 'open') {
                $shift->expected_cash = round((float) $shift->expected_cash + $grandTotal, 2);
                $shift->save();
            }

            $this->ledger->recordSale($sale, $targetAccount, $totalHpp);

            return $sale->load(['items', 'paymentMethod', 'promo', 'user', 'shift']);
        });
    }

    public function voidSale(Sale $sale, User $executor, string $pin, string $reason): Sale
    {
        if (trim($reason) === '') {
            throw ValidationException::withMessages(['reason' => ['Alasan pembatalan (void) wajib diisi.']]);
        }

        $authorizer = $this->voidPin->authorize($pin);

        return DB::transaction(function () use ($sale, $executor, $authorizer, $reason) {
            $lockedSale = Sale::lockForUpdate()
                ->with(['items', 'paymentMethod', 'shift'])
                ->findOrFail($sale->id);

            if ($lockedSale->status === 'void') {
                throw ValidationException::withMessages(['sale' => ['Transaksi sudah berstatus VOID.']]);
            }

            $targetAccount = CashBankAccount::lockForUpdate()->findOrFail($lockedSale->paymentMethod->cash_bank_account_id);
            $targetAccount->current_balance = round((float) $targetAccount->current_balance - (float) $lockedSale->grand_total, 2);
            $targetAccount->save();

            if ($lockedSale->paymentMethod->cash_flow_type === 'cash_drawer' && $lockedSale->shift && $lockedSale->shift->status === 'open') {
                $lockedSale->shift->expected_cash = round((float) $lockedSale->shift->expected_cash - (float) $lockedSale->grand_total, 2);
                $lockedSale->shift->save();
            }

            $totalHpp = (float) $lockedSale->items->sum(fn (SaleItem $i) => $i->qty * $i->unit_hpp_price);

            $lockedSale->update([
                'status' => 'void',
                'voided_by' => $executor->id,
                'void_authorized_by' => $authorizer->id,
                'void_reason' => trim($reason),
                'voided_at' => now(),
            ]);

            $this->ledger->reverseSale($lockedSale, $targetAccount, $totalHpp);

            $this->auditLog->record(
                $executor,
                'void_sale',
                'sale',
                $lockedSale->id,
                ['status' => 'completed', 'grand_total' => $lockedSale->grand_total],
                [
                    'status' => 'void',
                    'invoice_no' => $lockedSale->invoice_no,
                    'authorized_by' => $authorizer->name,
                    'reason' => trim($reason),
                ]
            );

            return $lockedSale->fresh(['items', 'paymentMethod', 'promo', 'user', 'shift', 'voidedByUser', 'voidAuthorizedByUser']);
        });
    }

    public function generateInvoiceNo(Shift $shift, string $clientUuid, Carbon $date): string
    {
        $suffix = strtoupper(substr(str_replace('-', '', $clientUuid), 0, 4));
        $shiftCode = strtoupper(preg_replace('/[^A-Z0-9]/i', '', $shift->shift_code ?: 'S01'));
        return sprintf('INV-%s-%s-%s', $date->format('ymd'), $shiftCode, $suffix);
    }

    private function resolveUniqueInvoiceNo(?string $requested, Shift $shift, string $clientUuid, Carbon $date): string
    {
        $candidate = $requested ? trim($requested) : $this->generateInvoiceNo($shift, $clientUuid, $date);
        if (! Sale::where('invoice_no', $candidate)->exists()) {
            return $candidate;
        }
        return $this->generateInvoiceNo($shift, Str::uuid()->toString(), $date);
    }
}
