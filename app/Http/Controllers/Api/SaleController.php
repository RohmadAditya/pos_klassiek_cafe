<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Sale;
use App\Models\Shift;
use App\Services\InventoryService;
use App\Services\PosTransactionService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class SaleController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $canSeeHpp = $request->user()->canSeeHpp();
        $query = Sale::with(['items', 'paymentMethod', 'promo', 'user', 'shift', 'voidedByUser', 'voidAuthorizedByUser'])
            ->latest('created_at');

        if ($search = trim((string) $request->query('search', ''))) {
            $query->where(function ($q) use ($search) {
                $q->where('invoice_no', 'like', "%{$search}%")
                    ->orWhere('customer_name', 'like', "%{$search}%")
                    ->orWhere('customer_whatsapp', 'like', "%{$search}%")
                    ->orWhere('takeaway_channel', 'like', "%{$search}%")
                    ->orWhere('table_no', 'like', "%{$search}%");
            });
        }

        if ($status = $request->query('status')) {
            if ($status !== 'all') {
                $query->where('status', $status);
            }
        }

        if ($shiftId = $request->query('shift_id')) {
            if ($shiftId !== 'all') {
                $query->where('shift_id', $shiftId);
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

        $perPage = max(10, min(500, (int) $request->query('per_page', 100)));
        $paginator = $query->paginate($perPage);
        $sales = collect($paginator->items())->map(fn (Sale $s) => self::formatSale($s, $canSeeHpp))->values();

        return response()->json([
            'sales' => $sales,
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

    public function show(Request $request, Sale $sale): JsonResponse
    {
        $sale->load(['items', 'paymentMethod', 'promo', 'user', 'shift', 'voidedByUser', 'voidAuthorizedByUser']);
        return response()->json([
            'sale' => self::formatSale($sale, $request->user()->canSeeHpp()),
        ]);
    }

    public function store(Request $request, PosTransactionService $pos): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['nullable', 'string', 'max:64'],
            'invoice_no' => ['nullable', 'string', 'max:64'],
            'order_type' => ['required', 'in:dine_in,takeaway'],
            'takeaway_channel' => ['nullable', 'string', 'max:50'],
            'table_no' => ['nullable', 'string', 'max:30'],
            'pax_count' => ['nullable', 'integer', 'min:1', 'max:200'],
            'customer_name' => ['nullable', 'string', 'max:120'],
            'customer_whatsapp' => ['nullable', 'string', 'max:30'],
            'shift_id' => ['nullable', 'integer'],
            'shift_client_uuid' => ['nullable', 'string', 'max:64'],
            'payment_method_id' => ['required', 'integer', 'exists:payment_methods,id'],
            'promo_id' => ['nullable', 'integer'],
            'promo_code' => ['nullable', 'string', 'max:64'],
            'paid_amount' => ['nullable', 'numeric', 'min:0'],
            'tax_amount' => ['nullable', 'numeric', 'min:0'],
            'synced_from_offline' => ['nullable', 'boolean'],
            'created_at' => ['nullable', 'date'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', 'integer', 'exists:products,id'],
            'items.*.qty' => ['required', 'integer', 'min:1'],
            'items.*.temperature' => ['nullable', 'string', 'max:20'],
            'items.*.sugar' => ['nullable', 'string', 'max:30'],
            'items.*.addon_ids' => ['nullable', 'array'],
            'items.*.addon_ids.*' => ['integer'],
            'items.*.note' => ['nullable', 'string', 'max:200'],
        ]);

        $sale = $pos->createSale($request->user(), $validated);
        $warnings = $sale->getAttribute('stock_warnings') ?? [];

        return response()->json([
            'message' => "Transaksi {$sale->invoice_no} berhasil disimpan.",
            'sale' => self::formatSale($sale, $request->user()->canSeeHpp()),
            'stock_warnings' => $warnings,
        ], 201);
    }

    public function syncBatch(Request $request, PosTransactionService $pos, InventoryService $inventory): JsonResponse
    {
        $validated = $request->validate([
            'queue' => ['required', 'array', 'min:1'],
            'queue.*.id' => ['required'],
            'queue.*.action' => ['required', 'in:open_shift,close_shift,create_sale,void_sale,stock_out'],
            'queue.*.payload' => ['required', 'array'],
        ]);

        $user = $request->user();
        $canSeeHpp = $user->canSeeHpp();
        $results = [];

        foreach ($validated['queue'] as $entry) {
            $queueId = $entry['id'];
            $action = $entry['action'];
            $payload = $entry['payload'];

            try {
                if ($action === 'open_shift') {
                    $shift = $pos->openShift($user, $payload);
                    $results[] = ['id' => $queueId, 'status' => 'synced', 'shift_id' => $shift->id];
                } elseif ($action === 'create_sale') {
                    $payload['synced_from_offline'] = true;
                    $sale = $pos->createSale($user, $payload);
                    $results[] = [
                        'id' => $queueId,
                        'status' => 'synced',
                        'sale' => self::formatSale($sale, $canSeeHpp),
                        'stock_warnings' => $sale->getAttribute('stock_warnings') ?? [],
                    ];
                } elseif ($action === 'close_shift') {
                    $shift = ! empty($payload['shift_id'])
                        ? Shift::find($payload['shift_id'])
                        : Shift::where('client_uuid', $payload['shift_client_uuid'] ?? '')->first();

                    if (! $shift) {
                        throw new \RuntimeException('Shift tidak ditemukan saat sinkronisasi tutup shift.');
                    }

                    $closed = $pos->closeShift($shift, $user, $payload);
                    $results[] = ['id' => $queueId, 'status' => 'synced', 'shift_id' => $closed->id];
                } elseif ($action === 'void_sale') {
                    $sale = ! empty($payload['sale_id'])
                        ? Sale::find($payload['sale_id'])
                        : Sale::where('client_uuid', $payload['sale_client_uuid'] ?? '')->first();

                    if ($sale && $sale->status !== 'void') {
                        $restoreStock = array_key_exists('restore_stock', $payload) ? (bool) $payload['restore_stock'] : true;
                        $pos->voidSale($sale, $user, (string) ($payload['pin'] ?? ''), (string) ($payload['reason'] ?? 'Void offline'), $restoreStock);
                    }
                    $results[] = ['id' => $queueId, 'status' => 'synced'];
                } elseif ($action === 'stock_out') {
                    $inventory->recordStockOut($user, $payload['items'] ?? [], $payload['notes'] ?? null);
                    $results[] = ['id' => $queueId, 'status' => 'synced'];
                }
            } catch (\Throwable $e) {
                $results[] = [
                    'id' => $queueId,
                    'status' => 'error',
                    'message' => $e->getMessage(),
                ];
            }
        }

        return response()->json([
            'results' => $results,
            'synced_count' => collect($results)->where('status', 'synced')->count(),
        ]);
    }

    public function void(Request $request, Sale $sale, PosTransactionService $pos): JsonResponse
    {
        $validated = $request->validate([
            'pin' => ['required', 'string', 'min:4', 'max:6'],
            'reason' => ['required', 'string', 'min:3', 'max:500'],
            'restore_stock' => ['nullable', 'boolean'],
        ]);

        $restoreStock = array_key_exists('restore_stock', $validated) ? (bool) $validated['restore_stock'] : true;
        $voided = $pos->voidSale($sale, $request->user(), $validated['pin'], $validated['reason'], $restoreStock);

        return response()->json([
            'message' => "Transaksi {$voided->invoice_no} berhasil di-VOID." . ($restoreStock ? ' Stok bahan baku dikembalikan.' : ' Stok tidak dikembalikan (waste).'),
            'sale' => self::formatSale($voided, $request->user()->canSeeHpp()),
        ]);
    }

    public static function formatSale(Sale $sale, bool $canSeeHpp): array
    {
        $items = $sale->items->map(function ($item) use ($canSeeHpp) {
            $variants = $item->variants_json ?? [];
            if (! $canSeeHpp && isset($variants['addons']) && is_array($variants['addons'])) {
                $variants['addons'] = array_map(function ($a) {
                    unset($a['hpp_price']);
                    return $a;
                }, $variants['addons']);
            }

            $row = [
                'id' => $item->id,
                'product_id' => $item->product_id,
                'product_name' => $item->product_name,
                'variants' => $variants,
                'qty' => (int) $item->qty,
                'unit_price' => (float) $item->unit_price,
                'subtotal' => (float) $item->subtotal,
            ];

            if ($canSeeHpp) {
                $row['unit_hpp_price'] = (float) $item->unit_hpp_price;
                $row['consumed_materials'] = $item->consumed_materials_json ?? [];
            }

            return $row;
        })->values();

        return [
            'id' => $sale->id,
            'client_uuid' => $sale->client_uuid,
            'invoice_no' => $sale->invoice_no,
            'order_type' => $sale->order_type,
            'takeaway_channel' => $sale->takeaway_channel,
            'table_no' => $sale->table_no,
            'pax_count' => $sale->pax_count !== null ? (int) $sale->pax_count : null,
            'customer_name' => $sale->customer_name,
            'customer_whatsapp' => $sale->customer_whatsapp,
            'shift_id' => $sale->shift_id,
            'shift_code' => $sale->shift?->shift_code,
            'user_id' => $sale->user_id,
            'cashier_name' => $sale->user?->name,
            'payment_method_id' => $sale->payment_method_id,
            'payment_method_name' => $sale->paymentMethod?->name,
            'cash_flow_type' => $sale->paymentMethod?->cash_flow_type,
            'promo_id' => $sale->promo_id,
            'promo_code' => $sale->promo?->code,
            'subtotal' => (float) $sale->subtotal,
            'discount_amount' => (float) $sale->discount_amount,
            'tax_amount' => (float) $sale->tax_amount,
            'grand_total' => (float) $sale->grand_total,
            'paid_amount' => (float) $sale->paid_amount,
            'change_amount' => (float) $sale->change_amount,
            'status' => $sale->status,
            'void_reason' => $sale->void_reason,
            'voided_by_name' => $sale->voidedByUser?->name,
            'void_authorized_by_name' => $sale->voidAuthorizedByUser?->name,
            'voided_at' => $sale->voided_at?->toIso8601String(),
            'stock_restored_at' => $sale->stock_restored_at?->toIso8601String(),
            'synced_at' => $sale->synced_at?->toIso8601String(),
            'created_at' => $sale->created_at?->toIso8601String(),
            'items' => $items,
        ];
    }
}
