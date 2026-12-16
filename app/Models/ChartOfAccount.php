<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class ChartOfAccount extends Model
{
    protected $fillable = ['code', 'name', 'category', 'is_system'];

    protected $casts = [
        'is_system' => 'boolean',
    ];

    public function cashBankAccounts(): HasMany
    {
        return $this->hasMany(CashBankAccount::class, 'coa_id');
    }

    public function ledgerEntries(): HasMany
    {
        return $this->hasMany(LedgerEntry::class, 'coa_id');
    }
}
