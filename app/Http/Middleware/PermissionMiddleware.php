<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class PermissionMiddleware
{
    public function handle(Request $request, Closure $next, string ...$permissions): Response
    {
        $user = $request->user();

        if (! $user || ! $user->is_active) {
            if ($request->expectsJson() || $request->is('api/*')) {
                return response()->json(['message' => 'Unauthenticated or inactive account.'], 401);
            }
            return redirect()->route('login');
        }

        if (! empty($permissions) && ! $user->hasPermission(...$permissions)) {
            if ($request->expectsJson() || $request->is('api/*')) {
                return response()->json([
                    'message' => '403 Forbidden: Anda tidak memiliki akses ke modul/aksi ini.',
                ], 403);
            }
            abort(403, '403 Forbidden: Anda tidak memiliki akses ke modul/aksi ini.');
        }

        return $next($request);
    }
}
