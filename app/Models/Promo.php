<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Promo extends Model
{
    protected $fillable = [
        'code',
        'name',
        'discount_type',
        'discount_value',
        'min_purchase',
        'valid_from',
        'valid_until',
        'is_active',
    ];

    protected $casts = [
        'discount_value' => 'float',
        'min_purchase' => 'float',
        'valid_from' => 'date:Y-m-d',
        'valid_until' => 'date:Y-m-d',
        'is_active' => 'boolean',
    ];
}
