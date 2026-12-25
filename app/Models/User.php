<?php

namespace App\Models;

use App\Services\PermissionRegistry;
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
        'permissions',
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
            'permissions' => 'array',
            'is_active' => 'boolean',
        ];
    }

    public function hasRole(string ...$roles): bool
    {
        return in_array($this->role, $roles, true);
    }

    public function hasCustomPermissions(): bool
    {
        return $this->role !== self::ROLE_SUPERADMIN && is_array($this->permissions);
    }

    /**
     * Effective normalized permissions for this user.
     * - Superadmin always has full access (locked).
     * - When `permissions` is null, fall back to the default preset for `role`.
     * - Otherwise use the customized list stored on the user.
     *
     * @return string[]
     */
    public function effectivePermissions(): array
    {
        if ($this->role === self::ROLE_SUPERADMIN) {
            return PermissionRegistry::allKeys();
        }

        if (is_array($this->permissions)) {
            return PermissionRegistry::normalize($this->permissions);
        }

        return PermissionRegistry::defaultPermissionsForRole($this->role);
    }

    /**
     * Check if the user has at least one of the given permissions (OR logic).
     */
    public function hasPermission(string ...$permissions): bool
    {
        if ($this->role === self::ROLE_SUPERADMIN) {
            return true;
        }

        if (empty($permissions)) {
            return true;
        }

        $effective = $this->effectivePermissions();
        foreach ($permissions as $permission) {
            if (in_array($permission, $effective, true)) {
                return true;
            }
        }

        return false;
    }

    public function canAccessModule(string $module, string $action = 'read'): bool
    {
        return $this->hasPermission("{$module}.{$action}");
    }

    public function canSeeHpp(): bool
    {
        return $this->hasPermission('special.see_hpp');
    }

    public function canAuthorizeVoid(): bool
    {
        return $this->is_active
            && $this->hasPermission('special.authorize_void')
            && ! empty($this->void_pin_hash);
    }
}
