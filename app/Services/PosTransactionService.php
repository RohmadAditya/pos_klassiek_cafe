<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\Promo;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\User;
use App\Models\WarehouseMovement;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class PosTransactionService
{
    public function __construct(
        private readonly AccountingLedgerService $ledger,
        private readonly VoidPinService $voidPin,
        private readonly AuditLogService $auditLog,
        private readonly RecipeService $recipes,
        private readonly CashBankService $cashBank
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

            $alreadyOpen = Shift::where('status', 'open')->lockForUpdate()->first();
            if ($alreadyOpen) {
                throw ValidationException::withMessages([
                    'shift' => ["Masih ada shift aktif ({$alreadyOpen->shift_code} - {$alreadyOpen->user?->name}). Tutup shift aktif terlebih dahulu."],
                ]);
            }

            $openedAt = isset($data['opened_at']) ? Carbon::parse($data['opened_at'])->setTimezone(config('app.timezone')) : now();
            $todayCount = Shift::whereDate('opened_at', $openedAt->toDateString())->count();
            $shiftCode = $data['shift_code'] ?? ('S' . str_pad((string) ($todayCount + 1), 2, '0', STR_PAD_LEFT));
            $drawerAccount = CashBankAccount::lockForUpdate()
                ->where('account_type', 'cash_drawer')
                ->where('is_active', true)
                ->first();
            $currentDrawerBalance = $drawerAccount ? (float) $drawerAccount->current_balance : 0.0;
            $openingCash = round((float) ($data['opening_cash'] ?? $currentDrawerBalance), 2);

            $shift = Shift::create([
                'client_uuid' => $clientUuid,
                'shift_code' => $shiftCode,
                'user_id' => $user->id,
                'opened_at' => $openedAt,
                'opening_cash' => $openingCash,
                'expected_cash' => $openingCash,
                'notes' => $data['notes'] ?? null,
                'status' => 'open',
            ])->load('user');

            // Sinkronkan saldo Kas Laci jika Modal Awal berbeda dari saldo sistem saat buka shift
            if ($drawerAccount) {
                $openingDiff = round($openingCash - $currentDrawerBalance, 2);
                if (abs($openingDiff) >= 0.01) {
                    $coaCode = $openingDiff > 0 ? '3101' : '3102';
                    $contraCoa = \App\Models\ChartOfAccount::where('code', $coaCode)->first();
                    if ($contraCoa) {
                        $this->cashBank->recordNonCashierTransaction($user, [
                            'type' => $openingDiff > 0 ? 'cash_in' : 'cash_out',
                            'account_id' => $drawerAccount->id,
                            'coa_id' => $contraCoa->id,
                            'amount' => abs($openingDiff),
                            'trx_date' => $openedAt->toIso8601String(),
                            'description' => $openingDiff > 0
                                ? "Tambah modal laci buka Shift {$shiftCode} dari Owner"
                                : "Tarik / setor modal laci buka Shift {$shiftCode} ke Owner",
                        ]);
                    } else {
                        $drawerAccount->current_balance = $openingCash;
                        $drawerAccount->save();
                    }
                }
            }

            return $shift;
        });
    }

    public function closeShift(Shift $shift, User $actor, array $data): Shift
    {
        return DB::transaction(function () use ($shift, $actor, $data) {
            $lockedShift = Shift::lockForUpdate()->findOrFail($shift->id);

            if ($lockedShift->status === 'closed') {
                return $lockedShift->load('user');
            }

            if (! $actor->hasPermission('dashboard.read', 'special.authorize_void') && $lockedShift->user_id !== $actor->id) {
                abort(403, 'Anda hanya dapat menutup shift milik Anda sendiri.');
            }

            $expectedCash = $this->computeExpectedCash($lockedShift);
            $actualCash = round((float) $data['actual_cash'], 2);
            $discrepancy = round($actualCash - $expectedCash, 2);
            $closedAt = isset($data['closed_at']) ? Carbon::parse($data['closed_at'])->setTimezone(config('app.timezone')) : now();

            $lockedShift->update([
                'closed_at' => $closedAt,
                'expected_cash' => $expectedCash,
                'actual_cash' => $actualCash,
                'discrepancy' => $discrepancy,
                'notes' => $data['notes'] ?? $lockedShift->notes,
                'status' => 'closed',
            ]);

            $drawerAccount = CashBankAccount::lockForUpdate()
                ->where('account_type', 'cash_drawer')
                ->where('is_active', true)
                ->first();

            if (abs($discrepancy) >= 0.01 && $drawerAccount) {
                $drawerAccount->current_balance = round((float) $drawerAccount->current_balance + $discrepancy, 2);
                $drawerAccount->save();

                $this->ledger->recordShiftDiscrepancy($lockedShift, $drawerAccount);
            }

            // Catat kelebihan kas di atas Modal Tetap Laci sebagai Kas Keluar (Setor ke Owner)
            $defaultFloat = (float) Setting::getValue('default_drawer_float', '300000');
            $excessCash = max(0.0, round($actualCash - $defaultFloat, 2));
            if ($excessCash >= 0.01 && $drawerAccount) {
                $priveCoa = \App\Models\ChartOfAccount::where('code', '3102')->first();
                if ($priveCoa) {
                    $this->cashBank->recordNonCashierTransaction($actor, [
                        'type' => 'cash_out',
                        'account_id' => $drawerAccount->id,
                        'coa_id' => $priveCoa->id,
                        'amount' => $excessCash,
                        'trx_date' => $closedAt->toIso8601String(),
                        'description' => "Setor tunai hasil penjualan Shift {$lockedShift->shift_code} ke Owner",
                    ]);
                } else {
                    $drawerAccount->current_balance = round((float) $drawerAccount->current_balance - $excessCash, 2);
                    $drawerAccount->save();
                }
            }

            return $lockedShift->fresh('user');
        });
    }

    public function adjustShiftCash(Shift $shift, User $actor, array $data): array
    {
        return DB::transaction(function () use ($shift, $actor, $data) {
            $lockedShift = Shift::lockForUpdate()->findOrFail($shift->id);
            if ($lockedShift->status !== 'open') {
                throw ValidationException::withMessages([
                    'shift' => ['Penyesuaian kas hanya dapat dilakukan pada shift yang masih aktif.'],
                ]);
            }

            $type = $data['type']; // top_up | drop
            if (! in_array($type, ['top_up', 'drop'], true)) {
                throw ValidationException::withMessages([
                    'type' => ['Jenis mutasi harus Tambah Modal (top_up) atau Setor Sebagian (drop).'],
                ]);
            }

            $amount = round((float) $data['amount'], 2);
            if ($amount <= 0) {
                throw ValidationException::withMessages([
                    'amount' => ['Nominal harus lebih dari 0.'],
                ]);
            }

            $drawerAccount = CashBankAccount::lockForUpdate()
                ->where('account_type', 'cash_drawer')
                ->where('is_active', true)
                ->firstOrFail();

            $expectedBefore = $this->computeExpectedCash($lockedShift);
            if ($type === 'drop' && $amount > $expectedBefore) {
                throw ValidationException::withMessages([
                    'amount' => ['Nominal setor melebihi Kas Laci Sistem saat ini (Rp ' . number_format($expectedBefore, 0, ',', '.') . ').'],
                ]);
            }

            $coaCode = $type === 'top_up' ? '3101' : '3102';
            $contraCoa = \App\Models\ChartOfAccount::where('code', $coaCode)->firstOrFail();
            $note = trim((string) ($data['note'] ?? ''));
            $defaultDesc = $type === 'top_up'
                ? "Tambah modal laci Shift {$lockedShift->shift_code}"
                : "Setor kas tengah Shift {$lockedShift->shift_code} ke Owner";

            $trx = $this->cashBank->recordNonCashierTransaction($actor, [
                'type' => $type === 'top_up' ? 'cash_in' : 'cash_out',
                'account_id' => $drawerAccount->id,
                'coa_id' => $contraCoa->id,
                'shift_id' => $lockedShift->id,
                'amount' => $amount,
                'trx_date' => now()->toIso8601String(),
                'description' => $note !== '' ? "{$defaultDesc} — {$note}" : $defaultDesc,
            ]);

            $lockedShift->expected_cash = $this->computeExpectedCash($lockedShift);
            $lockedShift->save();

            return [
                'shift' => $lockedShift->fresh('user'),
                'transaction' => $trx,
                'drawer_balance' => (float) $drawerAccount->fresh()->current_balance,
            ];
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

        $topUps = (float) \App\Models\CashBankTransaction::query()
            ->where('shift_id', $shift->id)
            ->where('status', 'posted')
            ->where('type', 'cash_in')
            ->sum('amount');

        $drops = (float) \App\Models\CashBankTransaction::query()
            ->where('shift_id', $shift->id)
            ->where('status', 'posted')
            ->where('type', 'cash_out')
            ->sum('amount');

        return round((float) $shift->opening_cash + $cashSales + $topUps - $cashPurchases - $drops, 2);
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

            if ($shift->status !== 'open' && empty($data['synced_from_offline'])) {
                throw ValidationException::withMessages([
                    'shift' => ['Shift yang dipilih sudah ditutup. Buka shift baru terlebih dahulu.'],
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
            $products = Product::with('recipeItems.rawMaterial')->whereIn('id', $productIds)->get()->keyBy('id');

            $allAddonIds = collect($rawItems)
                ->flatMap(fn ($i) => $i['addon_ids'] ?? [])
                ->filter()
                ->unique()
                ->values();
            $addonsMap = ProductAddon::with('recipeItems.rawMaterial')->whereIn('id', $allAddonIds)->get()->keyBy('id');

            $subtotal = 0.0;
            $totalHpp = 0.0;
            $preparedItems = [];
            $aggregatedConsumption = [];

            foreach ($rawItems as $itemInput) {
                $product = $products->get($itemInput['product_id']);
                if (! $product) {
                    throw ValidationException::withMessages(['items' => ['Produk tidak ditemukan.']]);
                }
                if (! $product->is_available && empty($data['synced_from_offline'])) {
                    throw ValidationException::withMessages(['items' => ["Produk {$product->name} sedang habis."]]);
                }

                $qty = max(1, (int) ($itemInput['qty'] ?? 1));
                $temperature = $itemInput['temperature'] ?? null;
                $addonIds = $itemInput['addon_ids'] ?? [];
                $addonSellTotal = 0.0;
                $addonHppTotal = 0.0;
                $addonDetails = [];
                $consumedForLine = [];

                // Product HPP & consumption from recipe (fallback to manual hpp_price if no recipe)
                if ($product->recipeItems->isNotEmpty()) {
                    $prodCalc = $this->recipes->calculateItemHpp($product->recipeItems, $temperature, $qty);
                    $productUnitHpp = (float) $prodCalc['unit_hpp'];
                    foreach ($prodCalc['components'] as $comp) {
                        $mid = $comp['raw_material_id'];
                        if (! isset($consumedForLine[$mid])) {
                            $consumedForLine[$mid] = [
                                'raw_material_id' => $mid,
                                'code' => $comp['code'],
                                'name' => $comp['name'],
                                'stock_unit' => $comp['stock_unit'],
                                'qty_stock_unit' => 0.0,
                                'unit_cost' => $comp['unit_cost'],
                                'line_cost' => 0.0,
                            ];
                        }
                        $consumedForLine[$mid]['qty_stock_unit'] = round($consumedForLine[$mid]['qty_stock_unit'] + $comp['total_qty_stock_unit'], 6);
                        $consumedForLine[$mid]['line_cost'] = round($consumedForLine[$mid]['line_cost'] + $comp['line_cost'], 2);
                    }
                } else {
                    $productUnitHpp = (float) $product->hpp_price;
                }

                foreach ($addonIds as $aid) {
                    if ($addon = $addonsMap->get($aid)) {
                        $addonSellTotal += (float) $addon->sell_price;

                        if ($addon->recipeItems->isNotEmpty()) {
                            $addonCalc = $this->recipes->calculateItemHpp($addon->recipeItems, $temperature, $qty);
                            $addonUnitHpp = (float) $addonCalc['unit_hpp'];
                            foreach ($addonCalc['components'] as $comp) {
                                $mid = $comp['raw_material_id'];
                                if (! isset($consumedForLine[$mid])) {
                                    $consumedForLine[$mid] = [
                                        'raw_material_id' => $mid,
                                        'code' => $comp['code'],
                                        'name' => $comp['name'],
                                        'stock_unit' => $comp['stock_unit'],
                                        'qty_stock_unit' => 0.0,
                                        'unit_cost' => $comp['unit_cost'],
                                        'line_cost' => 0.0,
                                    ];
                                }
                                $consumedForLine[$mid]['qty_stock_unit'] = round($consumedForLine[$mid]['qty_stock_unit'] + $comp['total_qty_stock_unit'], 6);
                                $consumedForLine[$mid]['line_cost'] = round($consumedForLine[$mid]['line_cost'] + $comp['line_cost'], 2);
                            }
                        } else {
                            $addonUnitHpp = (float) $addon->hpp_price;
                        }

                        $addonHppTotal += $addonUnitHpp;
                        $addonDetails[] = [
                            'id' => $addon->id,
                            'name' => $addon->name,
                            'sell_price' => (float) $addon->sell_price,
                            'hpp_price' => round($addonUnitHpp, 2),
                        ];
                    }
                }

                foreach ($consumedForLine as $mid => $row) {
                    if (! isset($aggregatedConsumption[$mid])) {
                        $aggregatedConsumption[$mid] = 0.0;
                    }
                    $aggregatedConsumption[$mid] = round($aggregatedConsumption[$mid] + $row['qty_stock_unit'], 6);
                }

                $unitPrice = round((float) $product->price + $addonSellTotal, 2);
                $unitHpp = round($productUnitHpp + $addonHppTotal, 2);
                $lineSubtotal = round($unitPrice * $qty, 2);

                $subtotal += $lineSubtotal;
                $totalHpp += round($unitHpp * $qty, 2);

                $variants = [
                    'temperature' => $temperature,
                    'sugar' => $itemInput['sugar'] ?? null,
                    'addons' => $addonDetails,
                    'note' => $itemInput['note'] ?? null,
                ];

                $preparedItems[] = [
                    'product_id' => $product->id,
                    'product_name' => $product->name,
                    'variants_json' => $variants,
                    'consumed_materials_json' => ! empty($consumedForLine) ? array_values($consumedForLine) : null,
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
                        $pct = max(0.0, min(100.0, (float) $promo->discount_value));
                        $discountAmount = round(min($subtotal, $subtotal * ($pct / 100)), 2);
                    } else {
                        $discountAmount = round(min($subtotal, max(0.0, (float) $promo->discount_value)), 2);
                    }
                } elseif (empty($data['synced_from_offline'])) {
                    throw ValidationException::withMessages([
                        'promo_code' => ['Promo tidak aktif atau belum memenuhi syarat minimal belanja.'],
                    ]);
                }
            }

            $netBeforeTax = max(0.0, round($subtotal - $discountAmount, 2));

            $pb1Enabled = Setting::getValue('pb1_enabled', '0') === '1';
            $pb1Rate = max(0.0, min(50.0, (float) Setting::getValue('pb1_rate', '10')));
            $taxAmount = $pb1Enabled ? round($netBeforeTax * ($pb1Rate / 100), 2) : 0.0;

            $grandTotal = max(0.0, round($netBeforeTax + $taxAmount, 2));
            $paidAmount = isset($data['paid_amount']) ? max(0.0, round((float) $data['paid_amount'], 2)) : $grandTotal;
            if ($paymentMethod->cash_flow_type === 'cash_drawer' && $paidAmount < $grandTotal && empty($data['synced_from_offline'])) {
                throw ValidationException::withMessages([
                    'paid_amount' => ['Uang diterima kurang dari total pembayaran.'],
                ]);
            }
            $changeAmount = max(0.0, round($paidAmount - $grandTotal, 2));

            $createdAt = isset($data['created_at']) ? Carbon::parse($data['created_at'])->setTimezone(config('app.timezone')) : now();
            $invoiceNo = $this->resolveUniqueInvoiceNo($data['invoice_no'] ?? null, $shift, $clientUuid, $createdAt);

            $sale = Sale::create([
                'client_uuid' => $clientUuid,
                'invoice_no' => $invoiceNo,
                'order_type' => $data['order_type'] ?? 'dine_in',
                'takeaway_channel' => ($data['order_type'] ?? 'dine_in') === 'takeaway' ? ($data['takeaway_channel'] ?? null) : null,
                'table_no' => ($data['order_type'] ?? 'dine_in') === 'dine_in' ? ($data['table_no'] ?? null) : null,
                'pax_count' => ($data['order_type'] ?? 'dine_in') === 'dine_in' && ! empty($data['pax_count']) ? max(1, (int) $data['pax_count']) : null,
                'customer_name' => $data['customer_name'] ?? null,
                'customer_whatsapp' => ! empty($data['customer_whatsapp']) ? trim((string) $data['customer_whatsapp']) : null,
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

            // Deduct raw materials automatically from recipe consumption (allow negative stock)
            $stockWarnings = [];
            foreach ($aggregatedConsumption as $materialId => $deductQty) {
                $deductQty = round((float) $deductQty, 3);
                if ($deductQty <= 0) {
                    continue;
                }

                $material = RawMaterial::lockForUpdate()->find($materialId);
                if (! $material) {
                    continue;
                }

                $before = (float) $material->current_stock;
                $after = round($before - $deductQty, 3);
                $material->update(['current_stock' => $after]);

                WarehouseMovement::create([
                    'raw_material_id' => $material->id,
                    'user_id' => $user->id,
                    'type' => 'stock_out',
                    'reference_type' => 'sale',
                    'reference_id' => $sale->id,
                    'qty' => $deductQty,
                    'stock_before' => $before,
                    'stock_after' => $after,
                    'notes' => "Pemotongan otomatis resep POS {$sale->invoice_no}",
                ]);

                if ($after < 0) {
                    $stockWarnings[] = [
                        'raw_material_id' => $material->id,
                        'code' => $material->code,
                        'name' => $material->name,
                        'unit' => $material->unit,
                        'current_stock' => $after,
                        'min_stock' => (float) $material->min_stock,
                        'level' => 'negative',
                        'message' => "Stok {$material->name} minus ({$after} {$material->unit}).",
                    ];
                } elseif ($after <= (float) $material->min_stock) {
                    $stockWarnings[] = [
                        'raw_material_id' => $material->id,
                        'code' => $material->code,
                        'name' => $material->name,
                        'unit' => $material->unit,
                        'current_stock' => $after,
                        'min_stock' => (float) $material->min_stock,
                        'level' => $after <= 0 ? 'empty' : 'low',
                        'message' => $after <= 0
                            ? "Stok {$material->name} habis ({$after} {$material->unit})."
                            : "Stok {$material->name} menipis ({$after} {$material->unit}).",
                    ];
                }
            }

            $targetAccount = CashBankAccount::lockForUpdate()->findOrFail($paymentMethod->cash_bank_account_id);
            $targetAccount->current_balance = round((float) $targetAccount->current_balance + $grandTotal, 2);
            $targetAccount->save();

            if ($paymentMethod->cash_flow_type === 'cash_drawer' && $shift->status === 'open') {
                $shift->expected_cash = round((float) $shift->expected_cash + $grandTotal, 2);
                $shift->save();
            }

            $this->ledger->recordSale($sale, $targetAccount, $totalHpp);

            $loaded = $sale->load(['items', 'paymentMethod', 'promo', 'user', 'shift']);
            $loaded->setAttribute('stock_warnings', $stockWarnings);

            return $loaded;
        });
    }

    public function voidSale(Sale $sale, User $executor, string $pin, string $reason, bool $restoreStock = true): Sale
    {
        if (trim($reason) === '') {
            throw ValidationException::withMessages(['reason' => ['Alasan pembatalan (void) wajib diisi.']]);
        }

        $authorizer = $this->voidPin->authorize($pin);

        return DB::transaction(function () use ($sale, $executor, $authorizer, $reason, $restoreStock) {
            $lockedSale = Sale::lockForUpdate()
                ->with(['items', 'paymentMethod', 'shift'])
                ->findOrFail($sale->id);

            if ($lockedSale->status === 'void') {
                throw ValidationException::withMessages(['sale' => ['Transaksi sudah berstatus VOID.']]);
            }

            $lockedShift = $lockedSale->shift_id ? Shift::lockForUpdate()->find($lockedSale->shift_id) : null;

            if (
                $lockedSale->paymentMethod->cash_flow_type === 'cash_drawer'
                && $lockedShift
                && $lockedShift->status === 'closed'
                && ! $authorizer->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER)
            ) {
                throw ValidationException::withMessages([
                    'sale' => ['Void transaksi tunai dari shift yang sudah tutup hanya dapat diotorisasi oleh Owner atau Superadmin.'],
                ]);
            }

            $targetAccount = CashBankAccount::lockForUpdate()->findOrFail($lockedSale->paymentMethod->cash_bank_account_id);
            $targetAccount->current_balance = round((float) $targetAccount->current_balance - (float) $lockedSale->grand_total, 2);
            $targetAccount->save();

            if ($lockedSale->paymentMethod->cash_flow_type === 'cash_drawer' && $lockedShift && $lockedShift->status === 'open') {
                $lockedShift->expected_cash = round((float) $lockedShift->expected_cash - (float) $lockedSale->grand_total, 2);
                $lockedShift->save();
            }

            $totalHpp = (float) $lockedSale->items->sum(fn (SaleItem $i) => $i->qty * $i->unit_hpp_price);
            $restoredMaterials = [];

            if ($restoreStock) {
                $toRestore = [];
                foreach ($lockedSale->items as $item) {
                    $consumed = $item->consumed_materials_json;
                    if (is_array($consumed)) {
                        foreach ($consumed as $comp) {
                            $mid = (int) ($comp['raw_material_id'] ?? 0);
                            $qty = (float) ($comp['qty_stock_unit'] ?? 0);
                            if ($mid > 0 && $qty > 0) {
                                $toRestore[$mid] = round(($toRestore[$mid] ?? 0.0) + $qty, 6);
                            }
                        }
                    }
                }

                // Fallback to recorded warehouse_movements if snapshot empty (e.g. older sales)
                if (empty($toRestore)) {
                    $oldMovements = WarehouseMovement::where('reference_type', 'sale')
                        ->where('reference_id', $lockedSale->id)
                        ->get();
                    foreach ($oldMovements as $mv) {
                        $mid = (int) $mv->raw_material_id;
                        $toRestore[$mid] = round(($toRestore[$mid] ?? 0.0) + (float) $mv->qty, 6);
                    }
                }

                foreach ($toRestore as $materialId => $restoreQty) {
                    $restoreQty = round((float) $restoreQty, 3);
                    if ($restoreQty <= 0) {
                        continue;
                    }
                    $material = RawMaterial::lockForUpdate()->find($materialId);
                    if (! $material) {
                        continue;
                    }
                    $before = (float) $material->current_stock;
                    $after = round($before + $restoreQty, 3);
                    $material->update(['current_stock' => $after]);

                    WarehouseMovement::create([
                        'raw_material_id' => $material->id,
                        'user_id' => $executor->id,
                        'type' => 'stock_in',
                        'reference_type' => 'sale_void',
                        'reference_id' => $lockedSale->id,
                        'qty' => $restoreQty,
                        'stock_before' => $before,
                        'stock_after' => $after,
                        'notes' => "Pengembalian stok VOID {$lockedSale->invoice_no}",
                    ]);

                    $restoredMaterials[] = [
                        'raw_material_id' => $material->id,
                        'name' => $material->name,
                        'qty' => $restoreQty,
                        'unit' => $material->unit,
                    ];
                }
            }

            $lockedSale->update([
                'status' => 'void',
                'voided_by' => $executor->id,
                'void_authorized_by' => $authorizer->id,
                'void_reason' => trim($reason),
                'voided_at' => now(),
                'stock_restored_at' => $restoreStock ? now() : null,
            ]);

            // Sesuai keputusan bisnis: saat restore_stock = false (waste), jurnal HPP tidak dibalik.
            $this->ledger->reverseSale($lockedSale, $targetAccount, $totalHpp, $restoreStock);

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
                    'restore_stock' => $restoreStock,
                    'restored_materials' => $restoreStock ? $restoredMaterials : [],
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
