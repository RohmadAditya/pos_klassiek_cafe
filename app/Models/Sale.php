<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Sale extends Model
{
    protected $fillable = [
        'client_uuid',
        'invoice_no',
        'order_type',
        'takeaway_channel',
        'table_no',
        'pax_count',
        'customer_name',
        'customer_whatsapp',
        'shift_id',
        'user_id',
        'payment_method_id',
        'promo_id',
        'subtotal',
        'discount_amount',
        'tax_amount',
        'grand_total',
        'paid_amount',
        'change_amount',
        'status',
        'voided_by',
        'void_authorized_by',
        'void_reason',
        'voided_at',
        'stock_restored_at',
        'synced_at',
    ];

    protected $casts = [
        'pax_count' => 'integer',
        'subtotal' => 'float',
        'discount_amount' => 'float',
        'tax_amount' => 'float',
        'grand_total' => 'float',
        'paid_amount' => 'float',
        'change_amount' => 'float',
        'voided_at' => 'datetime',
        'stock_restored_at' => 'datetime',
        'synced_at' => 'datetime',
    ];

    public function items(): HasMany
    {
        return $this->hasMany(SaleItem::class);
    }

    public function shift(): BelongsTo
    {
        return $this->belongsTo(Shift::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function paymentMethod(): BelongsTo
    {
        return $this->belongsTo(PaymentMethod::class);
    }

    public function promo(): BelongsTo
    {
        return $this->belongsTo(Promo::class);
    }

    public function voidedByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'voided_by');
    }

    public function voidAuthorizedByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'void_authorized_by');
    }
}
