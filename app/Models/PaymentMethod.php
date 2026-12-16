<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PaymentMethod extends Model
{
    protected $fillable = ['cash_bank_account_id', 'name', 'cash_flow_type', 'is_active'];

    protected $casts = [
        'is_active' => 'boolean',
    ];

    public function cashBankAccount(): BelongsTo
    {
        return $this->belongsTo(CashBankAccount::class);
    }
}
