<?php

namespace App\Services;

use App\Models\CashBankAccount;
use App\Models\LedgerEntry;
use App\Models\Purchase;
use App\Models\RawMaterial;
use App\Models\Shift;
use App\Models\StockOpname;
use App\Models\User;
use App\Models\WarehouseMovement;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class InventoryService
{
    public function __construct(
        private readonly AccountingLedgerService $ledger,
        private readonly VoidPinService $voidPin,
        private readonly AuditLogService $auditLog,
        private readonly RecipeService $recipes
    ) {}

    public function createPurchase(User $user, array $data): Purchase
    {
        $clientUuid = (string) ($data['client_uuid'] ?? Str::uuid());

        return DB::transaction(function () use ($user, $data, $clientUuid) {
            if ($existing = Purchase::where('client_uuid', $clientUuid)->with(['items.rawMaterial', 'supplier', 'user'])->first()) {
                return $existing;
            }

            $expenseType = $data['expense_type'] ?? 'raw_material_stock';
            $fundingSource = $data['funding_source'] ?? 'cash_drawer';
            $purchaseDate = isset($data['purchase_date']) ? Carbon::parse($data['purchase_date'])->setTimezone(config('app.timezone')) : now();

            $activeShift = null;
            if ($fundingSource === 'cash_drawer') {
                if (! empty($data['shift_id'])) {
                    $activeShift = Shift::lockForUpdate()->find($data['shift_id']);
                    if (! $activeShift || $activeShift->status !== 'open') {
                        throw ValidationException::withMessages([
                            'shift_id' => ['Shift yang dipilih sudah ditutup atau tidak ditemukan.'],
                        ]);
                    }
                } else {
                    $activeShift = Shift::lockForUpdate()->where('status', 'open')->latest('opened_at')->first();
                }

                $sourceAccount = CashBankAccount::lockForUpdate()
                    ->where('account_type', 'cash_drawer')
                    ->where('is_active', true)
                    ->firstOrFail();
            } else {
                $accountId = $data['cash_bank_account_id'] ?? null;
                if ($accountId) {
                    $sourceAccount = CashBankAccount::lockForUpdate()->findOrFail($accountId);
                    if (! $sourceAccount->is_active) {
                        throw ValidationException::withMessages([
                            'cash_bank_account_id' => ['Rekening kas/bank sumber dana sedang tidak aktif.'],
                        ]);
                    }
                    if ($sourceAccount->account_type === 'cash_drawer') {
                        throw ValidationException::withMessages([
                            'cash_bank_account_id' => ['Sumber dana Transfer/Kas Pusat tidak boleh menunjuk akun Laci Kasir.'],
                        ]);
                    }
                } else {
                    $sourceAccount = CashBankAccount::lockForUpdate()->where('account_type', 'central_cash')->where('is_active', true)->orderBy('id')->first()
                        ?? CashBankAccount::lockForUpdate()->where('account_type', 'bank_account')->where('is_active', true)->orderBy('id')->firstOrFail();
                }
            }

            $preparedItems = [];
            $totalAmount = 0.0;

            if ($expenseType === 'raw_material_stock') {
                $items = $data['items'] ?? [];
                if (empty($items)) {
                    throw ValidationException::withMessages(['items' => ['Daftar bahan baku pembelian wajib diisi.']]);
                }
                foreach ($items as $item) {
                    $qty = round((float) $item['qty'], 3);
                    if ($qty <= 0) {
                        throw ValidationException::withMessages(['items' => ['Kuantitas pembelian harus lebih dari 0.']]);
                    }
                    $hasSubtotal = array_key_exists('subtotal', $item) && $item['subtotal'] !== null && $item['subtotal'] !== '';
                    if ($hasSubtotal) {
                        $subtotal = round((float) $item['subtotal'], 2);
                        if ($subtotal < 0) {
                            throw ValidationException::withMessages(['items' => ['Harga beli tidak boleh negatif.']]);
                        }
                        $unitCost = round($subtotal / $qty, 4);
                    } else {
                        $unitCost = round((float) ($item['unit_cost'] ?? 0), 4);
                        if ($unitCost < 0) {
                            throw ValidationException::withMessages(['items' => ['Harga satuan tidak boleh negatif.']]);
                        }
                        $subtotal = round($qty * $unitCost, 2);
                    }
                    $totalAmount += $subtotal;
                    $preparedItems[] = [
                        'raw_material_id' => $item['raw_material_id'],
                        'qty' => $qty,
                        'unit_cost' => $unitCost,
                        'subtotal' => $subtotal,
                    ];
                }
            } else {
                $totalAmount = round((float) ($data['total_amount'] ?? 0), 2);
                if ($totalAmount <= 0) {
                    throw ValidationException::withMessages(['total_amount' => ['Nominal pengeluaran operasional harus lebih dari 0.']]);
                }
            }

            $purchaseNo = $data['purchase_no'] ?? ('PUR-' . $purchaseDate->format('ymd') . '-' . strtoupper(Str::random(4)));

            $purchase = Purchase::create([
                'client_uuid' => $clientUuid,
                'purchase_no' => $purchaseNo,
                'purchase_date' => $purchaseDate,
                'supplier_id' => $data['supplier_id'] ?? null,
                'shift_id' => $activeShift?->id,
                'user_id' => $user->id,
                'cash_bank_account_id' => $sourceAccount->id,
                'expense_type' => $expenseType,
                'expense_notes' => $data['expense_notes'] ?? null,
                'funding_source' => $fundingSource,
                'total_amount' => $totalAmount,
                'status' => 'active',
            ]);

            if ($expenseType === 'raw_material_stock') {
                foreach ($preparedItems as $item) {
                    $purchase->items()->create($item);

                    $material = RawMaterial::lockForUpdate()->findOrFail($item['raw_material_id']);
                    $before = (float) $material->current_stock;
                    $after = round($before + $item['qty'], 3);

                    $material->update([
                        'current_stock' => $after,
                        'last_buy_price' => $item['unit_cost'],
                    ]);

                    WarehouseMovement::create([
                        'raw_material_id' => $material->id,
                        'user_id' => $user->id,
                        'type' => 'stock_in',
                        'reference_type' => 'purchase',
                        'reference_id' => $purchase->id,
                        'qty' => $item['qty'],
                        'stock_before' => $before,
                        'stock_after' => $after,
                        'notes' => "Stock In Pembelian {$purchase->purchase_no}",
                    ]);
                }
            }

            $sourceAccount->current_balance = round((float) $sourceAccount->current_balance - $totalAmount, 2);
            $sourceAccount->save();

            if ($fundingSource === 'cash_drawer' && $activeShift && $activeShift->status === 'open') {
                $activeShift->expected_cash = round((float) $activeShift->expected_cash - $totalAmount, 2);
                $activeShift->save();
            }

            $this->ledger->recordPurchase($purchase, $sourceAccount);

            return $purchase->load(['items.rawMaterial', 'supplier', 'user', 'cashBankAccount']);
        });
    }

    public function voidPurchase(Purchase $purchase, User $executor, string $pin, string $reason): Purchase
    {
        if (trim($reason) === '') {
            throw ValidationException::withMessages(['reason' => ['Alasan pembatalan (void) nota wajib diisi.']]);
        }

        $authorizer = $this->voidPin->authorize($pin);

        return DB::transaction(function () use ($purchase, $executor, $authorizer, $reason) {
            $locked = Purchase::lockForUpdate()->with(['items', 'shift', 'cashBankAccount'])->findOrFail($purchase->id);

            if ($locked->status === 'void') {
                throw ValidationException::withMessages(['purchase' => ['Nota pembelian sudah berstatus VOID.']]);
            }

            if ($locked->expense_type === 'raw_material_stock') {
                foreach ($locked->items as $item) {
                    $material = RawMaterial::lockForUpdate()->findOrFail($item->raw_material_id);
                    $before = (float) $material->current_stock;
                    $after = round($before - (float) $item->qty, 3);

                    $material->update(['current_stock' => $after]);

                    WarehouseMovement::create([
                        'raw_material_id' => $material->id,
                        'user_id' => $executor->id,
                        'type' => 'stock_out',
                        'reference_type' => 'purchase_void',
                        'reference_id' => $locked->id,
                        'qty' => $item->qty,
                        'stock_before' => $before,
                        'stock_after' => $after,
                        'notes' => "Koreksi stok akibat Void Nota {$locked->purchase_no}: {$reason}",
                    ]);
                }
            }

            $sourceAccount = $locked->cash_bank_account_id
                ? CashBankAccount::lockForUpdate()->findOrFail($locked->cash_bank_account_id)
                : CashBankAccount::lockForUpdate()->where('account_type', 'cash_drawer')->firstOrFail();

            $sourceAccount->current_balance = round((float) $sourceAccount->current_balance + (float) $locked->total_amount, 2);
            $sourceAccount->save();

            if ($locked->funding_source === 'cash_drawer' && $locked->shift && $locked->shift->status === 'open') {
                $locked->shift->expected_cash = round((float) $locked->shift->expected_cash + (float) $locked->total_amount, 2);
                $locked->shift->save();
            }

            $locked->update([
                'status' => 'void',
                'voided_by' => $executor->id,
                'void_authorized_by' => $authorizer->id,
                'void_reason' => trim($reason),
                'voided_at' => now(),
            ]);

            $this->ledger->reversePurchase($locked, $sourceAccount);

            $this->auditLog->record(
                $executor,
                'void_purchase',
                'purchase',
                $locked->id,
                ['status' => 'active', 'total_amount' => $locked->total_amount],
                ['status' => 'void', 'purchase_no' => $locked->purchase_no, 'authorized_by' => $authorizer->name, 'reason' => trim($reason)]
            );

            return $locked->fresh(['items.rawMaterial', 'supplier', 'user']);
        });
    }

    /**
     * Record Stock Out (Bahan Siap Digunakan) by Bar/Kitchen/Cashier staff.
     *
     * @param  array<int, array{raw_material_id: int, qty: float}>  $items
     */
    public function recordStockOut(User $user, array $items, ?string $notes = null): array
    {
        return DB::transaction(function () use ($user, $items, $notes) {
            if (empty($items)) {
                throw ValidationException::withMessages(['items' => ['Minimal pilih 1 bahan baku untuk Stock Out.']]);
            }

            $movements = [];
            foreach ($items as $row) {
                $qty = round((float) ($row['qty'] ?? 0), 3);
                if ($qty <= 0) {
                    throw ValidationException::withMessages(['items' => ['Kuantitas Stock Out harus lebih dari 0.']]);
                }

                $material = RawMaterial::lockForUpdate()->findOrFail($row['raw_material_id']);
                $before = (float) $material->current_stock;
                if ($qty > $before) {
                    throw ValidationException::withMessages([
                        'items' => ["Stok {$material->name} tidak mencukupi (tersedia: {$before} {$material->unit})."],
                    ]);
                }

                $after = round($before - $qty, 3);
                $material->update(['current_stock' => $after]);

                $movements[] = WarehouseMovement::create([
                    'raw_material_id' => $material->id,
                    'user_id' => $user->id,
                    'type' => 'stock_out',
                    'reference_type' => 'stock_out_manual',
                    'reference_id' => null,
                    'qty' => $qty,
                    'stock_before' => $before,
                    'stock_after' => $after,
                    'notes' => $notes ?: 'Pengambilan bahan siap digunakan (Stock Out)',
                ])->load('rawMaterial');
            }

            return $movements;
        });
    }

    public function createStockOpname(User $user, array $data): StockOpname
    {
        return DB::transaction(function () use ($user, $data) {
            $opnameDate = $data['opname_date'] ?? now()->toDateString();
            $opnameNo = 'OPN-' . Carbon::parse($opnameDate)->format('ymd') . '-' . strtoupper(Str::random(4));

            $opname = StockOpname::create([
                'opname_no' => $opnameNo,
                'opname_date' => $opnameDate,
                'user_id' => $user->id,
                'status' => 'draft',
                'total_variance_value' => 0,
                'notes' => $data['notes'] ?? null,
            ]);

            $inputItems = collect($data['items'] ?? [])->keyBy('raw_material_id');
            $materials = RawMaterial::orderBy('name')->get();
            $totalVarianceValue = 0.0;

            foreach ($materials as $material) {
                $systemStock = (float) $material->current_stock;
                $physicalStock = $inputItems->has($material->id)
                    ? round((float) $inputItems->get($material->id)['physical_stock'], 3)
                    : $systemStock;

                $varianceQty = round($physicalStock - $systemStock, 3);
                $unitCost = (float) $material->last_buy_price;
                $varianceValue = round($varianceQty * $unitCost, 2);
                $totalVarianceValue += $varianceValue;

                $opname->items()->create([
                    'raw_material_id' => $material->id,
                    'system_stock' => $systemStock,
                    'physical_stock' => $physicalStock,
                    'variance_qty' => $varianceQty,
                    'unit_cost' => $unitCost,
                    'variance_value' => $varianceValue,
                ]);
            }

            $opname->update(['total_variance_value' => round($totalVarianceValue, 2)]);

            return $opname->load(['items.rawMaterial', 'user']);
        });
    }

    public function updateStockOpname(StockOpname $opname, array $data): StockOpname
    {
        return DB::transaction(function () use ($opname, $data) {
            $locked = StockOpname::lockForUpdate()->with('items.rawMaterial')->findOrFail($opname->id);
            if ($locked->status === 'approved') {
                throw ValidationException::withMessages(['opname' => ['Sesi Stok Opname sudah disahkan dan tidak dapat diubah.']]);
            }

            $inputItems = collect($data['items'] ?? [])->keyBy('raw_material_id');
            $totalVarianceValue = 0.0;

            foreach ($locked->items as $item) {
                if ($inputItems->has($item->raw_material_id)) {
                    $physicalStock = round((float) $inputItems->get($item->raw_material_id)['physical_stock'], 3);
                    $varianceQty = round($physicalStock - (float) $item->system_stock, 3);
                    $varianceValue = round($varianceQty * (float) $item->unit_cost, 2);

                    $item->update([
                        'physical_stock' => $physicalStock,
                        'variance_qty' => $varianceQty,
                        'variance_value' => $varianceValue,
                    ]);
                }
                $totalVarianceValue += (float) $item->variance_value;
            }

            $locked->update([
                'notes' => $data['notes'] ?? $locked->notes,
                'total_variance_value' => round($totalVarianceValue, 2),
            ]);

            return $locked->fresh(['items.rawMaterial', 'user']);
        });
    }

    public function approveStockOpname(StockOpname $opname, User $approver): StockOpname
    {
        return DB::transaction(function () use ($opname, $approver) {
            $locked = StockOpname::lockForUpdate()->with('items.rawMaterial')->findOrFail($opname->id);
            if ($locked->status === 'approved') {
                return $locked;
            }

            if ($locked->user_id === $approver->id && ! $approver->hasRole(User::ROLE_SUPERADMIN, User::ROLE_OWNER)) {
                throw ValidationException::withMessages([
                    'opname' => ['Pembuat draft Stok Opname tidak dapat mengesahkan opname buatannya sendiri (Segregation of Duties).'],
                ]);
            }

            $totalVarianceValue = 0.0;

            foreach ($locked->items as $item) {
                $material = RawMaterial::lockForUpdate()->findOrFail($item->raw_material_id);
                $before = (float) $material->current_stock;
                $physical = (float) $item->physical_stock;
                $varianceQty = round($physical - $before, 3);
                $unitCost = (float) $item->unit_cost;
                $varianceValue = round($varianceQty * $unitCost, 2);

                $item->update([
                    'system_stock' => $before,
                    'variance_qty' => $varianceQty,
                    'variance_value' => $varianceValue,
                ]);

                $material->update(['current_stock' => $physical]);

                WarehouseMovement::create([
                    'raw_material_id' => $material->id,
                    'user_id' => $approver->id,
                    'type' => 'stock_opname',
                    'reference_type' => 'stock_opname',
                    'reference_id' => $locked->id,
                    'qty' => $varianceQty,
                    'stock_before' => $before,
                    'stock_after' => $physical,
                    'notes' => "Stok Opname {$locked->opname_no} (Sistem: {$before} -> Fisik: {$physical})",
                ]);

                $totalVarianceValue += $varianceValue;
            }

            $locked->update([
                'status' => 'approved',
                'total_variance_value' => round($totalVarianceValue, 2),
                'approved_by' => $approver->id,
                'approved_at' => now(),
            ]);

            $this->ledger->recordStockOpnameAdjustment($locked);

            $this->auditLog->record(
                $approver,
                'approve_stock_opname',
                'stock_opname',
                $locked->id,
                ['status' => 'draft'],
                ['status' => 'approved', 'opname_no' => $locked->opname_no, 'total_variance_value' => round($totalVarianceValue, 2)]
            );

            return $locked->fresh(['items.rawMaterial', 'user', 'approvedByUser']);
        });
    }

    public function updatePurchase(Purchase $purchase, User $user, array $data): Purchase
    {
        return DB::transaction(function () use ($purchase, $user, $data) {
            $locked = Purchase::lockForUpdate()->with(['items', 'shift', 'cashBankAccount'])->findOrFail($purchase->id);
            if ($locked->status === 'void') {
                throw ValidationException::withMessages(['purchase' => ['Nota berstatus VOID tidak dapat diubah.']]);
            }

            if ($locked->funding_source === 'cash_drawer' && $locked->shift && $locked->shift->status === 'closed') {
                throw ValidationException::withMessages([
                    'purchase' => ['Nota pembelian Kas Laci dari shift yang sudah tutup tidak dapat diubah agar rekonsiliasi shift tidak rusak.'],
                ]);
            }

            if ($locked->expense_type === 'raw_material_stock') {
                foreach ($locked->items as $oldItem) {
                    $material = RawMaterial::lockForUpdate()->findOrFail($oldItem->raw_material_id);
                    $material->update(['current_stock' => round((float) $material->current_stock - (float) $oldItem->qty, 3)]);
                }
                WarehouseMovement::where('reference_type', 'purchase')
                    ->where('reference_id', $locked->id)
                    ->delete();
                $locked->items()->delete();
            }

            $oldAccount = $locked->cash_bank_account_id
                ? CashBankAccount::lockForUpdate()->findOrFail($locked->cash_bank_account_id)
                : CashBankAccount::lockForUpdate()->where('account_type', 'cash_drawer')->firstOrFail();
            $oldAccount->current_balance = round((float) $oldAccount->current_balance + (float) $locked->total_amount, 2);
            $oldAccount->save();

            if ($locked->funding_source === 'cash_drawer' && $locked->shift && $locked->shift->status === 'open') {
                $lockedShift = Shift::lockForUpdate()->find($locked->shift_id);
                if ($lockedShift && $lockedShift->status === 'open') {
                    $lockedShift->expected_cash = round((float) $lockedShift->expected_cash + (float) $locked->total_amount, 2);
                    $lockedShift->save();
                }
            }

            LedgerEntry::where('source_type', 'purchase')
                ->where('source_id', $locked->id)
                ->delete();

            $expenseType = $data['expense_type'] ?? $locked->expense_type;
            $fundingSource = $data['funding_source'] ?? $locked->funding_source;
            $purchaseDate = isset($data['purchase_date']) ? Carbon::parse($data['purchase_date'])->setTimezone(config('app.timezone')) : $locked->purchase_date;

            $activeShift = null;
            if ($fundingSource === 'cash_drawer') {
                $activeShift = ($locked->shift && $locked->shift->status === 'open')
                    ? Shift::lockForUpdate()->find($locked->shift_id)
                    : Shift::lockForUpdate()->where('status', 'open')->latest('opened_at')->first();
                $sourceAccount = CashBankAccount::lockForUpdate()
                    ->where('account_type', 'cash_drawer')
                    ->where('is_active', true)
                    ->firstOrFail();
            } else {
                $accountId = $data['cash_bank_account_id']
                    ?? ($locked->funding_source === 'central_transfer' ? $locked->cash_bank_account_id : null);
                if ($accountId) {
                    $sourceAccount = CashBankAccount::lockForUpdate()->findOrFail($accountId);
                    if (! $sourceAccount->is_active) {
                        throw ValidationException::withMessages([
                            'cash_bank_account_id' => ['Rekening kas/bank sumber dana sedang tidak aktif.'],
                        ]);
                    }
                    if ($sourceAccount->account_type === 'cash_drawer') {
                        throw ValidationException::withMessages([
                            'cash_bank_account_id' => ['Sumber dana Transfer/Kas Pusat tidak boleh menunjuk akun Laci Kasir.'],
                        ]);
                    }
                } else {
                    $sourceAccount = CashBankAccount::lockForUpdate()->where('account_type', 'central_cash')->where('is_active', true)->orderBy('id')->first()
                        ?? CashBankAccount::lockForUpdate()->where('account_type', 'bank_account')->where('is_active', true)->orderBy('id')->firstOrFail();
                }
            }

            $preparedItems = [];
            $totalAmount = 0.0;

            if ($expenseType === 'raw_material_stock') {
                $items = $data['items'] ?? [];
                if (empty($items)) {
                    throw ValidationException::withMessages(['items' => ['Daftar bahan baku pembelian wajib diisi.']]);
                }
                foreach ($items as $item) {
                    $qty = round((float) $item['qty'], 3);
                    if ($qty <= 0) {
                        throw ValidationException::withMessages(['items' => ['Kuantitas pembelian harus lebih dari 0.']]);
                    }
                    $hasSubtotal = array_key_exists('subtotal', $item) && $item['subtotal'] !== null && $item['subtotal'] !== '';
                    if ($hasSubtotal) {
                        $subtotal = round((float) $item['subtotal'], 2);
                        if ($subtotal < 0) {
                            throw ValidationException::withMessages(['items' => ['Harga beli tidak boleh negatif.']]);
                        }
                        $unitCost = round($subtotal / $qty, 4);
                    } else {
                        $unitCost = round((float) ($item['unit_cost'] ?? 0), 4);
                        if ($unitCost < 0) {
                            throw ValidationException::withMessages(['items' => ['Harga satuan tidak boleh negatif.']]);
                        }
                        $subtotal = round($qty * $unitCost, 2);
                    }
                    $totalAmount += $subtotal;
                    $preparedItems[] = [
                        'raw_material_id' => $item['raw_material_id'],
                        'qty' => $qty,
                        'unit_cost' => $unitCost,
                        'subtotal' => $subtotal,
                    ];
                }
            } else {
                $totalAmount = round((float) ($data['total_amount'] ?? 0), 2);
                if ($totalAmount <= 0) {
                    throw ValidationException::withMessages(['total_amount' => ['Nominal pengeluaran operasional harus lebih dari 0.']]);
                }
            }

            $locked->update([
                'purchase_date' => $purchaseDate,
                'supplier_id' => $data['supplier_id'] ?? null,
                'shift_id' => $activeShift?->id,
                'cash_bank_account_id' => $sourceAccount->id,
                'expense_type' => $expenseType,
                'expense_notes' => $data['expense_notes'] ?? null,
                'funding_source' => $fundingSource,
                'total_amount' => $totalAmount,
            ]);

            if ($expenseType === 'raw_material_stock') {
                foreach ($preparedItems as $item) {
                    $locked->items()->create($item);

                    $material = RawMaterial::lockForUpdate()->findOrFail($item['raw_material_id']);
                    $before = (float) $material->current_stock;
                    $after = round($before + $item['qty'], 3);

                    $material->update([
                        'current_stock' => $after,
                        'last_buy_price' => $item['unit_cost'],
                    ]);

                    WarehouseMovement::create([
                        'raw_material_id' => $material->id,
                        'user_id' => $user->id,
                        'type' => 'stock_in',
                        'reference_type' => 'purchase',
                        'reference_id' => $locked->id,
                        'qty' => $item['qty'],
                        'stock_before' => $before,
                        'stock_after' => $after,
                        'notes' => "Stock In Pembelian {$locked->purchase_no} (Diperbarui)",
                    ]);
                }
            }

            $sourceAccount->current_balance = round((float) $sourceAccount->current_balance - $totalAmount, 2);
            $sourceAccount->save();

            if ($fundingSource === 'cash_drawer' && $activeShift && $activeShift->status === 'open') {
                $activeShift->expected_cash = round((float) $activeShift->expected_cash - $totalAmount, 2);
                $activeShift->save();
            }

            $this->ledger->recordPurchase($locked, $sourceAccount);

            $this->auditLog->record(
                $user,
                'update_purchase',
                'purchase',
                $locked->id,
                null,
                ['purchase_no' => $locked->purchase_no, 'total_amount' => $totalAmount]
            );

            return $locked->fresh(['items.rawMaterial', 'supplier', 'user', 'cashBankAccount']);
        });
    }

    public function deletePurchase(Purchase $purchase, User $user): void
    {
        DB::transaction(function () use ($purchase, $user) {
            $locked = Purchase::lockForUpdate()->with(['items', 'shift', 'cashBankAccount'])->findOrFail($purchase->id);

            if ($locked->status === 'void') {
                throw ValidationException::withMessages([
                    'purchase' => ['Nota yang sudah di-VOID tidak dapat dihapus permanen demi menjaga jejak audit.'],
                ]);
            }

            $oldSnapshot = [
                'purchase_no' => $locked->purchase_no,
                'expense_type' => $locked->expense_type,
                'funding_source' => $locked->funding_source,
                'cash_bank_account_id' => $locked->cash_bank_account_id,
                'total_amount' => (float) $locked->total_amount,
                'status' => $locked->status,
                'items' => $locked->items->map(fn ($i) => [
                    'raw_material_id' => $i->raw_material_id,
                    'qty' => (float) $i->qty,
                    'unit_cost' => (float) $i->unit_cost,
                ])->values()->all(),
            ];

            if ($locked->status === 'active') {
                if ($locked->expense_type === 'raw_material_stock') {
                    foreach ($locked->items as $item) {
                        $material = RawMaterial::lockForUpdate()->findOrFail($item->raw_material_id);
                        $material->update(['current_stock' => round((float) $material->current_stock - (float) $item->qty, 3)]);
                    }
                }

                $sourceAccount = $locked->cash_bank_account_id
                    ? CashBankAccount::lockForUpdate()->findOrFail($locked->cash_bank_account_id)
                    : CashBankAccount::lockForUpdate()->where('account_type', 'cash_drawer')->firstOrFail();

                $sourceAccount->current_balance = round((float) $sourceAccount->current_balance + (float) $locked->total_amount, 2);
                $sourceAccount->save();

                if ($locked->funding_source === 'cash_drawer' && $locked->shift && $locked->shift->status === 'open') {
                    $locked->shift->expected_cash = round((float) $locked->shift->expected_cash + (float) $locked->total_amount, 2);
                    $locked->shift->save();
                }
            }

            WarehouseMovement::whereIn('reference_type', ['purchase', 'purchase_void'])
                ->where('reference_id', $locked->id)
                ->delete();

            LedgerEntry::whereIn('source_type', ['purchase', 'purchase_void'])
                ->where('source_id', $locked->id)
                ->delete();

            $purchaseId = $locked->id;
            $locked->items()->delete();
            $locked->delete();

            $this->auditLog->record(
                $user,
                'delete_purchase',
                'purchase',
                $purchaseId,
                $oldSnapshot,
                null
            );
        });
    }

    public function updateStockOutMovement(WarehouseMovement $movement, array $data): WarehouseMovement
    {
        return DB::transaction(function () use ($movement, $data) {
            $mv = WarehouseMovement::lockForUpdate()->findOrFail($movement->id);
            if ($mv->type !== 'stock_out' || $mv->reference_type !== 'stock_out_manual') {
                throw ValidationException::withMessages(['movement' => ['Hanya mutasi Stock Out manual yang dapat diubah.']]);
            }

            $material = RawMaterial::lockForUpdate()->findOrFail($mv->raw_material_id);
            $restored = round((float) $material->current_stock + (float) $mv->qty, 3);
            $newQty = round((float) ($data['qty'] ?? $mv->qty), 3);

            if ($newQty <= 0) {
                throw ValidationException::withMessages(['qty' => ['Kuantitas Stock Out harus lebih dari 0.']]);
            }
            if ($newQty > $restored) {
                throw ValidationException::withMessages([
                    'qty' => ["Stok {$material->name} tidak mencukupi (maksimal tersedia: {$restored} {$material->unit})."],
                ]);
            }

            $newAfter = round($restored - $newQty, 3);
            $material->update(['current_stock' => $newAfter]);

            $mv->update([
                'qty' => $newQty,
                'stock_before' => $restored,
                'stock_after' => $newAfter,
                'notes' => $data['notes'] ?? $mv->notes,
            ]);

            return $mv->fresh(['rawMaterial', 'user']);
        });
    }

    public function deleteStockOutMovement(WarehouseMovement $movement): void
    {
        DB::transaction(function () use ($movement) {
            $mv = WarehouseMovement::lockForUpdate()->findOrFail($movement->id);
            if ($mv->type !== 'stock_out' || $mv->reference_type !== 'stock_out_manual') {
                throw ValidationException::withMessages(['movement' => ['Hanya mutasi Stock Out manual yang dapat dihapus.']]);
            }

            $material = RawMaterial::lockForUpdate()->findOrFail($mv->raw_material_id);
            $material->update([
                'current_stock' => round((float) $material->current_stock + (float) $mv->qty, 3),
            ]);

            $mv->delete();
        });
    }

    public function deleteStockOpname(StockOpname $opname): void
    {
        DB::transaction(function () use ($opname) {
            $locked = StockOpname::lockForUpdate()->findOrFail($opname->id);
            if ($locked->status === 'approved') {
                throw ValidationException::withMessages(['opname' => ['Sesi Stok Opname yang sudah disahkan tidak dapat dihapus.']]);
            }
            $locked->items()->delete();
            $locked->delete();
        });
    }

    /**
     * Record opening stock for one or more raw materials.
     * Adds +qty to current_stock, logs warehouse_movements (type = opening_stock),
     * and posts Debit 1201 Persediaan / Credit 3101 Modal Pemilik without touching cash/bank or P&L.
     *
     * @param  array<int, array{raw_material_id: int, qty: float, unit_cost?: float|null}>  $items
     */
    public function recordOpeningStock(User $actor, array $items, ?string $notes = null, ?string $openingDate = null): array
    {
        return DB::transaction(function () use ($actor, $items, $notes, $openingDate) {
            $entryDate = $openingDate
                ? Carbon::parse($openingDate, config('app.timezone'))->setTimeFrom(now())
                : now();
            $referenceNo = 'OPEN-' . $entryDate->format('Ymd') . '-' . strtoupper(Str::random(4));

            $movements = [];
            $totalValue = 0.0;
            $summaryItems = [];

            foreach ($items as $item) {
                $material = RawMaterial::lockForUpdate()->findOrFail($item['raw_material_id']);
                $qty = round((float) $item['qty'], 3);
                if ($qty <= 0) {
                    throw ValidationException::withMessages([
                        'items' => ["Kuantitas stok awal untuk {$material->name} harus lebih dari 0."],
                    ]);
                }

                $unitCost = array_key_exists('unit_cost', $item) && $item['unit_cost'] !== null && $item['unit_cost'] !== ''
                    ? round(max(0.0, (float) $item['unit_cost']), 4)
                    : ((float) $material->last_buy_price > 0 ? (float) $material->last_buy_price : (float) $material->standard_cost);

                $lineValue = round($qty * $unitCost, 2);
                $totalValue = round($totalValue + $lineValue, 2);

                $before = (float) $material->current_stock;
                $after = round($before + $qty, 3);

                $updates = ['current_stock' => $after];
                if ((float) $material->last_buy_price <= 0 && $unitCost > 0) {
                    $updates['last_buy_price'] = $unitCost;
                }
                $material->update($updates);

                $movementNote = "[{$referenceNo}] Stok Awal"
                    . ($unitCost > 0 ? ' @ Rp ' . number_format($unitCost, 2, ',', '.') : '')
                    . ($notes ? " — {$notes}" : '');

                $movement = WarehouseMovement::create([
                    'raw_material_id' => $material->id,
                    'user_id' => $actor->id,
                    'type' => 'opening_stock',
                    'reference_type' => 'opening_stock',
                    'reference_id' => null,
                    'qty' => $qty,
                    'stock_before' => $before,
                    'stock_after' => $after,
                    'notes' => $movementNote,
                ]);
                if ($openingDate) {
                    $movement->forceFill(['created_at' => $entryDate, 'updated_at' => $entryDate])->save();
                }

                $movements[] = $movement->load(['rawMaterial', 'user']);
                $summaryItems[] = [
                    'raw_material_id' => $material->id,
                    'code' => $material->code,
                    'name' => $material->name,
                    'qty' => $qty,
                    'unit' => $material->unit,
                    'unit_cost' => $unitCost,
                    'line_value' => $lineValue,
                ];
            }

            if ($totalValue > 0) {
                $this->ledger->recordOpeningStock($referenceNo, $totalValue, $entryDate, $notes);
            }

            $this->auditLog->record(
                $actor,
                'opening_stock_recorded',
                'warehouse_opening_stock',
                null,
                null,
                [
                    'reference_no' => $referenceNo,
                    'total_value' => $totalValue,
                    'items_count' => count($movements),
                    'items' => $summaryItems,
                    'notes' => $notes,
                ]
            );

            return [
                'reference_no' => $referenceNo,
                'opening_date' => $entryDate->toDateString(),
                'total_value' => $totalValue,
                'items_count' => count($movements),
                'movements' => $movements,
            ];
        });
    }
}
