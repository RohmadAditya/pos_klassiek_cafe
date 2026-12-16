<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class LedgerEntry extends Model
{
    protected $fillable = [
        'coa_id',
        'entry_date',
        'reference_no',
        'source_type',
        'source_id',
        'account_name',
        'debit',
        'credit',
        'description',
    ];

    protected $casts = [
        'entry_date' => 'datetime',
        'debit' => 'float',
        'credit' => 'float',
    ];

    public function coa(): BelongsTo
    {
        return $this->belongsTo(ChartOfAccount::class, 'coa_id');
    }
}
