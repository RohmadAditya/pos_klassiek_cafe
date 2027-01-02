<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\RawMaterial;
use App\Models\StockOpname;
use App\Models\User;
use App\Models\WarehouseMovement;
use App\Services\InventoryService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class WarehouseController extends Controller
{
    public function overview(Request $request): JsonResponse
    {
        $user = $request->user();
        $canSeeHppCost = $user->canSeeHpp() || $user->hasPermission('special.manage_recipes');
        $canSeeAssetValue = $canSeeHppCost || $user->hasPermission('warehouse_movements.read', 'purchases_stock_in.read', 'reports.read');
        $canSeeMovements = $user->hasPermission('warehouse_movements.read');

        $materials = RawMaterial::withCount('movements')->orderBy('name')->get()->map(function (RawMaterial $m) use ($canSeeHppCost, $canSeeAssetValue) {
            return [
                'id' => $m->id,
                'code' => $m->code,
                'name' => $m->name,
                'unit' => $m->unit,
                'current_stock' => (float) $m->current_stock,
                'min_stock' => (float) $m->min_stock,
                'last_buy_price' => $canSeeAssetValue ? (float) $m->last_buy_price : null,
                'standard_cost' => $canSeeHppCost ? (float) $m->standard_cost : null,
                'asset_value' => $canSeeAssetValue ? round((float) $m->current_stock * (float) $m->last_buy_price, 2) : null,
                'has_movements' => (int) ($m->movements_count ?? 0) > 0,
                'status' => $m->stockStatus(),
            ];
        });

        $movements = collect();
        if ($canSeeMovements) {
            $movementsQuery = WarehouseMovement::with(['rawMaterial', 'user'])->latest('id');
            if ($materialId = $request->query('raw_material_id')) {
                $movementsQuery->where('raw_material_id', $materialId);
            }
            if ($movementType = $request->query('movement_type')) {
                if ($movementType !== 'all') {
                    $movementsQuery->where('type', $movementType);
                }
            }
            $movementsLimit = max(10, min(500, (int) $request->query('movements_limit', 100)));
            $movements = $movementsQuery->limit($movementsLimit)->get();
        }

        return response()->json([
            'raw_materials' => $materials,
            'total_asset_value' => $canSeeAssetValue ? round((float) $materials->sum('asset_value'), 2) : null,
            'movements' => $movements,
        ]);
    }

    public function movements(Request $request): JsonResponse
    {
        $perPage = max(10, min(100, (int) $request->query('per_page', 30)));
        $query = WarehouseMovement::with(['rawMaterial', 'user'])->latest('created_at')->latest('id');

        if ($materialId = $request->query('raw_material_id')) {
            if ($materialId !== 'all') {
                $query->where('raw_material_id', (int) $materialId);
            }
        }

        if ($type = $request->query('type')) {
            if ($type !== 'all') {
                $query->where('type', $type);
            }
        }

        if ($startDate = $request->query('start_date')) {
            $start = \Carbon\Carbon::parse($startDate, config('app.timezone'))->startOfDay();
            $query->where('created_at', '>=', $start);
        }

        if ($endDate = $request->query('end_date')) {
            $end = \Carbon\Carbon::parse($endDate, config('app.timezone'))->endOfDay();
            $query->where('created_at', '<=', $end);
        }

        if ($search = trim((string) $request->query('search', ''))) {
            $query->where(function ($q) use ($search) {
                $q->where('notes', 'like', "%{$search}%")
                    ->orWhere('reference_type', 'like', "%{$search}%")
                    ->orWhereHas('rawMaterial', fn ($mq) => $mq->where('name', 'like', "%{$search}%")->orWhere('code', 'like', "%{$search}%"))
                    ->orWhereHas('user', fn ($uq) => $uq->where('name', 'like', "%{$search}%"));
            });
        }

        $paginator = $query->paginate($perPage);

        return response()->json([
            'movements' => collect($paginator->items())->values(),
            'pagination' => [
                'current_page' => $paginator->currentPage(),
                'last_page' => $paginator->lastPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'from' => $paginator->firstItem() ?? 0,
                'to' => $paginator->lastItem() ?? 0,
            ],
            'raw_materials' => RawMaterial::orderBy('name')->get(['id', 'code', 'name', 'unit']),
        ]);
    }

    public function openingStock(Request $request, InventoryService $inventory): JsonResponse
    {
        if (! in_array($request->user()->role, [User::ROLE_OWNER, User::ROLE_SUPERADMIN], true)) {
            return response()->json(['message' => 'Hanya Owner atau Superadmin yang berwenang mencatat Stok Awal.'], 403);
        }

        $validated = $request->validate([
            'opening_date' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.raw_material_id' => ['required', 'integer', 'exists:raw_materials,id'],
            'items.*.qty' => ['required', 'numeric', 'gt:0'],
            'items.*.unit_cost' => ['nullable', 'numeric', 'min:0'],
        ]);

        $result = $inventory->recordOpeningStock(
            $request->user(),
            $validated['items'],
            $validated['notes'] ?? null,
            $validated['opening_date'] ?? null
        );

        return response()->json([
            'message' => "Stok Awal {$result['reference_no']} berhasil dicatat ({$result['items_count']} bahan baku).",
            'opening_stock' => $result,
        ], 201);
    }

    public function stockOut(Request $request, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.raw_material_id' => ['required', 'integer', 'exists:raw_materials,id'],
            'items.*.qty' => ['required', 'numeric', 'gt:0'],
        ]);

        $movements = $inventory->recordStockOut($request->user(), $validated['items'], $validated['notes'] ?? null);

        return response()->json([
            'message' => 'Stock Out (Bahan Siap Digunakan) berhasil dicatat.',
            'movements' => $movements,
        ], 201);
    }

    public function opnames(): JsonResponse
    {
        $opnames = StockOpname::with(['items.rawMaterial', 'user', 'approvedByUser'])
            ->latest('id')
            ->limit(30)
            ->get();

        return response()->json([
            'opnames' => $opnames,
        ]);
    }

    public function createOpname(Request $request, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'opname_date' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['nullable', 'array'],
            'items.*.raw_material_id' => ['required_with:items', 'integer', 'exists:raw_materials,id'],
            'items.*.physical_stock' => ['required_with:items', 'numeric', 'min:0'],
        ]);

        $opname = $inventory->createStockOpname($request->user(), $validated);

        return response()->json([
            'message' => "Sesi Stok Opname {$opname->opname_no} dibuat.",
            'opname' => $opname,
        ], 201);
    }

    public function updateOpname(Request $request, StockOpname $opname, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.raw_material_id' => ['required', 'integer', 'exists:raw_materials,id'],
            'items.*.physical_stock' => ['required', 'numeric', 'min:0'],
        ]);

        $updated = $inventory->updateStockOpname($opname, $validated);

        return response()->json([
            'message' => "Data Stok Opname {$updated->opname_no} diperbarui.",
            'opname' => $updated,
        ]);
    }

    public function approveOpname(Request $request, StockOpname $opname, InventoryService $inventory): JsonResponse
    {
        $approved = $inventory->approveStockOpname($opname, $request->user());

        return response()->json([
            'message' => "Stok Opname {$approved->opname_no} berhasil disahkan.",
            'opname' => $approved,
        ]);
    }

    public function updateStockOut(Request $request, WarehouseMovement $movement, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'qty' => ['required', 'numeric', 'gt:0'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $updated = $inventory->updateStockOutMovement($movement, $validated);

        return response()->json([
            'message' => 'Data Stock Out berhasil diperbarui.',
            'movement' => $updated,
        ]);
    }

    public function destroyStockOut(WarehouseMovement $movement, InventoryService $inventory): JsonResponse
    {
        $inventory->deleteStockOutMovement($movement);

        return response()->json([
            'message' => 'Data Stock Out berhasil dihapus dan stok bahan dikembalikan.',
        ]);
    }

    public function destroyOpname(StockOpname $opname, InventoryService $inventory): JsonResponse
    {
        $opnameNo = $opname->opname_no;
        $inventory->deleteStockOpname($opname);

        return response()->json([
            'message' => "Sesi Stok Opname {$opnameNo} berhasil dihapus.",
        ]);
    }
}
