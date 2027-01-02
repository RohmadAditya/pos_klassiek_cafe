<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\MorphMany;

class ProductAddon extends Model
{
    protected $fillable = ['name', 'hpp_price', 'hpp_buffer_pct', 'sell_price', 'is_active'];

    protected $casts = [
        'hpp_price' => 'float',
        'hpp_buffer_pct' => 'float',
        'sell_price' => 'float',
        'is_active' => 'boolean',
    ];

    public function recipeItems(): MorphMany
    {
        return $this->morphMany(RecipeItem::class, 'recipeable');
    }

    public function toSafeArray(bool $canSeeHpp): array
    {
        $meta = app(\App\Services\RecipeService::class)->buildRecipeMeta($this, $canSeeHpp);

        $data = [
            'id' => $this->id,
            'name' => $this->name,
            'sell_price' => (float) $this->sell_price,
            'is_active' => $this->is_active,
            'has_recipe' => $meta['has_recipe'],
            'recipe_count' => $meta['recipe_count'],
        ];

        if ($canSeeHpp) {
            $hpp = (float) $this->hpp_price;
            $sellPrice = (float) $this->sell_price;
            $bufferPct = $meta['effective_hpp_buffer_pct'];
            $hppBuffered = round($hpp * (1 + ($bufferPct / 100)), 2);
            $safeMargin = round($sellPrice - $hppBuffered, 2);
            $safeMarginPct = $sellPrice > 0 ? round(($safeMargin / $sellPrice) * 100, 1) : 0.0;

            $data['hpp_price'] = $hpp;
            $data['hpp_hot'] = $meta['hpp_hot'];
            $data['hpp_ice'] = $meta['hpp_ice'];
            $data['hpp_buffer_pct'] = $this->hpp_buffer_pct !== null ? (float) $this->hpp_buffer_pct : null;
            $data['effective_hpp_buffer_pct'] = $bufferPct;
            $data['hpp_buffered'] = $hppBuffered;
            $data['hpp_hot_buffered'] = $meta['hpp_hot_buffered'];
            $data['hpp_ice_buffered'] = $meta['hpp_ice_buffered'];
            $data['safe_margin'] = $safeMargin;
            $data['safe_margin_pct'] = $safeMarginPct;
            $data['has_price_alert'] = $meta['has_price_alert'];
        }

        return $data;
    }
}
