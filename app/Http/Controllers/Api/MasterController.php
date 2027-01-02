<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\Category;
use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\Promo;
use App\Models\RawMaterial;
use App\Models\Supplier;
use App\Models\PaymentMethod;
use App\Models\User;
use App\Services\AuditLogService;
use App\Services\ImageCompressionService;
use App\Services\RecipeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

class MasterController extends Controller
{
    public function __construct(
        private readonly AuditLogService $auditLog,
        private readonly ImageCompressionService $imageCompressor,
        private readonly RecipeService $recipes
    ) {}

    // ================= CATEGORIES =================
    public function categoriesIndex(): JsonResponse
    {
        return response()->json([
            'categories' => Category::withCount('products')->orderBy('sort_order')->orderBy('name')->get(),
        ]);
    }

    public function categoriesStore(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'badge_color' => ['nullable', 'string', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ]);

        $cat = Category::create([
            'name' => $validated['name'],
            'badge_color' => $validated['badge_color'] ?? '#B87A3D',
            'sort_order' => $validated['sort_order'] ?? 0,
        ]);

        return response()->json(['message' => 'Kategori ditambahkan.', 'category' => $cat], 201);
    }

    public function categoriesUpdate(Request $request, Category $category): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'badge_color' => ['nullable', 'string', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ]);

        $category->update($validated);
        return response()->json(['message' => 'Kategori diperbarui.', 'category' => $category]);
    }

    public function categoriesDestroy(Category $category): JsonResponse
    {
        if ($category->products()->exists()) {
            return response()->json([
                'message' => 'Kategori tidak dapat dihapus karena masih digunakan oleh produk aktif.',
            ], 422);
        }
        $category->delete();
        return response()->json(['message' => 'Kategori dihapus.']);
    }

    // ================= PRODUCTS =================
    public function productsIndex(Request $request): JsonResponse
    {
        $canSeeHpp = $request->user()->canSeeHpp();
        $products = Product::with(['category', 'recipeItems.rawMaterial'])
            ->orderBy('name')
            ->get()
            ->map(fn (Product $p) => $p->toSafeArray($canSeeHpp))
            ->values();

        return response()->json([
            'products' => $products,
            'can_see_hpp' => $canSeeHpp,
        ]);
    }

    public function productsStore(Request $request): JsonResponse
    {
        $user = $request->user();
        $canSeeHpp = $user->canSeeHpp();
        if ($request->has('sku')) {
            $request->merge(['sku' => strtoupper(trim((string) $request->input('sku')))]);
        }
        $validated = $request->validate([
            'category_id' => ['required', 'integer', 'exists:categories,id'],
            'sku' => ['required', 'string', 'max:64', 'unique:products,sku'],
            'name' => ['required', 'string', 'max:150'],
            'hpp_price' => [$canSeeHpp ? 'required' : 'nullable', 'numeric', 'min:0'],
            'hpp_buffer_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'price' => ['required', 'numeric', 'min:0'],
            'has_variants' => ['nullable', 'boolean'],
            'is_available' => ['nullable', 'boolean'],
            'image' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ]);

        $imagePath = null;
        $imageSizeKb = 0;
        if ($request->hasFile('image')) {
            $stored = $this->imageCompressor->compressAndStore($request->file('image'), 'products');
            $imagePath = $stored['path'];
            $imageSizeKb = $stored['size_kb'];
        }

        $product = Product::create([
            'category_id' => $validated['category_id'],
            'sku' => strtoupper(trim($validated['sku'])),
            'name' => $validated['name'],
            'image_path' => $imagePath,
            'image_size_kb' => $imageSizeKb,
            'hpp_price' => $canSeeHpp ? round((float) ($validated['hpp_price'] ?? 0), 2) : 0.0,
            'hpp_buffer_pct' => ($canSeeHpp && array_key_exists('hpp_buffer_pct', $validated) && $validated['hpp_buffer_pct'] !== null)
                ? round((float) $validated['hpp_buffer_pct'], 2)
                : null,
            'price' => round((float) $validated['price'], 2),
            'has_variants' => $request->boolean('has_variants', true),
            'is_available' => $request->boolean('is_available', true),
        ])->load('category');

        $newLog = [
            'sku' => $product->sku,
            'name' => $product->name,
            'price' => $product->price,
        ];
        if ($canSeeHpp) {
            $newLog['hpp_price'] = $product->hpp_price;
        }
        $this->auditLog->record($user, 'create_product', 'product', $product->id, null, $newLog);

        return response()->json([
            'message' => "Produk {$product->name} berhasil ditambahkan.",
            'product' => $product->toSafeArray($canSeeHpp),
        ], 201);
    }

    public function productsUpdate(Request $request, Product $product): JsonResponse
    {
        $user = $request->user();
        $canSeeHpp = $user->canSeeHpp();

        if ($request->has('sku')) {
            $request->merge(['sku' => strtoupper(trim((string) $request->input('sku')))]);
        }

        $rules = [
            'category_id' => ['sometimes', 'integer', 'exists:categories,id'],
            'sku' => ['sometimes', 'string', 'max:64', 'unique:products,sku,' . $product->id],
            'name' => ['sometimes', 'string', 'max:150'],
            'price' => ['sometimes', 'numeric', 'min:0'],
            'has_variants' => ['sometimes', 'boolean'],
            'is_available' => ['sometimes', 'boolean'],
            'image' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ];

        if ($canSeeHpp) {
            $rules['hpp_price'] = ['sometimes', 'numeric', 'min:0'];
            $rules['hpp_buffer_pct'] = ['sometimes', 'nullable', 'numeric', 'min:0', 'max:100'];
        }

        $validated = $request->validate($rules);

        $oldValues = [
            'name' => $product->name,
            'price' => (float) $product->price,
            'hpp_price' => (float) $product->hpp_price,
            'is_available' => $product->is_available,
        ];

        if ($request->hasFile('image')) {
            if ($product->image_path && Storage::disk('public')->exists($product->image_path)) {
                Storage::disk('public')->delete($product->image_path);
            }
            $stored = $this->imageCompressor->compressAndStore($request->file('image'), 'products');
            $product->image_path = $stored['path'];
            $product->image_size_kb = $stored['size_kb'];
        }

        if (isset($validated['category_id'])) {
            $product->category_id = $validated['category_id'];
        }
        if (isset($validated['sku'])) {
            $product->sku = strtoupper(trim($validated['sku']));
        }
        if (isset($validated['name'])) {
            $product->name = $validated['name'];
        }
        if (isset($validated['price'])) {
            $product->price = round((float) $validated['price'], 2);
        }
        if ($canSeeHpp && isset($validated['hpp_price'])) {
            $product->hpp_price = round((float) $validated['hpp_price'], 2);
        }
        if ($canSeeHpp && $request->has('hpp_buffer_pct')) {
            $rawBuf = $request->input('hpp_buffer_pct');
            $product->hpp_buffer_pct = ($rawBuf === '' || $rawBuf === null) ? null : round((float) $rawBuf, 2);
        }
        if ($request->has('has_variants')) {
            $product->has_variants = $request->boolean('has_variants');
        }
        if ($request->has('is_available')) {
            $product->is_available = $request->boolean('is_available');
        }

        $product->save();
        $product->load('category');

        $newValues = [
            'name' => $product->name,
            'price' => (float) $product->price,
            'hpp_price' => (float) $product->hpp_price,
            'is_available' => $product->is_available,
        ];

        if ($oldValues['price'] !== $newValues['price'] || $oldValues['hpp_price'] !== $newValues['hpp_price']) {
            $this->auditLog->record(
                $user,
                'update_product_price',
                'product',
                $product->id,
                $canSeeHpp ? $oldValues : ['price' => $oldValues['price']],
                $canSeeHpp ? $newValues : ['price' => $newValues['price']]
            );
        }

        return response()->json([
            'message' => "Produk {$product->name} diperbarui.",
            'product' => $product->toSafeArray($canSeeHpp),
        ]);
    }

    public function productsDestroy(Product $product): JsonResponse
    {
        if ($product->image_path && Storage::disk('public')->exists($product->image_path)) {
            Storage::disk('public')->delete($product->image_path);
        }
        $product->recipeItems()->delete();
        $product->delete();
        return response()->json(['message' => 'Produk dihapus.']);
    }

    // ================= PRODUCT ADDONS =================
    public function addonsIndex(Request $request): JsonResponse
    {
        $canSeeHpp = $request->user()->canSeeHpp();
        return response()->json([
            'addons' => ProductAddon::with('recipeItems.rawMaterial')->orderBy('name')->get()->map(fn (ProductAddon $a) => $a->toSafeArray($canSeeHpp)),
            'can_see_hpp' => $canSeeHpp,
        ]);
    }

    public function addonsStore(Request $request): JsonResponse
    {
        $canSeeHpp = $request->user()->canSeeHpp();
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'hpp_price' => [$canSeeHpp ? 'required' : 'nullable', 'numeric', 'min:0'],
            'hpp_buffer_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'sell_price' => ['required', 'numeric', 'min:0'],
            'is_active' => ['boolean'],
        ]);

        $addon = ProductAddon::create([
            'name' => $validated['name'],
            'hpp_price' => $canSeeHpp ? round((float) ($validated['hpp_price'] ?? 0), 2) : 0.0,
            'hpp_buffer_pct' => ($canSeeHpp && array_key_exists('hpp_buffer_pct', $validated) && $validated['hpp_buffer_pct'] !== null)
                ? round((float) $validated['hpp_buffer_pct'], 2)
                : null,
            'sell_price' => round((float) $validated['sell_price'], 2),
            'is_active' => $request->boolean('is_active', true),
        ]);

        return response()->json(['message' => 'Varian & Add-On ditambahkan.', 'addon' => $addon->toSafeArray($canSeeHpp)], 201);
    }

    public function addonsUpdate(Request $request, ProductAddon $addon): JsonResponse
    {
        $canSeeHpp = $request->user()->canSeeHpp();
        $rules = [
            'name' => ['required', 'string', 'max:120'],
            'sell_price' => ['required', 'numeric', 'min:0'],
            'is_active' => ['boolean'],
        ];
        if ($canSeeHpp) {
            $rules['hpp_price'] = ['required', 'numeric', 'min:0'];
            $rules['hpp_buffer_pct'] = ['sometimes', 'nullable', 'numeric', 'min:0', 'max:100'];
        }
        $validated = $request->validate($rules);

        $data = [
            'name' => $validated['name'],
            'sell_price' => round((float) $validated['sell_price'], 2),
            'is_active' => $request->boolean('is_active', $addon->is_active),
        ];
        if ($canSeeHpp && isset($validated['hpp_price'])) {
            $data['hpp_price'] = round((float) $validated['hpp_price'], 2);
        }
        if ($canSeeHpp && $request->has('hpp_buffer_pct')) {
            $rawBuf = $request->input('hpp_buffer_pct');
            $data['hpp_buffer_pct'] = ($rawBuf === '' || $rawBuf === null) ? null : round((float) $rawBuf, 2);
        }
        $addon->update($data);

        return response()->json(['message' => 'Varian & Add-On diperbarui.', 'addon' => $addon->toSafeArray($canSeeHpp)]);
    }

    public function addonsDestroy(ProductAddon $addon): JsonResponse
    {
        $addon->recipeItems()->delete();
        $addon->delete();
        return response()->json(['message' => 'Varian & Add-On dihapus.']);
    }

    // ================= RECIPES (BOM) =================
    public function productRecipeShow(Product $product): JsonResponse
    {
        return response()->json([
            'recipe' => $this->recipes->getRecipeSummary($product),
        ]);
    }

    public function productRecipeSave(Request $request, Product $product): JsonResponse
    {
        $validated = $request->validate([
            'hpp_buffer_pct' => ['sometimes', 'nullable', 'numeric', 'min:0', 'max:100'],
            'items' => ['present', 'array'],
            'items.*.raw_material_id' => ['required', 'integer', 'exists:raw_materials,id'],
            'items.*.qty' => ['required', 'numeric', 'gt:0'],
            'items.*.unit' => ['required', 'string', 'max:32'],
            'items.*.variant_temperature' => ['nullable', 'in:all,hot,ice'],
            'items.*.notes' => ['nullable', 'string', 'max:200'],
            'items.*.standard_cost' => ['nullable', 'numeric', 'min:0'],
        ]);

        $oldHpp = (float) $product->hpp_price;
        $hasBufferKey = $request->exists('hpp_buffer_pct');
        $rawBuf = $request->input('hpp_buffer_pct');
        $bufferVal = ($rawBuf === '' || $rawBuf === null) ? null : (float) $rawBuf;

        $summary = $this->recipes->saveRecipe($product, $validated['items'], $hasBufferKey, $bufferVal);
        $product->refresh()->load(['category', 'recipeItems.rawMaterial']);

        $this->auditLog->record(
            $request->user(),
            'update_product_recipe',
            'product',
            $product->id,
            ['hpp_price' => $oldHpp],
            [
                'hpp_price' => (float) $product->hpp_price,
                'hpp_buffer_pct' => $product->hpp_buffer_pct,
                'recipe_count' => $summary['recipe_count'],
                'hpp_hot' => $summary['hpp_hot'],
                'hpp_ice' => $summary['hpp_ice'],
            ]
        );

        return response()->json([
            'message' => $summary['has_recipe']
                ? "Resep {$product->name} disimpan & HPP disinkronkan."
                : "Resep {$product->name} dikosongkan. HPP kembali ke nilai manual.",
            'recipe' => $summary,
            'product' => $product->toSafeArray($request->user()->canSeeHpp()),
        ]);
    }

    public function addonRecipeShow(ProductAddon $addon): JsonResponse
    {
        return response()->json([
            'recipe' => $this->recipes->getRecipeSummary($addon),
        ]);
    }

    public function addonRecipeSave(Request $request, ProductAddon $addon): JsonResponse
    {
        $validated = $request->validate([
            'hpp_buffer_pct' => ['sometimes', 'nullable', 'numeric', 'min:0', 'max:100'],
            'items' => ['present', 'array'],
            'items.*.raw_material_id' => ['required', 'integer', 'exists:raw_materials,id'],
            'items.*.qty' => ['required', 'numeric', 'gt:0'],
            'items.*.unit' => ['required', 'string', 'max:32'],
            'items.*.variant_temperature' => ['nullable', 'in:all,hot,ice'],
            'items.*.notes' => ['nullable', 'string', 'max:200'],
            'items.*.standard_cost' => ['nullable', 'numeric', 'min:0'],
        ]);

        $oldHpp = (float) $addon->hpp_price;
        $hasBufferKey = $request->exists('hpp_buffer_pct');
        $rawBuf = $request->input('hpp_buffer_pct');
        $bufferVal = ($rawBuf === '' || $rawBuf === null) ? null : (float) $rawBuf;

        $summary = $this->recipes->saveRecipe($addon, $validated['items'], $hasBufferKey, $bufferVal);
        $addon->refresh()->load('recipeItems.rawMaterial');

        $this->auditLog->record(
            $request->user(),
            'update_addon_recipe',
            'product_addon',
            $addon->id,
            ['hpp_price' => $oldHpp],
            [
                'hpp_price' => (float) $addon->hpp_price,
                'hpp_buffer_pct' => $addon->hpp_buffer_pct,
                'recipe_count' => $summary['recipe_count'],
                'hpp_hot' => $summary['hpp_hot'],
                'hpp_ice' => $summary['hpp_ice'],
            ]
        );

        return response()->json([
            'message' => $summary['has_recipe']
                ? "Resep add-on {$addon->name} disimpan & HPP disinkronkan."
                : "Resep add-on {$addon->name} dikosongkan. HPP kembali ke nilai manual.",
            'recipe' => $summary,
            'addon' => $addon->toSafeArray($request->user()->canSeeHpp()),
        ]);
    }

    // ================= RAW MATERIALS =================
    private function formatRawMaterial(RawMaterial $r, bool $canSeeHppCost, bool $canSeeBuyPrice): array
    {
        return [
            'id' => $r->id,
            'code' => $r->code,
            'name' => $r->name,
            'unit' => $r->unit,
            'current_stock' => (float) $r->current_stock,
            'min_stock' => (float) $r->min_stock,
            'standard_cost' => $canSeeHppCost ? (float) $r->standard_cost : null,
            'last_buy_price' => $canSeeBuyPrice ? (float) $r->last_buy_price : null,
            'is_actual_higher' => $canSeeHppCost ? ((float) $r->last_buy_price > (float) $r->standard_cost + 0.0001) : false,
            'status' => $r->stockStatus(),
        ];
    }

    public function rawMaterialsIndex(Request $request): JsonResponse
    {
        $user = $request->user();
        $canSeeHppCost = $user->canSeeHpp() || $user->hasPermission('special.manage_recipes');
        $canSeeBuyPrice = $canSeeHppCost || $user->hasPermission('purchases_stock_in.read');

        return response()->json([
            'raw_materials' => RawMaterial::orderBy('name')->get()
                ->map(fn (RawMaterial $r) => $this->formatRawMaterial($r, $canSeeHppCost, $canSeeBuyPrice)),
            'can_see_hpp' => $canSeeHppCost,
        ]);
    }

    public function rawMaterialsStore(Request $request, \App\Services\InventoryService $inventory): JsonResponse
    {
        $user = $request->user();
        $canManageCost = $user->canSeeHpp() || $user->hasPermission('special.manage_recipes');
        $canSeeBuyPrice = $canManageCost || $user->hasPermission('purchases_stock_in.read');

        if ($request->has('code')) {
            $request->merge(['code' => strtoupper(trim((string) $request->input('code')))]);
        }

        $validated = $request->validate([
            'code' => ['required', 'string', 'max:64', 'unique:raw_materials,code'],
            'name' => ['required', 'string', 'max:150'],
            'unit' => ['required', 'string', 'max:32'],
            'current_stock' => ['nullable', 'numeric', 'min:0'],
            'min_stock' => ['required', 'numeric', 'min:0'],
            'standard_cost' => ['nullable', 'numeric', 'min:0'],
            'last_buy_price' => ['nullable', 'numeric', 'min:0'],
        ]);

        $initialStock = round((float) ($validated['current_stock'] ?? 0), 3);
        if ($initialStock > 0 && ! in_array($user->role, [User::ROLE_OWNER, User::ROLE_SUPERADMIN], true)) {
            return response()->json([
                'message' => 'Hanya Owner atau Superadmin yang berwenang mencatat Stok Awal saat menambah bahan baku.',
            ], 403);
        }

        $requestedLastBuy = round((float) ($validated['last_buy_price'] ?? 0), 4);
        $requestedStdCost = array_key_exists('standard_cost', $validated) && $validated['standard_cost'] !== null
            ? round((float) $validated['standard_cost'], 4)
            : $requestedLastBuy;

        if (! $canManageCost && ($requestedStdCost > 0 || $requestedLastBuy > 0)) {
            return response()->json([
                'message' => 'Anda tidak memiliki akses mengatur Harga Standar HPP atau Harga Beli bahan baku.',
            ], 403);
        }

        $lastBuyPrice = $canManageCost ? $requestedLastBuy : 0.0;
        $standardCost = $canManageCost ? $requestedStdCost : 0.0;

        $material = \Illuminate\Support\Facades\DB::transaction(function () use ($user, $validated, $lastBuyPrice, $standardCost, $initialStock, $inventory) {
            $mat = RawMaterial::create([
                'code' => strtoupper(trim($validated['code'])),
                'name' => $validated['name'],
                'unit' => $validated['unit'],
                'current_stock' => 0,
                'min_stock' => round((float) $validated['min_stock'], 3),
                'standard_cost' => $standardCost,
                'last_buy_price' => $lastBuyPrice,
            ]);

            if ($initialStock > 0) {
                $unitCost = $lastBuyPrice > 0 ? $lastBuyPrice : $standardCost;
                $inventory->recordOpeningStock(
                    $user,
                    [[
                        'raw_material_id' => $mat->id,
                        'qty' => $initialStock,
                        'unit_cost' => $unitCost,
                    ]],
                    'Stok awal saat tambah bahan baku'
                );
                $mat->refresh();
            }

            return $mat;
        });

        return response()->json([
            'message' => 'Bahan baku ditambahkan.',
            'raw_material' => $this->formatRawMaterial($material, $canManageCost, $canSeeBuyPrice),
        ], 201);
    }

    public function rawMaterialsUpdate(Request $request, RawMaterial $rawMaterial): JsonResponse
    {
        $user = $request->user();
        $canManageCost = $user->canSeeHpp() || $user->hasPermission('special.manage_recipes');
        $canSeeBuyPrice = $canManageCost || $user->hasPermission('purchases_stock_in.read');

        if ($request->has('code')) {
            $request->merge(['code' => strtoupper(trim((string) $request->input('code')))]);
        }

        $validated = $request->validate([
            'code' => ['required', 'string', 'max:64', 'unique:raw_materials,code,' . $rawMaterial->id],
            'name' => ['required', 'string', 'max:150'],
            'unit' => ['required', 'string', 'max:32'],
            'min_stock' => ['required', 'numeric', 'min:0'],
            'standard_cost' => ['nullable', 'numeric', 'min:0'],
            'last_buy_price' => ['nullable', 'numeric', 'min:0'],
        ]);

        if ($validated['unit'] !== $rawMaterial->unit) {
            $compatible = array_map(
                fn (string $u) => $this->recipes->normalizeUnit($u),
                $this->recipes->getCompatibleUnits($validated['unit'])
            );
            $incompatibleItem = $rawMaterial->recipeItems()->get()->first(function ($item) use ($compatible) {
                return ! in_array($this->recipes->normalizeUnit((string) $item->unit), $compatible, true);
            });
            if ($incompatibleItem) {
                return response()->json([
                    'message' => "Satuan tidak dapat diubah ke '{$validated['unit']}' karena masih ada resep yang memakai satuan '{$incompatibleItem->unit}'.",
                ], 422);
            }
        }

        $oldStandardCost = (float) $rawMaterial->standard_cost;
        $oldLastBuyPrice = (float) $rawMaterial->last_buy_price;

        $stdCostProvided = array_key_exists('standard_cost', $validated) && $validated['standard_cost'] !== null;
        $buyPriceProvided = array_key_exists('last_buy_price', $validated) && $validated['last_buy_price'] !== null;

        if (! $canManageCost) {
            $stdChanged = $stdCostProvided && abs(round((float) $validated['standard_cost'], 4) - $oldStandardCost) >= 0.0001;
            $buyChanged = $buyPriceProvided && abs(round((float) $validated['last_buy_price'], 4) - $oldLastBuyPrice) >= 0.0001;
            if ($stdChanged || $buyChanged) {
                return response()->json([
                    'message' => 'Anda tidak memiliki akses mengubah Harga Standar HPP atau Harga Beli bahan baku.',
                ], 403);
            }
        }

        $newStandardCost = ($canManageCost && $stdCostProvided)
            ? round((float) $validated['standard_cost'], 4)
            : $oldStandardCost;
        $newLastBuyPrice = ($canManageCost && $buyPriceProvided)
            ? round((float) $validated['last_buy_price'], 4)
            : $oldLastBuyPrice;

        $rawMaterial->update([
            'code' => strtoupper(trim($validated['code'])),
            'name' => $validated['name'],
            'unit' => $validated['unit'],
            'min_stock' => round((float) $validated['min_stock'], 3),
            'standard_cost' => $newStandardCost,
            'last_buy_price' => $newLastBuyPrice,
        ]);

        if ($canManageCost && abs($oldStandardCost - $newStandardCost) >= 0.0001) {
            $this->recipes->syncHppByRawMaterial($rawMaterial);
        }

        return response()->json([
            'message' => 'Bahan baku diperbarui.',
            'raw_material' => $this->formatRawMaterial($rawMaterial->fresh(), $canManageCost, $canSeeBuyPrice),
        ]);
    }

    public function rawMaterialsDestroy(RawMaterial $rawMaterial): JsonResponse
    {
        if ($rawMaterial->recipeItems()->exists()) {
            return response()->json(['message' => 'Bahan baku masih digunakan dalam resep produk/add-on.'], 422);
        }
        if ($rawMaterial->movements()->exists()) {
            return response()->json(['message' => 'Bahan baku sudah memiliki riwayat mutasi gudang.'], 422);
        }
        $rawMaterial->delete();
        return response()->json(['message' => 'Bahan baku dihapus.']);
    }

    // ================= PROMOS =================
    public function promosIndex(): JsonResponse
    {
        return response()->json(['promos' => Promo::orderBy('name')->get()]);
    }

    public function promosStore(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'code' => ['required', 'string', 'max:64', 'unique:promos,code'],
            'name' => ['required', 'string', 'max:150'],
            'discount_type' => ['required', 'in:percentage,fixed'],
            'discount_value' => [
                'required',
                'numeric',
                'min:0',
                $request->input('discount_type') === 'percentage' ? 'max:100' : 'max:9999999999',
            ],
            'min_purchase' => ['nullable', 'numeric', 'min:0', 'max:9999999999'],
            'valid_from' => ['nullable', 'date'],
            'valid_until' => ['nullable', 'date', 'after_or_equal:valid_from'],
            'is_active' => ['boolean'],
        ]);

        $promo = Promo::create([
            'code' => strtoupper(trim($validated['code'])),
            'name' => $validated['name'],
            'discount_type' => $validated['discount_type'],
            'discount_value' => round((float) $validated['discount_value'], 2),
            'min_purchase' => round((float) ($validated['min_purchase'] ?? 0), 2),
            'valid_from' => $validated['valid_from'] ?? null,
            'valid_until' => $validated['valid_until'] ?? null,
            'is_active' => $request->boolean('is_active', true),
        ]);

        return response()->json(['message' => 'Promo ditambahkan.', 'promo' => $promo], 201);
    }

    public function promosUpdate(Request $request, Promo $promo): JsonResponse
    {
        $validated = $request->validate([
            'code' => ['required', 'string', 'max:64', 'unique:promos,code,' . $promo->id],
            'name' => ['required', 'string', 'max:150'],
            'discount_type' => ['required', 'in:percentage,fixed'],
            'discount_value' => [
                'required',
                'numeric',
                'min:0',
                $request->input('discount_type') === 'percentage' ? 'max:100' : 'max:9999999999',
            ],
            'min_purchase' => ['nullable', 'numeric', 'min:0', 'max:9999999999'],
            'valid_from' => ['nullable', 'date'],
            'valid_until' => ['nullable', 'date', 'after_or_equal:valid_from'],
            'is_active' => ['boolean'],
        ]);

        $promo->update([
            'code' => strtoupper(trim($validated['code'])),
            'name' => $validated['name'],
            'discount_type' => $validated['discount_type'],
            'discount_value' => round((float) $validated['discount_value'], 2),
            'min_purchase' => round((float) ($validated['min_purchase'] ?? 0), 2),
            'valid_from' => $validated['valid_from'] ?? null,
            'valid_until' => $validated['valid_until'] ?? null,
            'is_active' => $request->boolean('is_active', $promo->is_active),
        ]);

        return response()->json(['message' => 'Promo diperbarui.', 'promo' => $promo]);
    }

    public function promosDestroy(Promo $promo): JsonResponse
    {
        $promo->delete();
        return response()->json(['message' => 'Promo dihapus.']);
    }

    // ================= SUPPLIERS =================
    public function suppliersIndex(): JsonResponse
    {
        return response()->json(['suppliers' => Supplier::orderBy('name')->get()]);
    }

    public function suppliersStore(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:40'],
            'address' => ['nullable', 'string', 'max:500'],
            'supply_category' => ['nullable', 'string', 'max:100'],
        ]);

        $supplier = Supplier::create($validated);
        return response()->json(['message' => 'Supplier ditambahkan.', 'supplier' => $supplier], 201);
    }

    public function suppliersUpdate(Request $request, Supplier $supplier): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:40'],
            'address' => ['nullable', 'string', 'max:500'],
            'supply_category' => ['nullable', 'string', 'max:100'],
        ]);

        $supplier->update($validated);
        return response()->json(['message' => 'Supplier diperbarui.', 'supplier' => $supplier]);
    }

    public function suppliersDestroy(Supplier $supplier): JsonResponse
    {
        $supplier->delete();
        return response()->json(['message' => 'Supplier dihapus.']);
    }

    // ================= PAYMENT METHODS =================
    public function paymentMethodsIndex(): JsonResponse
    {
        return response()->json([
            'payment_methods' => PaymentMethod::with('cashBankAccount')->orderBy('id')->get(),
            'cash_bank_accounts' => CashBankAccount::where('is_active', true)->orderBy('id')->get(),
        ]);
    }

    private function validatePaymentMethodAccount(int $accountId, string $cashFlowType): CashBankAccount
    {
        $account = CashBankAccount::findOrFail($accountId);

        if (! $account->is_active) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'cash_bank_account_id' => ['Akun kas/bank tujuan sedang tidak aktif.'],
            ]);
        }

        if ($cashFlowType === 'cash_drawer' && $account->account_type !== 'cash_drawer') {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'cash_bank_account_id' => ['Metode bayar tunai (cash_drawer) harus terhubung ke akun Laci Kasir.'],
            ]);
        }

        if ($cashFlowType === 'non_cash' && $account->account_type === 'cash_drawer') {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'cash_bank_account_id' => ['Metode bayar non-tunai tidak boleh terhubung ke akun Laci Kasir.'],
            ]);
        }

        return $account;
    }

    public function paymentMethodsStore(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'cash_bank_account_id' => ['nullable', 'integer', 'exists:cash_bank_accounts,id'],
            'name' => ['required', 'string', 'max:100'],
            'cash_flow_type' => ['required', 'in:cash_drawer,non_cash'],
            'is_active' => ['boolean'],
        ]);

        $accountId = $validated['cash_bank_account_id'] ?? $this->resolveDefaultAccountIdForCashFlow($validated['cash_flow_type']);
        $this->validatePaymentMethodAccount((int) $accountId, $validated['cash_flow_type']);

        $pm = PaymentMethod::create([
            'cash_bank_account_id' => $accountId,
            'name' => $validated['name'],
            'cash_flow_type' => $validated['cash_flow_type'],
            'is_active' => $request->boolean('is_active', true),
        ])->load('cashBankAccount');

        return response()->json(['message' => 'Metode bayar ditambahkan.', 'payment_method' => $pm], 201);
    }

    public function paymentMethodsUpdate(Request $request, PaymentMethod $paymentMethod): JsonResponse
    {
        $validated = $request->validate([
            'cash_bank_account_id' => ['nullable', 'integer', 'exists:cash_bank_accounts,id'],
            'name' => ['required', 'string', 'max:100'],
            'cash_flow_type' => ['required', 'in:cash_drawer,non_cash'],
            'is_active' => ['boolean'],
        ]);

        $accountId = (int) ($validated['cash_bank_account_id'] ?? $this->resolveDefaultAccountIdForCashFlow($validated['cash_flow_type']));
        $this->validatePaymentMethodAccount($accountId, $validated['cash_flow_type']);

        $changesAccountingLink = $paymentMethod->cash_flow_type !== $validated['cash_flow_type']
            || (int) $paymentMethod->cash_bank_account_id !== $accountId;

        if ($changesAccountingLink && \App\Models\Sale::where('payment_method_id', $paymentMethod->id)->exists()) {
            return response()->json([
                'message' => 'Tipe arus kas atau rekening tujuan tidak dapat diubah karena metode bayar sudah digunakan pada transaksi penjualan.',
            ], 422);
        }

        $paymentMethod->update([
            'cash_bank_account_id' => $accountId,
            'name' => $validated['name'],
            'cash_flow_type' => $validated['cash_flow_type'],
            'is_active' => $request->boolean('is_active', $paymentMethod->is_active),
        ]);

        return response()->json(['message' => 'Metode bayar diperbarui.', 'payment_method' => $paymentMethod->fresh('cashBankAccount')]);
    }

    private function resolveDefaultAccountIdForCashFlow(string $cashFlowType): int
    {
        if ($cashFlowType === 'cash_drawer') {
            return CashBankAccount::where('account_type', 'cash_drawer')
                ->where('is_active', true)
                ->orderBy('id')
                ->firstOrFail()
                ->id;
        }

        $account = CashBankAccount::where('account_type', 'bank_account')
            ->where('is_active', true)
            ->orderBy('id')
            ->first()
            ?? CashBankAccount::where('account_type', 'central_cash')
                ->where('is_active', true)
                ->orderBy('id')
                ->first()
            ?? CashBankAccount::where('is_active', true)
                ->orderBy('id')
                ->firstOrFail();

        return $account->id;
    }

    public function paymentMethodsDestroy(PaymentMethod $paymentMethod): JsonResponse
    {
        $paymentMethod->delete();
        return response()->json(['message' => 'Metode bayar dihapus.']);
    }
}
