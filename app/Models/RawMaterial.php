<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class RawMaterial extends Model
{
    protected $fillable = ['code', 'name', 'unit', 'current_stock', 'min_stock', 'last_buy_price', 'standard_cost'];

    protected $casts = [
        'current_stock' => 'float',
        'min_stock' => 'float',
        'last_buy_price' => 'float',
        'standard_cost' => 'float',
    ];

    public function movements(): HasMany
    {
        return $this->hasMany(WarehouseMovement::class);
    }

    public function recipeItems(): HasMany
    {
        return $this->hasMany(RecipeItem::class);
    }

    public function stockStatus(): string
    {
        if ($this->current_stock <= 0) {
            return 'Habis';
        }
        if ($this->current_stock <= $this->min_stock) {
            return 'Menipis';
        }
        return 'Aman';
    }
}
