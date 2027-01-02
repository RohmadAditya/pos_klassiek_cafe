<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $trustedProxies = config('app.trusted_proxies');
        if (is_string($trustedProxies) && trim($trustedProxies) !== '') {
            $proxies = trim($trustedProxies) === '*'
                ? '*'
                : array_values(array_filter(array_map('trim', explode(',', $trustedProxies))));
            TrustProxies::at($proxies);
        } else {
            TrustProxies::flushState();
        }
        RateLimiter::for('login', function (Request $request) {
            $email = Str::lower((string) $request->input('email', ''));
            $throttleResponse = fn (Request $req, array $headers) => response()->json([
                'message' => 'Terlalu banyak percobaan login. Silakan tunggu beberapa saat sebelum mencoba lagi.',
            ], 429, $headers);

            return [
                Limit::perMinute(5)->by($email . '|' . $request->ip())->response($throttleResponse),
                Limit::perMinute(20)->by($request->ip())->response($throttleResponse),
            ];
        });

        RateLimiter::for('void-pin', function (Request $request) {
            $key = ($request->user()?->id ?: 'guest') . '|' . $request->ip();

            return Limit::perMinute(5)->by($key)->response(fn (Request $req, array $headers) => response()->json([
                'message' => 'Terlalu banyak percobaan PIN Void. Silakan tunggu beberapa saat sebelum mencoba lagi.',
            ], 429, $headers));
        });
    }
}
