<?php

namespace App\Models;

use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    public const ROLE_SUPERADMIN = 'superadmin';
    public const ROLE_OWNER = 'owner';
    public const ROLE_SPV = 'spv';
    public const ROLE_KASIR = 'kasir';

    protected $fillable = [
        'name',
        'email',
        'password',
        'role',
        'void_pin_hash',
        'is_active',
    ];

    protected $hidden = [
        'password',
        'void_pin_hash',
        'remember_token',
    ];

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'is_active' => 'boolean',
        ];
    }

    public function hasRole(string ...$roles): bool
    {
        return in_array($this->role, $roles, true);
    }

    public function canSeeHpp(): bool
    {
        return $this->hasRole(self::ROLE_SUPERADMIN, self::ROLE_OWNER);
    }

    public function canAuthorizeVoid(): bool
    {
        return $this->is_active
            && $this->hasRole(self::ROLE_SUPERADMIN, self::ROLE_OWNER, self::ROLE_SPV)
            && ! empty($this->void_pin_hash);
    }
}
