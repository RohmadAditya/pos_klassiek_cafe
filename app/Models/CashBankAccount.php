<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class CashBankAccount extends Model
{
    protected $fillable = [
        'coa_id',
        'name',
        'account_type',
        'account_number',
        'current_balance',
        'is_active',
    ];

    protected $casts = [
        'current_balance' => 'float',
        'is_active' => 'boolean',
    ];

    public function coa(): BelongsTo
    {
        return $this->belongsTo(ChartOfAccount::class, 'coa_id');
    }

    public function paymentMethods(): HasMany
    {
        return $this->hasMany(PaymentMethod::class);
    }
}
