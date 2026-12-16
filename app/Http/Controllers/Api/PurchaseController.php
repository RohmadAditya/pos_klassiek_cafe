<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\Purchase;
use App\Services\InventoryService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PurchaseController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $query = Purchase::with(['items.rawMaterial', 'supplier', 'user', 'cashBankAccount', 'voidAuthorizedByUser'])
            ->latest('purchase_date');

        if ($type = $request->query('expense_type')) {
            if ($type !== 'all') {
                $query->where('expense_type', $type);
            }
        }

        if ($status = $request->query('status')) {
            if ($status !== 'all') {
                $query->where('status', $status);
            }
        }

        return response()->json([
            'purchases' => $query->limit(100)->get(),
            'accounts' => CashBankAccount::where('is_active', true)->orderBy('id')->get(),
        ]);
    }

    public function store(Request $request, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['nullable', 'string', 'max:64'],
            'purchase_no' => ['nullable', 'string', 'max:64'],
            'purchase_date' => ['nullable', 'date'],
            'supplier_id' => ['nullable', 'integer', 'exists:suppliers,id'],
            'shift_id' => ['nullable', 'integer', 'exists:shifts,id'],
            'expense_type' => ['required', 'in:raw_material_stock,operational_petty_cash'],
            'expense_notes' => ['nullable', 'string', 'max:500'],
            'funding_source' => ['required', 'in:cash_drawer,central_transfer'],
            'cash_bank_account_id' => ['nullable', 'integer', 'exists:cash_bank_accounts,id'],
            'total_amount' => ['nullable', 'numeric', 'min:0'],
            'items' => ['required_if:expense_type,raw_material_stock', 'array'],
            'items.*.raw_material_id' => ['required_with:items', 'integer', 'exists:raw_materials,id'],
            'items.*.qty' => ['required_with:items', 'numeric', 'gt:0'],
            'items.*.unit_cost' => ['required_with:items', 'numeric', 'min:0'],
        ]);

        $purchase = $inventory->createPurchase($request->user(), $validated);

        return response()->json([
            'message' => "Nota {$purchase->purchase_no} berhasil disimpan.",
            'purchase' => $purchase,
        ], 201);
    }

    public function void(Request $request, Purchase $purchase, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'pin' => ['required', 'string', 'min:4', 'max:6'],
            'reason' => ['required', 'string', 'min:3', 'max:500'],
        ]);

        $voided = $inventory->voidPurchase($purchase, $request->user(), $validated['pin'], $validated['reason']);

        return response()->json([
            'message' => "Nota {$voided->purchase_no} berhasil di-VOID.",
            'purchase' => $voided,
        ]);
    }

    public function update(Request $request, Purchase $purchase, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'purchase_date' => ['nullable', 'date'],
            'supplier_id' => ['nullable', 'integer', 'exists:suppliers,id'],
            'expense_type' => ['required', 'in:raw_material_stock,operational_petty_cash'],
            'expense_notes' => ['nullable', 'string', 'max:500'],
            'funding_source' => ['required', 'in:cash_drawer,central_transfer'],
            'cash_bank_account_id' => ['nullable', 'integer', 'exists:cash_bank_accounts,id'],
            'total_amount' => ['nullable', 'numeric', 'min:0'],
            'items' => ['required_if:expense_type,raw_material_stock', 'array'],
            'items.*.raw_material_id' => ['required_with:items', 'integer', 'exists:raw_materials,id'],
            'items.*.qty' => ['required_with:items', 'numeric', 'gt:0'],
            'items.*.unit_cost' => ['required_with:items', 'numeric', 'min:0'],
        ]);

        $updated = $inventory->updatePurchase($purchase, $request->user(), $validated);

        return response()->json([
            'message' => "Nota {$updated->purchase_no} berhasil diperbarui.",
            'purchase' => $updated,
        ]);
    }

    public function destroy(Request $request, Purchase $purchase, InventoryService $inventory): JsonResponse
    {
        $purNo = $purchase->purchase_no;
        $inventory->deletePurchase($purchase, $request->user());

        return response()->json([
            'message' => "Nota {$purNo} berhasil dihapus.",
        ]);
    }
}
