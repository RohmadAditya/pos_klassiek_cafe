<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class WarehouseMovement extends Model
{
    protected $fillable = [
        'raw_material_id',
        'user_id',
        'type',
        'reference_type',
        'reference_id',
        'qty',
        'stock_before',
        'stock_after',
        'notes',
    ];

    protected $casts = [
        'qty' => 'float',
        'stock_before' => 'float',
        'stock_after' => 'float',
    ];

    public function rawMaterial(): BelongsTo
    {
        return $this->belongsTo(RawMaterial::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
