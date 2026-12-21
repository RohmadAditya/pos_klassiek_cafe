<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphTo;

class RecipeItem extends Model
{
    public const TEMP_ALL = 'all';
    public const TEMP_HOT = 'hot';
    public const TEMP_ICE = 'ice';

    protected $fillable = [
        'recipeable_type',
        'recipeable_id',
        'raw_material_id',
        'qty',
        'unit',
        'variant_temperature',
        'notes',
    ];

    protected $casts = [
        'qty' => 'float',
    ];

    public function recipeable(): MorphTo
    {
        return $this->morphTo();
    }

    public function rawMaterial(): BelongsTo
    {
        return $this->belongsTo(RawMaterial::class);
    }
}
