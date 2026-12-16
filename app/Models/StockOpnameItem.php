<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StockOpnameItem extends Model
{
    protected $fillable = [
        'stock_opname_id',
        'raw_material_id',
        'system_stock',
        'physical_stock',
        'variance_qty',
        'unit_cost',
        'variance_value',
    ];

    protected $casts = [
        'system_stock' => 'float',
        'physical_stock' => 'float',
        'variance_qty' => 'float',
        'unit_cost' => 'float',
        'variance_value' => 'float',
    ];

    public function stockOpname(): BelongsTo
    {
        return $this->belongsTo(StockOpname::class);
    }

    public function rawMaterial(): BelongsTo
    {
        return $this->belongsTo(RawMaterial::class);
    }
}
