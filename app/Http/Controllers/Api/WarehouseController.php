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
        $materials = RawMaterial::orderBy('name')->get()->map(fn (RawMaterial $m) => [
            'id' => $m->id,
            'code' => $m->code,
            'name' => $m->name,
            'unit' => $m->unit,
            'current_stock' => (float) $m->current_stock,
            'min_stock' => (float) $m->min_stock,
            'last_buy_price' => (float) $m->last_buy_price,
            'asset_value' => round((float) $m->current_stock * (float) $m->last_buy_price, 2),
            'status' => $m->stockStatus(),
        ]);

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

        $canSeeAssetValue = $request->user()->hasPermission('warehouse_movements.read', 'purchases_stock_in.read', 'reports.read');

        return response()->json([
            'raw_materials' => $materials,
            'total_asset_value' => $canSeeAssetValue ? round((float) $materials->sum('asset_value'), 2) : null,
            'movements' => $movementsQuery->limit($movementsLimit)->get(),
        ]);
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
