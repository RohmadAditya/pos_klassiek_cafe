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
        $user = $request->user();
        $canStockIn = $user->hasPermission('purchases_stock_in.read');
        $canNonStock = $user->hasPermission('purchases_non_stock.read');

        $query = Purchase::with(['items.rawMaterial', 'supplier', 'user', 'cashBankAccount', 'voidAuthorizedByUser'])
            ->latest('purchase_date');

        if ($canNonStock && ! $canStockIn) {
            $query->where('expense_type', 'operational_petty_cash');
        } elseif ($canStockIn && ! $canNonStock) {
            $query->where('expense_type', 'raw_material_stock');
        } elseif ($type = $request->query('expense_type')) {
            if ($type !== 'all') {
                $query->where('expense_type', $type);
            }
        }

        if ($status = $request->query('status')) {
            if ($status !== 'all') {
                $query->where('status', $status);
            }
        }

        if ($startDate = $request->query('start_date')) {
            $start = \Carbon\Carbon::parse($startDate, config('app.timezone'))->startOfDay();
            $query->where('purchase_date', '>=', $start);
        }

        if ($endDate = $request->query('end_date')) {
            $end = \Carbon\Carbon::parse($endDate, config('app.timezone'))->endOfDay();
            $query->where('purchase_date', '<=', $end);
        }

        if ($search = trim((string) $request->query('search', ''))) {
            $query->where(function ($q) use ($search) {
                $q->where('purchase_no', 'like', "%{$search}%")
                    ->orWhere('expense_notes', 'like', "%{$search}%")
                    ->orWhereHas('supplier', fn ($sq) => $sq->where('name', 'like', "%{$search}%"));
            });
        }

        $accountsQuery = CashBankAccount::where('is_active', true)->orderBy('id');
        if (! $canStockIn && $user->role === 'kasir') {
            $accountsQuery->where('account_type', 'cash_drawer');
        }

        $perPage = max(10, min(500, (int) $request->query('per_page', 100)));
        $paginator = $query->paginate($perPage);

        return response()->json([
            'purchases' => collect($paginator->items())->values(),
            'accounts' => $accountsQuery->get(),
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
            'items.*.subtotal' => ['nullable', 'numeric', 'min:0'],
            'items.*.unit_cost' => ['nullable', 'numeric', 'min:0'],
        ]);

        $user = $request->user();
        $requiredPerm = $validated['expense_type'] === 'raw_material_stock'
            ? 'purchases_stock_in.create'
            : 'purchases_non_stock.create';

        if (! $user->hasPermission($requiredPerm)) {
            return response()->json([
                'message' => $validated['expense_type'] === 'raw_material_stock'
                    ? 'Anda tidak memiliki akses menambah Stock In Bahan Baku.'
                    : 'Anda tidak memiliki akses menambah Operasional Non-Stock.',
            ], 403);
        }

        if ($user->role === 'kasir' && ! $user->hasPermission('purchases_stock_in.create') && $validated['funding_source'] !== 'cash_drawer') {
            return response()->json(['message' => 'Kasir hanya dapat menggunakan sumber dana Kas Laci Kasir.'], 403);
        }

        $purchase = $inventory->createPurchase($user, $validated);

        return response()->json([
            'message' => "Nota {$purchase->purchase_no} berhasil disimpan.",
            'purchase' => $purchase,
        ], 201);
    }

    public function void(Request $request, Purchase $purchase, InventoryService $inventory): JsonResponse
    {
        $requiredPerm = $purchase->expense_type === 'raw_material_stock'
            ? 'purchases_stock_in.delete'
            : 'purchases_non_stock.delete';

        if (! $request->user()->hasPermission($requiredPerm)) {
            return response()->json([
                'message' => $purchase->expense_type === 'raw_material_stock'
                    ? 'Anda tidak memiliki akses melakukan void Stock In Bahan Baku.'
                    : 'Anda tidak memiliki akses melakukan void Operasional Non-Stock.',
            ], 403);
        }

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
        $currentPerm = $purchase->expense_type === 'raw_material_stock'
            ? 'purchases_stock_in.update'
            : 'purchases_non_stock.update';

        if (! $request->user()->hasPermission($currentPerm)) {
            return response()->json(['message' => 'Anda tidak memiliki akses mengubah nota ini.'], 403);
        }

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
            'items.*.subtotal' => ['nullable', 'numeric', 'min:0'],
            'items.*.unit_cost' => ['nullable', 'numeric', 'min:0'],
        ]);

        $targetPerm = $validated['expense_type'] === 'raw_material_stock'
            ? 'purchases_stock_in.update'
            : 'purchases_non_stock.update';

        if (! $request->user()->hasPermission($targetPerm)) {
            return response()->json(['message' => 'Anda tidak memiliki akses mengubah ke tipe nota tersebut.'], 403);
        }

        $user = $request->user();
        if ($user->role === \App\Models\User::ROLE_KASIR && ! $user->hasPermission('purchases_stock_in.update') && $validated['funding_source'] !== 'cash_drawer') {
            return response()->json(['message' => 'Kasir hanya dapat menggunakan sumber dana Kas Laci Kasir.'], 403);
        }

        $updated = $inventory->updatePurchase($purchase, $user, $validated);

        return response()->json([
            'message' => "Nota {$updated->purchase_no} berhasil diperbarui.",
            'purchase' => $updated,
        ]);
    }

    public function destroy(Request $request, Purchase $purchase, InventoryService $inventory): JsonResponse
    {
        $user = $request->user();
        if (! $user->hasRole(\App\Models\User::ROLE_SUPERADMIN, \App\Models\User::ROLE_OWNER)) {
            return response()->json([
                'message' => 'Hapus permanen nota hanya diizinkan untuk Superadmin/Owner. Gunakan fitur Void dengan PIN Otorisasi.',
            ], 403);
        }

        $requiredPerm = $purchase->expense_type === 'raw_material_stock'
            ? 'purchases_stock_in.delete'
            : 'purchases_non_stock.delete';

        if (! $user->hasPermission($requiredPerm)) {
            return response()->json(['message' => 'Anda tidak memiliki akses menghapus nota ini.'], 403);
        }

        if ($purchase->status === 'void') {
            return response()->json([
                'message' => 'Nota yang sudah di-VOID tidak dapat dihapus permanen demi menjaga jejak audit.',
            ], 422);
        }

        $purNo = $purchase->purchase_no;
        $inventory->deletePurchase($purchase, $user);

        return response()->json([
            'message' => "Nota {$purNo} berhasil dihapus.",
        ]);
    }
}
