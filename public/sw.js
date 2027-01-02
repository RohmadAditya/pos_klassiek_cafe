const CACHE_VERSION = 'klassiek-pos-bf3b500dd0';
const APP_SHELL_CACHE = `${CACHE_VERSION}-shell`;
const MEDIA_CACHE = `${CACHE_VERSION}-media`;

const CORE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/klassiek-logo.png',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_SHELL_CACHE);
    await cache.addAll(CORE_URLS).catch(() => {});

    // Read Vite build manifest so hashed CSS/JS assets are precached immediately
    try {
      const res = await fetch('/build/manifest.json', { cache: 'no-store' });
      if (res.ok) {
        const manifest = await res.json();
        const assetUrls = [];
        Object.values(manifest).forEach((entry) => {
          if (entry && entry.file) assetUrls.push(`/build/${entry.file}`);
          if (entry && Array.isArray(entry.css)) {
            entry.css.forEach((css) => assetUrls.push(`/build/${css}`));
          }
        });
        if (assetUrls.length > 0) {
          await cache.addAll([...new Set(assetUrls)]).catch(() => {});
        }
      }
    } catch (_) {
      // Offline during install or dev server mode
    }

    // Do not force skipWaiting immediately so clients can display an update banner
    // and activate cleanly when the user confirms reload (SKIP_WAITING message).
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => !k.startsWith(CACHE_VERSION))
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (event.data && event.data.type === 'CACHE_PRODUCT_IMAGES' && Array.isArray(event.data.urls)) {
    event.waitUntil((async () => {
      const cache = await caches.open(MEDIA_CACHE);
      await Promise.all(
        event.data.urls.map(async (url) => {
          try {
            const match = await cache.match(url);
            if (!match) {
              const resp = await fetch(url);
              if (resp.ok) await cache.put(url, resp);
            }
          } catch (_) {}
        })
      );
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API calls in SW (IndexedDB handles offline master + outbox)
  if (url.pathname.startsWith('/api/')) return;

  // Product thumbnails & icons -> Cache First
  if (url.pathname.startsWith('/storage/products/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/build/')) {
    event.respondWith((async () => {
      const cacheName = url.pathname.startsWith('/storage/') ? MEDIA_CACHE : APP_SHELL_CACHE;
      const cache = await caches.open(cacheName);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const networkResp = await fetch(request);
        if (networkResp && networkResp.ok) {
          cache.put(request, networkResp.clone());
        }
        return networkResp;
      } catch (err) {
        return cached || new Response('', { status: 504 });
      }
    })());
    return;
  }

  // Navigation requests -> Network first with App Shell fallback ('/')
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(APP_SHELL_CACHE);
      try {
        const networkResp = await fetch(request);
        if (networkResp && networkResp.ok) {
          if (url.pathname === '/') {
            cache.put('/', networkResp.clone());
          }
          return networkResp;
        }
        if (networkResp && networkResp.status >= 400 && networkResp.status < 500) {
          return networkResp;
        }
        return (await cache.match('/')) || networkResp;
      } catch (_) {
        return (await cache.match('/')) || new Response('Offline — buka kembali setelah online pertama kali.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })());
  }
});
