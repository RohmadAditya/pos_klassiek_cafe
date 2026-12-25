<?php

namespace App\Services;

class PermissionRegistry
{
    public const ROLE_SUPERADMIN = 'superadmin';
    public const ROLE_OWNER = 'owner';
    public const ROLE_SPV = 'spv';
    public const ROLE_KASIR = 'kasir';

    /**
     * Module definitions grouped like the sidebar navigation.
     * Each action in `actions` is one of: create, read, update, delete.
     */
    public static function moduleGroups(): array
    {
        return [
            [
                'key' => 'main',
                'title' => 'Utama',
                'modules' => [
                    ['key' => 'dashboard', 'label' => 'Dashboard', 'actions' => ['read']],
                ],
            ],
            [
                'key' => 'ops',
                'title' => 'Operasional',
                'modules' => [
                    ['key' => 'pos', 'label' => 'Kasir (POS)', 'actions' => ['create', 'read']],
                    ['key' => 'history', 'label' => 'Riwayat & Void', 'actions' => ['read', 'delete'], 'action_labels' => ['delete' => 'Void']],
                    ['key' => 'shift', 'label' => 'Buka / Tutup Shift', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'purchases_non_stock', 'label' => 'Operasional Harian', 'actions' => ['create', 'read', 'update', 'delete']],
                ],
            ],
            [
                'key' => 'logistics',
                'title' => 'Logistik & Inventori',
                'modules' => [
                    ['key' => 'purchases_stock_in', 'label' => 'Stock In Bahan Baku', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'warehouse', 'label' => 'Stok Gudang', 'actions' => ['read']],
                    ['key' => 'warehouse_stock_out', 'label' => 'Stock Out Bahan Baku', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'warehouse_opname', 'label' => 'Stok Opname', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'warehouse_movements', 'label' => 'Kartu Mutasi Gudang', 'actions' => ['read']],
                ],
            ],
            [
                'key' => 'master',
                'title' => 'Data Master',
                'modules' => [
                    ['key' => 'master_categories', 'label' => 'Master Kategori', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'master_products', 'label' => 'Master Menu & Produk', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'master_raw_materials', 'label' => 'Master Bahan Baku', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'master_promos', 'label' => 'Master Promo', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'master_suppliers', 'label' => 'Master Supplier', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'master_payment_methods', 'label' => 'Master Metode Bayar', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'master_addons', 'label' => 'Master Varian & Add-On', 'actions' => ['create', 'read', 'update', 'delete']],
                ],
            ],
            [
                'key' => 'reports',
                'title' => 'Laporan',
                'modules' => [
                    ['key' => 'reports', 'label' => 'Pusat Laporan', 'actions' => ['read']],
                ],
            ],
            [
                'key' => 'system',
                'title' => 'Sistem & Audit',
                'modules' => [
                    ['key' => 'users', 'label' => 'Manajemen Pengguna', 'actions' => ['create', 'read', 'update', 'delete']],
                    ['key' => 'settings', 'label' => 'Pengaturan Sistem', 'actions' => ['read', 'update']],
                    ['key' => 'activity_log', 'label' => 'Log Aktivitas', 'actions' => ['read']],
                ],
            ],
        ];
    }

    /**
     * Special privileges beyond standard module CRUD.
     */
    public static function specialPermissions(): array
    {
        return [
            [
                'key' => 'special.see_hpp',
                'label' => 'Lihat HPP & Laporan Keuangan Sensitif',
                'description' => 'Menampilkan HPP, Margin, Laba Rugi, Buku Besar, dan Analisis HPP.',
            ],
            [
                'key' => 'special.manage_recipes',
                'label' => 'Kelola Resep Produk & Add-On',
                'description' => 'Melihat dan mengubah takaran resep (BOM) pada menu & add-on.',
            ],
            [
                'key' => 'special.approve_opname',
                'label' => 'Approve / Sahkan Stok Opname',
                'description' => 'Mengesahkan hasil stok opname dan menyesuaikan stok sistem.',
            ],
            [
                'key' => 'special.authorize_void',
                'label' => 'Otorisasi Void & PIN Void',
                'description' => 'Dapat memiliki PIN Void dan mengotorisasi pembatalan transaksi/operasional.',
            ],
            [
                'key' => 'special.system_maintenance',
                'label' => 'Backup JSON & Reset Data Default',
                'description' => 'Mengunduh backup JSON dan melakukan reset data operasional sistem.',
            ],
        ];
    }

    /**
     * Flat list of every valid permission key.
     *
     * @return string[]
     */
    public static function allKeys(): array
    {
        $keys = [];
        foreach (self::moduleGroups() as $group) {
            foreach ($group['modules'] as $module) {
                foreach ($module['actions'] as $action) {
                    $keys[] = "{$module['key']}.{$action}";
                }
            }
        }
        foreach (self::specialPermissions() as $special) {
            $keys[] = $special['key'];
        }

        return $keys;
    }

    /**
     * Map of module key => allowed actions.
     *
     * @return array<string, string[]>
     */
    public static function moduleActionMap(): array
    {
        $map = [];
        foreach (self::moduleGroups() as $group) {
            foreach ($group['modules'] as $module) {
                $map[$module['key']] = $module['actions'];
            }
        }

        return $map;
    }

    /**
     * Default permission presets per role matching the existing RBAC behavior.
     *
     * @return string[]
     */
    public static function defaultPermissionsForRole(string $role): array
    {
        if ($role === self::ROLE_SUPERADMIN) {
            return self::allKeys();
        }

        if ($role === self::ROLE_OWNER) {
            return array_values(array_filter(
                self::allKeys(),
                fn (string $key) => $key !== 'special.system_maintenance'
            ));
        }

        if ($role === self::ROLE_SPV) {
            return [
                'dashboard.read',
                'pos.create', 'pos.read',
                'history.read', 'history.delete',
                'shift.create', 'shift.read', 'shift.update',
                'purchases_non_stock.create', 'purchases_non_stock.read', 'purchases_non_stock.update', 'purchases_non_stock.delete',
                'purchases_stock_in.create', 'purchases_stock_in.read', 'purchases_stock_in.update', 'purchases_stock_in.delete',
                'warehouse.read',
                'warehouse_stock_out.create', 'warehouse_stock_out.read', 'warehouse_stock_out.update', 'warehouse_stock_out.delete',
                'warehouse_opname.create', 'warehouse_opname.read', 'warehouse_opname.update', 'warehouse_opname.delete',
                'warehouse_movements.read',
                'master_categories.read',
                'master_products.read', 'master_products.update',
                'master_raw_materials.create', 'master_raw_materials.read', 'master_raw_materials.update', 'master_raw_materials.delete',
                'master_promos.create', 'master_promos.read', 'master_promos.update', 'master_promos.delete',
                'master_suppliers.read',
                'master_payment_methods.read',
                'master_addons.read',
                'reports.read',
                'special.approve_opname',
                'special.authorize_void',
            ];
        }

        // Default: kasir
        return [
            'pos.create', 'pos.read',
            'history.read', 'history.delete',
            'shift.create', 'shift.read', 'shift.update',
            'purchases_non_stock.create', 'purchases_non_stock.read', 'purchases_non_stock.delete',
            'warehouse.read',
            'warehouse_stock_out.create', 'warehouse_stock_out.read', 'warehouse_stock_out.update', 'warehouse_stock_out.delete',
        ];
    }

    /**
     * All role presets keyed by role name.
     *
     * @return array<string, string[]>
     */
    public static function rolePresets(): array
    {
        return [
            self::ROLE_SUPERADMIN => self::defaultPermissionsForRole(self::ROLE_SUPERADMIN),
            self::ROLE_OWNER => self::defaultPermissionsForRole(self::ROLE_OWNER),
            self::ROLE_SPV => self::defaultPermissionsForRole(self::ROLE_SPV),
            self::ROLE_KASIR => self::defaultPermissionsForRole(self::ROLE_KASIR),
        ];
    }

    /**
     * Normalize a raw list of permission keys:
     * - keep only valid keys
     * - auto-include `module.read` whenever `create`, `update`, or `delete` is granted
     * - deduplicate and preserve canonical ordering
     *
     * @param  array<int, string>  $permissions
     * @return string[]
     */
    public static function normalize(array $permissions): array
    {
        $validSet = array_flip(self::allKeys());
        $moduleActions = self::moduleActionMap();
        $selected = [];

        foreach ($permissions as $key) {
            if (! is_string($key)) {
                continue;
            }
            $key = trim($key);
            if (! isset($validSet[$key])) {
                continue;
            }
            $selected[$key] = true;

            if (! str_starts_with($key, 'special.') && str_contains($key, '.')) {
                [$module, $action] = explode('.', $key, 2);
                if ($action !== 'read' && isset($moduleActions[$module]) && in_array('read', $moduleActions[$module], true)) {
                    $selected["{$module}.read"] = true;
                }
            }
        }

        // Return in canonical order
        $normalized = [];
        foreach (self::allKeys() as $key) {
            if (isset($selected[$key])) {
                $normalized[] = $key;
            }
        }

        return $normalized;
    }

    /**
     * Metadata payload for the frontend Permissions modal.
     */
    public static function metaPayload(bool $includeSuperadmin = true): array
    {
        $roles = $includeSuperadmin
            ? [self::ROLE_SUPERADMIN, self::ROLE_OWNER, self::ROLE_SPV, self::ROLE_KASIR]
            : [self::ROLE_OWNER, self::ROLE_SPV, self::ROLE_KASIR];

        $presets = [];
        foreach ($roles as $role) {
            $presets[$role] = self::defaultPermissionsForRole($role);
        }

        return [
            'groups' => self::moduleGroups(),
            'special' => self::specialPermissions(),
            'roles' => $roles,
            'presets' => $presets,
        ];
    }
}
