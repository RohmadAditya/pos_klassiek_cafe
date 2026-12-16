<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

class VoidPinService
{
    /**
     * Verify a 4-6 digit Void Authorization PIN against active SPV, Owner, or Superadmin accounts.
     */
    public function authorize(string $pin): User
    {
        $pin = trim($pin);
        if (! preg_match('/^\d{4,6}$/', $pin)) {
            throw ValidationException::withMessages([
                'pin' => ['PIN Otorisasi Void harus terdiri dari 4 sampai 6 digit angka.'],
            ]);
        }

        $authorizers = User::query()
            ->where('is_active', true)
            ->whereIn('role', [User::ROLE_SUPERADMIN, User::ROLE_OWNER, User::ROLE_SPV])
            ->whereNotNull('void_pin_hash')
            ->get();

        foreach ($authorizers as $authorizer) {
            if (Hash::check($pin, $authorizer->void_pin_hash)) {
                return $authorizer;
            }
        }

        throw ValidationException::withMessages([
            'pin' => ['PIN Otorisasi Void tidak valid atau tidak berwenang.'],
        ]);
    }
}
