<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\MorphMany;

class ProductAddon extends Model
{
    protected $fillable = ['name', 'hpp_price', 'sell_price', 'is_active'];

    protected $casts = [
        'hpp_price' => 'float',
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
            $data['hpp_price'] = (float) $this->hpp_price;
            $data['hpp_hot'] = $meta['hpp_hot'];
            $data['hpp_ice'] = $meta['hpp_ice'];
        }

        return $data;
    }
}
