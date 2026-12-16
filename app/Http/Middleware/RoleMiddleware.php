<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class RoleMiddleware
{
    public function handle(Request $request, Closure $next, string ...$roles): Response
    {
        $user = $request->user();

        if (! $user || ! $user->is_active) {
            if ($request->expectsJson() || $request->is('api/*')) {
                return response()->json(['message' => 'Unauthenticated or inactive account.'], 401);
            }
            return redirect()->route('login');
        }

        if (! empty($roles) && ! in_array($user->role, $roles, true)) {
            if ($request->expectsJson() || $request->is('api/*')) {
                return response()->json([
                    'message' => '403 Forbidden: Peran Anda tidak memiliki akses ke modul ini.',
                ], 403);
            }
            abort(403, '403 Forbidden: Peran Anda tidak memiliki akses ke modul ini.');
        }

        return $next($request);
    }
}
