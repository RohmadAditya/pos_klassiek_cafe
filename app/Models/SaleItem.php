<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SaleItem extends Model
{
    protected $fillable = [
        'sale_id',
        'product_id',
        'product_name',
        'variants_json',
        'consumed_materials_json',
        'qty',
        'unit_hpp_price',
        'unit_price',
        'subtotal',
    ];

    protected $casts = [
        'variants_json' => 'array',
        'consumed_materials_json' => 'array',
        'qty' => 'integer',
        'unit_hpp_price' => 'float',
        'unit_price' => 'float',
        'subtotal' => 'float',
    ];

    public function sale(): BelongsTo
    {
        return $this->belongsTo(Sale::class);
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }
}
