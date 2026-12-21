<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphMany;

class Product extends Model
{
    protected $fillable = [
        'category_id',
        'sku',
        'name',
        'image_path',
        'image_size_kb',
        'hpp_price',
        'price',
        'has_variants',
        'is_available',
    ];

    protected $casts = [
        'image_size_kb' => 'integer',
        'hpp_price' => 'float',
        'price' => 'float',
        'has_variants' => 'boolean',
        'is_available' => 'boolean',
    ];

    public function category(): BelongsTo
    {
        return $this->belongsTo(Category::class);
    }

    public function recipeItems(): MorphMany
    {
        return $this->morphMany(RecipeItem::class, 'recipeable');
    }

    public function toSafeArray(bool $canSeeHpp): array
    {
        $data = [
            'id' => $this->id,
            'category_id' => $this->category_id,
            'category_name' => $this->category?->name,
            'badge_color' => $this->category?->badge_color ?? '#B87A3D',
            'sku' => $this->sku,
            'name' => $this->name,
            'image_path' => $this->image_path,
            'image_url' => $this->image_path ? asset('storage/' . ltrim($this->image_path, '/')) : null,
            'image_size_kb' => $this->image_size_kb,
            'price' => (float) $this->price,
            'has_variants' => $this->has_variants,
            'is_available' => $this->is_available,
        ];

        $meta = app(\App\Services\RecipeService::class)->buildRecipeMeta($this, $canSeeHpp);
        $data['has_recipe'] = $meta['has_recipe'];
        $data['recipe_count'] = $meta['recipe_count'];

        if ($canSeeHpp) {
            $hpp = (float) $this->hpp_price;
            $price = (float) $this->price;
            $margin = $price - $hpp;
            $marginPct = $price > 0 ? round(($margin / $price) * 100, 1) : 0.0;
            $data['hpp_price'] = $hpp;
            $data['hpp_hot'] = $meta['hpp_hot'];
            $data['hpp_ice'] = $meta['hpp_ice'];
            $data['gross_margin'] = $margin;
            $data['gross_margin_pct'] = $marginPct;
        }

        return $data;
    }
}
