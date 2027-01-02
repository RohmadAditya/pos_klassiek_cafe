<?php

namespace App\Services;

use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\RawMaterial;
use App\Models\RecipeItem;
use App\Models\Setting;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class RecipeService
{
    public function getDefaultBufferPct(): float
    {
        $val = Setting::getValue('default_hpp_buffer_pct', '0');
        return max(0.0, round((float) $val, 2));
    }

    public function resolveBufferPct(Product|ProductAddon $owner): float
    {
        if ($owner->hpp_buffer_pct !== null) {
            return max(0.0, round((float) $owner->hpp_buffer_pct, 2));
        }

        return $this->getDefaultBufferPct();
    }

    public function applyBuffer(float $baseHpp, float $bufferPct): float
    {
        if ($bufferPct <= 0) {
            return round($baseHpp, 2);
        }

        return round($baseHpp * (1 + ($bufferPct / 100.0)), 2);
    }

    /**
     * Normalize unit aliases into canonical lowercase unit names.
     */
    public function normalizeUnit(string $unit): string
    {
        $u = strtolower(trim($unit));
        return match ($u) {
            'g', 'gr', 'grm', 'gram', 'grams' => 'gram',
            'kg', 'kgs', 'kilo', 'kilogram', 'kilograms' => 'kg',
            'ml', 'mL', 'cc', 'milliliter', 'milliliters' => 'ml',
            'l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres' => 'liter',
            default => $u,
        };
    }

    /**
     * Return compatible recipe input units for a raw material's stock unit.
     *
     * @return array<int, string>
     */
    public function getCompatibleUnits(string $stockUnit): array
    {
        $normalized = $this->normalizeUnit($stockUnit);
        return match ($normalized) {
            'kg', 'gram' => ['gram', 'kg'],
            'liter', 'ml' => ['ml', 'liter'],
            default => [$stockUnit],
        };
    }

    /**
     * Convert quantity from recipe unit into raw material stock unit.
     */
    public function convertUnit(float $qty, string $fromUnit, string $toUnit): float
    {
        $from = $this->normalizeUnit($fromUnit);
        $to = $this->normalizeUnit($toUnit);

        if ($from === $to) {
            return $qty;
        }

        if ($from === 'gram' && $to === 'kg') {
            return $qty / 1000.0;
        }
        if ($from === 'kg' && $to === 'gram') {
            return $qty * 1000.0;
        }
        if ($from === 'ml' && $to === 'liter') {
            return $qty / 1000.0;
        }
        if ($from === 'liter' && $to === 'ml') {
            return $qty * 1000.0;
        }

        throw ValidationException::withMessages([
            'items' => ["Satuan resep '{$fromUnit}' tidak kompatibel dengan satuan stok '{$toUnit}'."],
        ]);
    }

    /**
     * Normalize temperature input from POS cart (`Hot` / `Ice` / null).
     */
    public function normalizeTemperature(?string $temperature): string
    {
        $t = strtolower(trim((string) $temperature));
        if (str_contains($t, 'ice') || str_contains($t, 'es') || str_contains($t, 'dingin') || str_contains($t, 'cold')) {
            return RecipeItem::TEMP_ICE;
        }
        if (str_contains($t, 'hot') || str_contains($t, 'panas') || str_contains($t, 'hangat') || str_contains($t, 'warm')) {
            return RecipeItem::TEMP_HOT;
        }
        return RecipeItem::TEMP_HOT;
    }

    /**
     * Calculate official base HPP (from standard_cost), actual Stock In estimate (from last_buy_price),
     * and consumed stock-unit components for a collection of RecipeItem.
     *
     * @param  iterable<int, RecipeItem>  $recipeItems
     * @return array{unit_hpp: float, actual_unit_hpp: float, components: array<int, array<string, mixed>>}
     */
    public function calculateItemHpp(iterable $recipeItems, ?string $temperature = 'hot', int $multiplier = 1): array
    {
        $items = $recipeItems instanceof Collection ? $recipeItems : collect($recipeItems);
        if ($items->isEmpty()) {
            return ['unit_hpp' => 0.0, 'actual_unit_hpp' => 0.0, 'components' => []];
        }

        $temp = $this->normalizeTemperature($temperature);

        $filtered = $items->filter(function (RecipeItem $item) use ($temp) {
            $vt = strtolower((string) ($item->variant_temperature ?: RecipeItem::TEMP_ALL));
            return $vt === RecipeItem::TEMP_ALL || $vt === $temp;
        });

        // If recipe only defines 'ice' rows and default fallback was 'hot', use 'all' + 'ice' when empty
        if ($filtered->isEmpty()) {
            $filtered = $items;
        }

        $unitHpp = 0.0;
        $actualUnitHpp = 0.0;
        $components = [];

        foreach ($filtered as $item) {
            $material = $item->rawMaterial;
            if (! $material) {
                continue;
            }

            $qtyStockUnit = $this->convertUnit((float) $item->qty, $item->unit, $material->unit);
            $standardCost = (float) $material->standard_cost;
            $actualBuyPrice = (float) $material->last_buy_price;
            $lineCostUnit = $qtyStockUnit * $standardCost;
            $actualLineCostUnit = $qtyStockUnit * $actualBuyPrice;

            $unitHpp += $lineCostUnit;
            $actualUnitHpp += $actualLineCostUnit;

            $totalQtyStock = round($qtyStockUnit * $multiplier, 6);
            $components[] = [
                'raw_material_id' => $material->id,
                'code' => $material->code,
                'name' => $material->name,
                'recipe_qty' => (float) $item->qty,
                'recipe_unit' => $item->unit,
                'variant_temperature' => $item->variant_temperature ?: RecipeItem::TEMP_ALL,
                'stock_unit' => $material->unit,
                'qty_stock_unit' => round($qtyStockUnit, 6),
                'total_qty_stock_unit' => $totalQtyStock,
                'unit_cost' => round($standardCost, 4),
                'last_buy_price' => round($actualBuyPrice, 4),
                'line_cost' => round($lineCostUnit * $multiplier, 2),
            ];
        }

        return [
            'unit_hpp' => round($unitHpp, 2),
            'actual_unit_hpp' => round($actualUnitHpp, 2),
            'components' => $components,
        ];
    }

    /**
     * Format a recipe summary for Product or ProductAddon API response.
     */
    public function getRecipeSummary(Product|ProductAddon $owner): array
    {
        $owner->loadMissing('recipeItems.rawMaterial');
        $items = $owner->recipeItems;
        $hasRecipe = $items->isNotEmpty();

        $hotCalc = $hasRecipe
            ? $this->calculateItemHpp($items, RecipeItem::TEMP_HOT)
            : ['unit_hpp' => (float) $owner->hpp_price, 'actual_unit_hpp' => (float) $owner->hpp_price, 'components' => []];
        $iceCalc = $hasRecipe
            ? $this->calculateItemHpp($items, RecipeItem::TEMP_ICE)
            : ['unit_hpp' => (float) $owner->hpp_price, 'actual_unit_hpp' => (float) $owner->hpp_price, 'components' => []];

        $sellPrice = $owner instanceof Product ? (float) $owner->price : (float) $owner->sell_price;
        $defaultBufferPct = $this->getDefaultBufferPct();
        $effectiveBufferPct = $this->resolveBufferPct($owner);

        $hppHotBuffered = $this->applyBuffer($hotCalc['unit_hpp'], $effectiveBufferPct);
        $hppIceBuffered = $this->applyBuffer($iceCalc['unit_hpp'], $effectiveBufferPct);

        $marginHot = round($sellPrice - $hotCalc['unit_hpp'], 2);
        $marginIce = round($sellPrice - $iceCalc['unit_hpp'], 2);
        $safeMarginHot = round($sellPrice - $hppHotBuffered, 2);
        $safeMarginIce = round($sellPrice - $hppIceBuffered, 2);

        return [
            'owner_type' => $owner instanceof Product ? 'product' : 'addon',
            'owner_id' => $owner->id,
            'owner_name' => $owner->name,
            'sell_price' => $sellPrice,
            'current_hpp_price' => (float) $owner->hpp_price,
            'has_recipe' => $hasRecipe,
            'recipe_count' => $items->count(),
            'hpp_default' => $hasRecipe ? $hotCalc['unit_hpp'] : (float) $owner->hpp_price,
            'hpp_hot' => $hotCalc['unit_hpp'],
            'hpp_ice' => $iceCalc['unit_hpp'],
            'hpp_buffer_pct' => $owner->hpp_buffer_pct !== null ? (float) $owner->hpp_buffer_pct : null,
            'default_hpp_buffer_pct' => $defaultBufferPct,
            'effective_hpp_buffer_pct' => $effectiveBufferPct,
            'hpp_hot_buffered' => $hppHotBuffered,
            'hpp_ice_buffered' => $hppIceBuffered,
            'actual_hpp_hot' => $hotCalc['actual_unit_hpp'],
            'actual_hpp_ice' => $iceCalc['actual_unit_hpp'],
            'margin_hot' => $marginHot,
            'margin_hot_pct' => $sellPrice > 0 ? round(($marginHot / $sellPrice) * 100, 1) : 0.0,
            'margin_ice' => $marginIce,
            'margin_ice_pct' => $sellPrice > 0 ? round(($marginIce / $sellPrice) * 100, 1) : 0.0,
            'safe_margin_hot' => $safeMarginHot,
            'safe_margin_hot_pct' => $sellPrice > 0 ? round(($safeMarginHot / $sellPrice) * 100, 1) : 0.0,
            'safe_margin_ice' => $safeMarginIce,
            'safe_margin_ice_pct' => $sellPrice > 0 ? round(($safeMarginIce / $sellPrice) * 100, 1) : 0.0,
            'items' => $items->map(function (RecipeItem $item) {
                $m = $item->rawMaterial;
                $qtyStock = $m ? $this->convertUnit((float) $item->qty, $item->unit, $m->unit) : 0.0;
                $standardCost = $m ? (float) $m->standard_cost : 0.0;
                $lastBuyPrice = $m ? (float) $m->last_buy_price : 0.0;
                $variancePct = $standardCost > 0
                    ? round((($lastBuyPrice - $standardCost) / $standardCost) * 100, 1)
                    : 0.0;
                return [
                    'id' => $item->id,
                    'raw_material_id' => $item->raw_material_id,
                    'raw_material_code' => $m?->code,
                    'raw_material_name' => $m?->name,
                    'stock_unit' => $m?->unit,
                    'current_stock' => $m ? (float) $m->current_stock : 0.0,
                    'standard_cost' => $standardCost,
                    'last_buy_price' => $lastBuyPrice,
                    'cost_variance_pct' => $variancePct,
                    'is_actual_higher' => $lastBuyPrice > $standardCost + 0.0001,
                    'qty' => (float) $item->qty,
                    'unit' => $item->unit,
                    'variant_temperature' => $item->variant_temperature ?: RecipeItem::TEMP_ALL,
                    'notes' => $item->notes,
                    'qty_stock_unit' => round($qtyStock, 6),
                    'estimated_cost' => round($qtyStock * $standardCost, 2),
                    'actual_estimated_cost' => round($qtyStock * $lastBuyPrice, 2),
                ];
            })->values(),
        ];
    }

    /**
     * Save (replace) recipe items for a Product or ProductAddon, optionally update centralized
     * raw_materials.standard_cost and owner hpp_buffer_pct, and sync base hpp_price.
     *
     * @param  array<int, array{raw_material_id: int, qty: float, unit: string, variant_temperature?: string, notes?: string|null, standard_cost?: float|null}>  $items
     */
    public function saveRecipe(
        Product|ProductAddon $owner,
        array $items,
        bool $hasBufferKey = false,
        ?float $hppBufferPct = null
    ): array {
        return DB::transaction(function () use ($owner, $items, $hasBufferKey, $hppBufferPct) {
            $materialIds = collect($items)->pluck('raw_material_id')->filter()->unique()->values();
            $materials = RawMaterial::whereIn('id', $materialIds)->get()->keyBy('id');

            $validatedRows = [];
            $updatedMaterials = [];

            foreach ($items as $row) {
                $material = $materials->get($row['raw_material_id']);
                if (! $material) {
                    throw ValidationException::withMessages([
                        'items' => ['Bahan baku tidak ditemukan.'],
                    ]);
                }

                $qty = round((float) ($row['qty'] ?? 0), 3);
                if ($qty <= 0) {
                    throw ValidationException::withMessages([
                        'items' => ["Takaran untuk {$material->name} harus lebih dari 0."],
                    ]);
                }

                $unit = trim((string) ($row['unit'] ?? $material->unit));
                // Validate compatibility before saving
                $this->convertUnit($qty, $unit, $material->unit);

                // Hybrid Standard Costing: allow setting/updating standard_cost directly from recipe modal
                if (array_key_exists('standard_cost', $row) && $row['standard_cost'] !== null && $row['standard_cost'] !== '') {
                    $newStandardCost = round(max(0.0, (float) $row['standard_cost']), 4);
                    if (abs((float) $material->standard_cost - $newStandardCost) >= 0.0001) {
                        $material->standard_cost = $newStandardCost;
                        $material->save();
                        $updatedMaterials[$material->id] = $material;
                    }
                }

                $temp = strtolower(trim((string) ($row['variant_temperature'] ?? RecipeItem::TEMP_ALL)));
                if (! in_array($temp, [RecipeItem::TEMP_ALL, RecipeItem::TEMP_HOT, RecipeItem::TEMP_ICE], true)) {
                    $temp = RecipeItem::TEMP_ALL;
                }

                $validatedRows[] = [
                    'raw_material_id' => $material->id,
                    'qty' => $qty,
                    'unit' => $unit,
                    'variant_temperature' => $temp,
                    'notes' => isset($row['notes']) ? trim((string) $row['notes']) ?: null : null,
                ];
            }

            if ($hasBufferKey) {
                $owner->hpp_buffer_pct = $hppBufferPct !== null ? round(max(0.0, $hppBufferPct), 2) : null;
                $owner->save();
            }

            $owner->recipeItems()->delete();

            foreach ($validatedRows as $row) {
                $owner->recipeItems()->create($row);
            }

            $owner->unsetRelation('recipeItems');
            $owner->load('recipeItems.rawMaterial');

            $this->syncHppForOwner($owner);

            // Sync all other products/addons that share any raw material whose standard_cost was updated
            foreach ($updatedMaterials as $mat) {
                $this->syncHppByRawMaterial($mat);
            }

            return $this->getRecipeSummary($owner->fresh('recipeItems.rawMaterial'));
        });
    }

    /**
     * Sync base hpp_price on a Product or ProductAddon if it has recipe items.
     * Leaves manual hpp_price intact when owner has no recipe.
     */
    public function syncHppForOwner(Product|ProductAddon $owner): float
    {
        $owner->loadMissing('recipeItems.rawMaterial');
        if ($owner->recipeItems->isEmpty()) {
            return (float) $owner->hpp_price;
        }

        $calc = $this->calculateItemHpp($owner->recipeItems, RecipeItem::TEMP_HOT);
        $newHpp = round((float) $calc['unit_hpp'], 2);

        if (abs((float) $owner->hpp_price - $newHpp) >= 0.01) {
            $owner->hpp_price = $newHpp;
            $owner->save();
        }

        return $newHpp;
    }

    /**
     * Recalculate base hpp_price for all Products and ProductAddons using the given RawMaterial.
     */
    public function syncHppByRawMaterial(RawMaterial $rawMaterial): void
    {
        $productIds = RecipeItem::where('raw_material_id', $rawMaterial->id)
            ->where('recipeable_type', Product::class)
            ->pluck('recipeable_id')
            ->unique();

        if ($productIds->isNotEmpty()) {
            Product::with('recipeItems.rawMaterial')
                ->whereIn('id', $productIds)
                ->get()
                ->each(fn (Product $p) => $this->syncHppForOwner($p));
        }

        $addonIds = RecipeItem::where('raw_material_id', $rawMaterial->id)
            ->where('recipeable_type', ProductAddon::class)
            ->pluck('recipeable_id')
            ->unique();

        if ($addonIds->isNotEmpty()) {
            ProductAddon::with('recipeItems.rawMaterial')
                ->whereIn('id', $addonIds)
                ->get()
                ->each(fn (ProductAddon $a) => $this->syncHppForOwner($a));
        }
    }

    /**
     * Attach recipe metadata (has_recipe, recipe_count, hpp_hot, hpp_ice, buffered HPP, price alert) to safe array.
     */
    public function buildRecipeMeta(Product|ProductAddon $owner, bool $canSeeHpp): array
    {
        $items = $owner->relationLoaded('recipeItems') ? $owner->recipeItems : $owner->recipeItems()->with('rawMaterial')->get();
        $hasRecipe = $items->isNotEmpty();

        $meta = [
            'has_recipe' => $hasRecipe,
            'recipe_count' => $items->count(),
        ];

        if ($canSeeHpp) {
            $bufferPct = $this->resolveBufferPct($owner);
            $meta['effective_hpp_buffer_pct'] = $bufferPct;

            if ($hasRecipe) {
                $hot = $this->calculateItemHpp($items, RecipeItem::TEMP_HOT)['unit_hpp'];
                $ice = $this->calculateItemHpp($items, RecipeItem::TEMP_ICE)['unit_hpp'];
                $meta['hpp_hot'] = $hot;
                $meta['hpp_ice'] = $ice;
                $meta['hpp_hot_buffered'] = $this->applyBuffer($hot, $bufferPct);
                $meta['hpp_ice_buffered'] = $this->applyBuffer($ice, $bufferPct);
                $meta['has_price_alert'] = $items->contains(function (RecipeItem $item) {
                    $m = $item->rawMaterial;
                    return $m && ((float) $m->last_buy_price > (float) $m->standard_cost + 0.0001);
                });
            } else {
                $base = (float) $owner->hpp_price;
                $meta['hpp_hot'] = $base;
                $meta['hpp_ice'] = $base;
                $meta['hpp_hot_buffered'] = $this->applyBuffer($base, $bufferPct);
                $meta['hpp_ice_buffered'] = $this->applyBuffer($base, $bufferPct);
                $meta['has_price_alert'] = false;
            }
        }

        return $meta;
    }
}
