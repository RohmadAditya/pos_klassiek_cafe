<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Purchase extends Model
{
    protected $fillable = [
        'client_uuid',
        'purchase_no',
        'purchase_date',
        'supplier_id',
        'shift_id',
        'user_id',
        'cash_bank_account_id',
        'expense_type',
        'expense_notes',
        'funding_source',
        'total_amount',
        'status',
        'voided_by',
        'void_authorized_by',
        'void_reason',
        'voided_at',
    ];

    protected $casts = [
        'purchase_date' => 'datetime',
        'total_amount' => 'float',
        'voided_at' => 'datetime',
    ];

    public function items(): HasMany
    {
        return $this->hasMany(PurchaseItem::class);
    }

    public function supplier(): BelongsTo
    {
        return $this->belongsTo(Supplier::class);
    }

    public function shift(): BelongsTo
    {
        return $this->belongsTo(Shift::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function cashBankAccount(): BelongsTo
    {
        return $this->belongsTo(CashBankAccount::class);
    }

    public function voidAuthorizedByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'void_authorized_by');
    }
}
