<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;

class VoidPinService
{
    public const MAX_FAILED_ATTEMPTS = 5;
    public const DECAY_SECONDS = 60;

    /**
     * Verify a 4-6 digit Void Authorization PIN against active accounts with `special.authorize_void`.
     */
    public function authorize(string $pin): User
    {
        $throttleKey = $this->throttleKey();

        if ($throttleKey && RateLimiter::tooManyAttempts($throttleKey, self::MAX_FAILED_ATTEMPTS)) {
            $seconds = RateLimiter::availableIn($throttleKey);
            throw new TooManyRequestsHttpException(
                $seconds,
                "Terlalu banyak percobaan PIN Void yang salah. Coba lagi dalam {$seconds} detik."
            );
        }

        $pin = trim($pin);
        if (! preg_match('/^\d{4,6}$/', $pin)) {
            if ($throttleKey) {
                RateLimiter::hit($throttleKey, self::DECAY_SECONDS);
            }
            throw ValidationException::withMessages([
                'pin' => ['PIN Otorisasi Void harus terdiri dari 4 sampai 6 digit angka.'],
            ]);
        }

        $authorizers = User::query()
            ->where('is_active', true)
            ->whereNotNull('void_pin_hash')
            ->get();

        foreach ($authorizers as $authorizer) {
            if ($authorizer->canAuthorizeVoid() && Hash::check($pin, $authorizer->void_pin_hash)) {
                if ($throttleKey) {
                    RateLimiter::clear($throttleKey);
                }
                return $authorizer;
            }
        }

        if ($throttleKey) {
            RateLimiter::hit($throttleKey, self::DECAY_SECONDS);
        }

        throw ValidationException::withMessages([
            'pin' => ['PIN Otorisasi Void tidak valid atau tidak berwenang.'],
        ]);
    }

    private function throttleKey(): ?string
    {
        $req = request();
        if (! $req) {
            return null;
        }
        $actorId = $req->user()?->id ?: 'guest';

        return "void-pin-fail:{$actorId}|{$req->ip()}";
    }
}
