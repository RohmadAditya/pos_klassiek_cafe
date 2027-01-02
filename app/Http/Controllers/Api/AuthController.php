<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CashBankAccount;
use App\Models\Category;
use App\Models\PaymentMethod;
use App\Models\Product;
use App\Models\ProductAddon;
use App\Models\Promo;
use App\Models\RawMaterial;
use App\Models\Sale;
use App\Models\Setting;
use App\Models\Shift;
use App\Models\Supplier;
use App\Models\User;
use App\Services\PosTransactionService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;

class AuthController extends Controller
{
    public function login(Request $request): JsonResponse
    {
        $credentials = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $user = User::where('email', $credentials['email'])->first();

        if (! $user || ! Hash::check($credentials['password'], $user->password)) {
            return response()->json([
                'message' => 'Email atau kata sandi salah.',
            ], 422);
        }

        if (! $user->is_active) {
            return response()->json([
                'message' => 'Akun pengguna sedang dinonaktifkan.',
            ], 403);
        }

        if ($request->hasSession()) {
            Auth::login($user);
            $request->session()->regenerate();
        }

        $token = $user->createToken('klassiek-pwa')->plainTextToken;

        return response()->json([
            'token' => $token,
            'user' => $this->formatUser($user),
            'bootstrap' => $this->buildBootstrapPayload($user),
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $user = $request->user();
        if ($user && $user->currentAccessToken()) {
            $user->currentAccessToken()->delete();
        }

        if ($request->hasSession()) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return response()->json(['message' => 'Berhasil keluar dari sistem.']);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json([
            'user' => $this->formatUser($request->user()),
        ]);
    }

    public function bootstrap(Request $request): JsonResponse
    {
        return response()->json($this->buildBootstrapPayload($request->user()));
    }

    public function buildBootstrapPayload(User $user): array
    {
        $canSeeHpp = $user->canSeeHpp();
        $posService = app(PosTransactionService::class);

        $activeShift = Shift::with('user')->where('status', 'open')->latest('opened_at')->first();
        $activeShiftData = null;
        if ($activeShift) {
            $activeShiftData = [
                'id' => $activeShift->id,
                'client_uuid' => $activeShift->client_uuid,
                'shift_code' => $activeShift->shift_code,
                'user_id' => $activeShift->user_id,
                'user_name' => $activeShift->user?->name,
                'opened_at' => $activeShift->opened_at?->toIso8601String(),
                'opening_cash' => (float) $activeShift->opening_cash,
                'expected_cash' => $posService->computeExpectedCash($activeShift),
                'status' => $activeShift->status,
            ];
        }

        $canSeeBuyPrice = $canSeeHpp || $user->hasPermission('special.manage_recipes', 'purchases_stock_in.read');
        $canSeeRecentSales = $user->hasPermission('history.read', 'pos.read', 'reports.read');
        $canSeeDrawerBalance = $user->hasPermission('shift.read', 'pos.read', 'cashbank.read', 'reports.read');

        $drawerAccount = $canSeeDrawerBalance
            ? CashBankAccount::where('account_type', 'cash_drawer')->first()
            : null;

        $recentSales = $canSeeRecentSales
            ? Sale::with(['items', 'paymentMethod', 'promo', 'user', 'shift', 'voidAuthorizedByUser'])
                ->latest('created_at')
                ->limit(60)
                ->get()
                ->map(fn (Sale $sale) => SaleController::formatSale($sale, $canSeeHpp))
                ->values()
            : collect();

        return [
            'user' => $this->formatUser($user),
            'settings' => Setting::allAsMap(),
            'categories' => Category::orderBy('sort_order')->orderBy('name')->get(),
            'products' => Product::with(['category', 'recipeItems.rawMaterial'])
                ->orderBy('name')
                ->get()
                ->map(fn (Product $p) => $p->toSafeArray($canSeeHpp))
                ->values(),
            'product_addons' => ProductAddon::with('recipeItems.rawMaterial')
                ->orderBy('name')
                ->get()
                ->map(fn (ProductAddon $a) => $a->toSafeArray($canSeeHpp))
                ->values(),
            'raw_materials' => RawMaterial::orderBy('name')->get()->map(fn (RawMaterial $r) => [
                'id' => $r->id,
                'code' => $r->code,
                'name' => $r->name,
                'unit' => $r->unit,
                'current_stock' => (float) $r->current_stock,
                'min_stock' => (float) $r->min_stock,
                'last_buy_price' => $canSeeBuyPrice ? (float) $r->last_buy_price : null,
                'status' => $r->stockStatus(),
            ])->values(),
            'promos' => Promo::orderBy('name')->get(),
            'suppliers' => $user->hasPermission('master_suppliers.read', 'purchases_stock_in.read')
                ? Supplier::orderBy('name')->get()
                : [],
            'payment_methods' => PaymentMethod::with('cashBankAccount')
                ->where('is_active', true)
                ->orderBy('id')
                ->get(),
            'drawer_balance' => $canSeeDrawerBalance ? ($drawerAccount ? (float) $drawerAccount->current_balance : 0.0) : null,
            'active_shift' => $activeShiftData,
            'recent_sales' => $recentSales,
            'server_time' => now()->toIso8601String(),
        ];
    }

    private function formatUser(User $user): array
    {
        return [
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'role' => $user->role,
            'permissions' => $user->effectivePermissions(),
            'has_custom_permissions' => $user->hasCustomPermissions(),
            'can_see_hpp' => $user->canSeeHpp(),
            'can_authorize_void' => $user->hasPermission('special.authorize_void'),
            'is_active' => $user->is_active,
        ];
    }
}
