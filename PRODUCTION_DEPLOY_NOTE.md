# Production Deployment Runbook — Klassiek Cafe POS

> Target audience: **Agentic AI / DevOps operator on the production server**.
> Repository: `https://github.com/RohmadAditya/pos_klassiek_cafe.git`
> Branch: `main`
> Target commits:
> - `e384f22` — `fix(security): apply Wave 1 production-blocker security fixes (AUTH, POS, WH, XSS, PWA)`
> - `23306fb` — `fix(security): apply Wave 2 security fixes and hardening`
> Date prepared: `2026-12-26`

## 1. Objective & Scope

Deploy commits `e384f22` and `23306fb` to production safely with zero data loss and verify all security hardening behaviors.

Key changes included in this release:
- **Wave 1 (`e384f22`)**:
  - `TRUSTED_PROXIES` env-driven proxy trust in `bootstrap/app.php` (replaces hardcoded `'*'`).
  - RBAC privilege-escalation & void-PIN overwrite guards (`Auth`, `Setting`, `Shift`, `Purchase`, `Master`).
  - Server-side tax enforcement & per-action outbox sync permissions (`/api/sync/outbox`).
  - Strict hex validation for category badge colors (XSS prevention).
  - Service Worker cache bump (`public/sw.js`).
- **Wave 2 (`23306fb`)**:
  - Finance reversing entries, audit logs, shift locks, and closed-shift sale / non-owner void guards.
  - Warehouse purchase/opname Segregation of Duties (SoD) and master data guards.
  - Backup HMAC-SHA256 integrity signature derived from `APP_KEY` via HKDF (`klassiek-pos-backup-integrity-v2`).
  - `DefaultDataSeeder` updated (`$seedDefaultUsers = true`) so system reset never overwrites existing user passwords/PINs.
  - Report export route constraint whitelist (`ReportExportService::ALLOWED_TYPES`) and CSV/Excel formula-injection hardening.
  - Dependency patch updates in `composer.lock`.
  - Frontend update (`resources/js/views/settings.js`) and Service Worker cache bump to `klassiek-pos-d2594ba00d`.

## 2. Safety Constraints (Read Before Executing)

- **DO NOT** rotate or overwrite `APP_KEY` in `.env` (breaks existing encrypted sessions and Wave 2 backup HMAC integrity verification).
- **DO NOT** run `php artisan db:seed --class=DefaultDataSeeder` on an active production database unless this is a brand-new empty installation.
- **DO NOT** run `php artisan migrate:fresh` or `php artisan migrate:reset`.
- **DO NOT** commit or overwrite the server's `.env` file.
- **DO** create a database backup and record the current git commit SHA before pulling.

## 3. Pre-Deployment Checks

Run inside the application directory on the server:

```bash
pwd
git status -s
git rev-parse HEAD
```

Expected:
- Record the output of `git rev-parse HEAD` as `PREV_COMMIT` for rollback if needed.
- Ensure there are no unexpected modified tracked files before pulling.

Create a pre-deploy database backup using your server's standard method (example for MySQL/MariaDB or SQLite):
- Verify the backup file exists and is non-empty before proceeding.

## 4. Environment (`.env`) Verification

Inspect `.env` (without printing secrets to logs) and ensure:

1. `APP_ENV=production`
2. `APP_DEBUG=false`
3. `APP_URL` uses `https://` matching the production domain.
4. `APP_KEY` is already set and **unchanged**.
5. **`TRUSTED_PROXIES`** (new in Wave 1):
   - If the app is **behind a reverse proxy** (Nginx, Cloudflare, load balancer): set to comma-separated proxy IPs/CIDRs (e.g. `TRUSTED_PROXIES=127.0.0.1` or `TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8`).
   - If the app is **not** behind a reverse proxy: set `TRUSTED_PROXIES=` (empty) so spoofed `X-Forwarded-For` headers cannot bypass login rate limiting.

## 5. Deployment Steps

Execute in order and stop immediately if any command exits non-zero:

```bash
# 1. Optional maintenance mode if traffic is active
php artisan down

# 2. Pull latest main
git fetch origin main
git checkout main
git pull --ff-only origin main

# 3. Verify target commit is present
git log -n 2 --oneline

# 4. Install PHP dependencies from updated composer.lock
composer install --no-dev --optimize-autoloader

# 5. Build frontend assets (Vite)
npm ci && npm run build

# 6. Run migrations (no new migration files in e384f22/23306fb, kept as standard step)
php artisan migrate --force

# 7. Rebuild Laravel caches (required for updated routes, middleware, and config)
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache

# 8. Bring application back online
php artisan up
```

## 6. Post-Deployment Service & Web Server Actions

1. **Reload PHP-FPM** (replace `php8.x-fpm` with the installed version):
   ```bash
   sudo systemctl reload php8.x-fpm
   ```
2. **Restart queue workers** (only if running):
   ```bash
   php artisan queue:restart
   ```
3. **Service Worker caching header**:
   - Confirm Nginx/Apache serves `/sw.js` with `Cache-Control: no-cache, no-store, must-revalidate` so cashier devices pick up `klassiek-pos-d2594ba00d`.
   - Advise staff to do one hard refresh / reopen the PWA on POS devices after deployment.
4. **Default credentials check**:
   - Confirm no active production account still uses seeded default password (`password`) or default void PINs (`112233`, `223344`, `123456`). Rotate immediately if found.

## 7. Verification / Smoke Tests

Check each item and report pass/fail:

1. **Health endpoint**: `GET /up` returns HTTP `200`.
2. **App shell & SW**: `GET /sw.js` returns HTTP `200` and contains `CACHE_VERSION = 'klassiek-pos-d2594ba00d'`.
3. **Routes**: `php artisan route:list --path=api/reports/export` shows `whereIn` constraints on `{type}`.
4. **Logs**: tail `storage/logs/laravel.log` for any new exceptions or HTTP `500` errors.
5. **Security behavior spot checks**:
   - Login rate limiting works (repeated bad logins trigger HTTP `429`).
   - Invalid report export type (e.g. `/api/reports/export/invalid`) returns HTTP `404`.
   - Sales on a closed shift are rejected.
   - Tax amount is computed server-side regardless of client payload.
   - Create one fresh backup via the app/API after deployment to confirm the HMAC-signed backup flow works end-to-end.

## 8. Rollback Procedure

If a critical error occurs after deployment:

```bash
php artisan down
git checkout <PREV_COMMIT>
composer install --no-dev --optimize-autoloader
npm ci && npm run build
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
php artisan up
```

Then reload PHP-FPM and restore the pre-deploy database backup only if database state was modified improperly.
