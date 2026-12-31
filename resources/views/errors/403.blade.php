<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <meta name="theme-color" content="#3E2415" />
  <title>403 — Tidak Memiliki Hak Akses | Klassiek POS</title>
  <link rel="icon" type="image/png" href="/icons/icon-192x192.png" />
  <style>
    :root {
      --bg-canvas: #FAF6F0;
      --surface-white: #FFFFFF;
      --surface-latte: #F3ECE1;
      --border-latte: #E5DACB;
      --espresso: #3E2415;
      --espresso-dark: #2A170D;
      --brass: #B87A3D;
      --mocha: #6E5849;
      --danger: #B91C1C;
      --danger-bg: #FEE2E2;
      --danger-soft: #FEF2F2;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 1.25rem;
      background-color: var(--bg-canvas);
      color: var(--espresso);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 0.625rem;
      margin-bottom: 1.5rem;
      text-decoration: none;
      color: var(--espresso);
    }
    .brand-logo {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      background: var(--surface-white);
      border: 1px solid rgba(184, 122, 61, 0.45);
      padding: 3px;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 6px rgba(42, 23, 13, 0.06);
    }
    .brand-logo img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .brand-title {
      font-family: Georgia, 'Times New Roman', serif;
      font-weight: 700;
      font-size: 1.15rem;
      letter-spacing: 0.04em;
      line-height: 1;
    }
    .brand-sub {
      display: block;
      font-size: 0.65rem;
      color: var(--mocha);
      margin-top: 2px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: var(--surface-white);
      border: 1px solid var(--border-latte);
      border-radius: 24px;
      padding: 2rem 1.75rem;
      text-align: center;
      box-shadow: 0 1px 2px rgba(42, 23, 13, 0.04), 0 8px 24px rgba(62, 36, 21, 0.06);
    }
    .icon-wrap {
      position: relative;
      width: 80px;
      height: 80px;
      margin: 0 auto 1.25rem;
      border-radius: 9999px;
      background: var(--danger-bg);
      border: 4px solid var(--danger-soft);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--danger);
    }
    .code-pill {
      position: absolute;
      bottom: -6px;
      padding: 2px 10px;
      border-radius: 9999px;
      background: var(--danger);
      color: #FFFFFF;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.68rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      box-shadow: 0 2px 6px rgba(185, 28, 28, 0.3);
    }
    h1 {
      margin: 0.5rem 0 0;
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 1.5rem;
      line-height: 1.25;
      color: var(--espresso);
    }
    p {
      margin: 0.75rem 0 0;
      font-size: 0.85rem;
      line-height: 1.6;
      color: var(--mocha);
    }
    .hint {
      margin-top: 1rem;
      padding: 0.7rem 0.9rem;
      border-radius: 14px;
      background: var(--bg-canvas);
      border: 1px solid var(--border-latte);
      font-size: 0.75rem;
      color: var(--mocha);
      line-height: 1.5;
    }
    .hint strong {
      color: var(--espresso);
    }
    .actions {
      margin-top: 1.5rem;
      display: flex;
      flex-wrap: wrap;
      gap: 0.6rem;
      justify-content: center;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.45rem;
      padding: 0.68rem 1.15rem;
      border-radius: 12px;
      font-size: 0.8rem;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      border: 1px solid transparent;
      transition: background-color 0.15s ease, transform 0.1s ease;
    }
    .btn:active { transform: scale(0.98); }
    .btn-primary {
      background: var(--espresso);
      color: #FFFFFF;
    }
    .btn-primary:hover { background: var(--espresso-dark); }
    .btn-secondary {
      background: var(--surface-white);
      color: var(--espresso);
      border-color: var(--border-latte);
    }
    .btn-secondary:hover { background: var(--surface-latte); }
    @media (max-width: 480px) {
      .card { padding: 1.65rem 1.25rem; }
      .actions { flex-direction: column; }
      .btn { width: 100%; }
    }
  </style>
</head>
<body>
  <a href="{{ url('/') }}" class="brand">
    <span class="brand-logo">
      <img src="/icons/klassiek-logo.png" alt="Klassiek Logo" />
    </span>
    <span>
      <span class="brand-title">KLASSIEK</span>
      <span class="brand-sub">authentic coffee &amp; drinks</span>
    </span>
  </a>

  <main class="card" role="alert">
    <div class="icon-wrap" aria-hidden="true">
      <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect>
        <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
      </svg>
      <span class="code-pill">403</span>
    </div>

    <h1>Tidak Memiliki Hak Akses</h1>
    <p>{{ $exception?->getMessage() ?: 'Akun Anda tidak memiliki izin untuk mengakses halaman ini.' }}</p>

    <div class="hint">
      Hubungi <strong>Owner</strong> atau <strong>Superadmin</strong> jika Anda memerlukan akses ke modul ini.
    </div>

    <div class="actions">
      <a href="{{ url('/') }}" class="btn btn-primary">Kembali ke Halaman Utama</a>
      <button type="button" class="btn btn-secondary" onclick="window.history.length > 1 ? window.history.back() : window.location.reload()">Kembali</button>
    </div>
  </main>
</body>
</html>
