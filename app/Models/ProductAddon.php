<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ProductAddon extends Model
{
    protected $fillable = ['name', 'hpp_price', 'sell_price', 'is_active'];

    protected $casts = [
        'hpp_price' => 'float',
        'sell_price' => 'float',
        'is_active' => 'boolean',
    ];

    public function toSafeArray(bool $canSeeHpp): array
    {
        $data = [
            'id' => $this->id,
            'name' => $this->name,
            'sell_price' => (float) $this->sell_price,
            'is_active' => $this->is_active,
        ];

        if ($canSeeHpp) {
            $data['hpp_price'] = (float) $this->hpp_price;
        }

        return $data;
    }
}
