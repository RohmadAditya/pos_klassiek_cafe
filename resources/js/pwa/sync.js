import { apiFetch, invalidateApiCache } from '../api.js';
import { store } from '../state.js';
import {
  cacheProductImageDataUrl,
  getCachedProductImageDataUrl,
  idbGet,
  idbSet,
  outboxAdd,
  outboxGetAll,
  outboxMarkError,
  outboxRemove,
} from './idb.js';

let heartbeatTimer = null;
let onSyncStateChange = null;
let onAfterSyncCallback = null;

export function configureSyncHooks({ onStateChange, onAfterSync }) {
  onSyncStateChange = onStateChange;
  onAfterSyncCallback = onAfterSync;
}

export async function applyBootstrapPayload(data) {
  if (!data) return;

  invalidateApiCache();

  if (data.user) store.user = data.user;
  if (data.settings) store.settings = data.settings;
  if (Array.isArray(data.categories)) store.categories = data.categories;
  if (Array.isArray(data.products)) store.products = data.products;
  if (Array.isArray(data.product_addons)) store.productAddons = data.product_addons;
  if (Array.isArray(data.raw_materials)) store.rawMaterials = data.raw_materials;
  if (Array.isArray(data.promos)) store.promos = data.promos;
  if (Array.isArray(data.suppliers)) store.suppliers = data.suppliers;
  if (Array.isArray(data.payment_methods)) {
    store.paymentMethods = data.payment_methods;
    if (!store.pos.paymentMethodId && data.payment_methods.length > 0) {
      store.pos.paymentMethodId = data.payment_methods[0].id;
    }
  }
  if (typeof data.drawer_balance === 'number') store.drawerBalance = data.drawer_balance;
  if ('active_shift' in data) store.activeShift = data.active_shift;
  if (Array.isArray(data.recent_sales)) {
    const serverSales = data.recent_sales.map((s) => ({ ...s, sync_status: 'synced' }));
    // Preserve pending offline sales not yet in server response
    const pendingOffline = await getPendingOfflineSales();
    const serverUuids = new Set(serverSales.map((s) => s.client_uuid));
    const uniqueOffline = pendingOffline.filter((s) => !serverUuids.has(s.client_uuid));
    store.recentSales = [...uniqueOffline, ...serverSales];
  }

  store.lastSyncedAt = new Date().toISOString();

  await Promise.all([
    idbSet('user', store.user),
    idbSet('settings', store.settings),
    idbSet('categories', store.categories),
    idbSet('products', store.products),
    idbSet('product_addons', store.productAddons),
    idbSet('raw_materials', store.rawMaterials),
    idbSet('promos', store.promos),
    idbSet('suppliers', store.suppliers),
    idbSet('payment_methods', store.paymentMethods),
    idbSet('drawer_balance', store.drawerBalance),
    idbSet('active_shift', store.activeShift),
    idbSet('recent_sales', store.recentSales),
    idbSet('last_synced_at', store.lastSyncedAt),
  ]);

  precacheProductImages(store.products).catch(() => {});
}

export async function hydrateFromIndexedDb() {
  const [
    user,
    settings,
    categories,
    products,
    addons,
    rawMaterials,
    promos,
    suppliers,
    paymentMethods,
    drawerBalance,
    activeShift,
    recentSales,
    lastSyncedAt,
    outbox,
  ] = await Promise.all([
    idbGet('user', null),
    idbGet('settings', {}),
    idbGet('categories', []),
    idbGet('products', []),
    idbGet('product_addons', []),
    idbGet('raw_materials', []),
    idbGet('promos', []),
    idbGet('suppliers', []),
    idbGet('payment_methods', []),
    idbGet('drawer_balance', 0),
    idbGet('active_shift', null),
    idbGet('recent_sales', []),
    idbGet('last_synced_at', null),
    outboxGetAll(),
  ]);

  store.user = user;
  store.settings = settings || {};
  store.categories = categories || [];
  store.products = products || [];
  store.productAddons = addons || [];
  store.rawMaterials = rawMaterials || [];
  store.promos = promos || [];
  store.suppliers = suppliers || [];
  store.paymentMethods = paymentMethods || [];
  if (!store.pos.paymentMethodId && store.paymentMethods.length > 0) {
    store.pos.paymentMethodId = store.paymentMethods[0].id;
  }
  store.drawerBalance = Number(drawerBalance) || 0;
  store.activeShift = activeShift || null;
  store.recentSales = recentSales || [];
  store.lastSyncedAt = lastSyncedAt;
  store.outboxCount = outbox.length;

  // Hydrate cached DataURLs for product images
  await Promise.all(
    store.products
      .filter((p) => p.image_url)
      .map(async (p) => {
        const cached = await getCachedProductImageDataUrl(p.image_url);
        if (cached) store.imageDataUrlMap[p.image_url] = cached;
      })
  );
}

async function getPendingOfflineSales() {
  const queue = await outboxGetAll();
  return queue
    .filter((q) => q.action === 'create_sale' && q.payload?._local_preview)
    .map((q) => q.payload._local_preview)
    .reverse();
}

export async function precacheProductImages(products = []) {
  const urls = products.map((p) => p.image_url).filter(Boolean);
  if (!urls.length) return;

  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: 'CACHE_PRODUCT_IMAGES',
      urls,
    });
  }

  for (const url of urls) {
    if (store.imageDataUrlMap[url]) continue;
    const existing = await getCachedProductImageDataUrl(url);
    if (existing) {
      store.imageDataUrlMap[url] = existing;
      continue;
    }
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const blob = await resp.blob();
      const dataUrl = await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => resolve(null);
        r.readAsDataURL(blob);
      });
      if (dataUrl) {
        store.imageDataUrlMap[url] = dataUrl;
        await cacheProductImageDataUrl(url, dataUrl);
      }
    } catch (_) {}
  }
}

export async function refreshOutboxCount() {
  const all = await outboxGetAll();
  store.outboxCount = all.length;
  onSyncStateChange?.();
  return all.length;
}

export async function enqueueOfflineAction(action, payload, clientUuid = null) {
  const item = await outboxAdd(action, payload, clientUuid);
  await refreshOutboxCount();
  return item;
}

export async function checkHeartbeat() {
  if (!navigator.onLine) {
    if (store.isOnline) {
      store.isOnline = false;
      onSyncStateChange?.();
    }
    return false;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    const ok = res.ok;
    const becameOnline = !store.isOnline && ok;
    store.isOnline = ok;
    onSyncStateChange?.();

    if (becameOnline && store.user) {
      await processOutboxSync();
    }
    return ok;
  } catch (_) {
    if (store.isOnline) {
      store.isOnline = false;
      onSyncStateChange?.();
    }
    return false;
  }
}

export async function processOutboxSync({ showNotice = null } = {}) {
  if (store.isSyncing || !store.user) return { synced: 0 };

  const queue = await outboxGetAll();
  if (queue.length === 0) {
    if (store.isOnline) {
      try {
        const boot = await apiFetch('/api/bootstrap');
        await applyBootstrapPayload(boot);
        onAfterSyncCallback?.();
      } catch (_) {}
    }
    return { synced: 0 };
  }

  if (!navigator.onLine) {
    store.isOnline = false;
    onSyncStateChange?.();
    return { synced: 0 };
  }

  store.isSyncing = true;
  onSyncStateChange?.();

  try {
    const payloadQueue = queue.map((q) => {
      const cleanPayload = { ...q.payload };
      delete cleanPayload._local_preview;
      return {
        id: q.id,
        action: q.action,
        payload: cleanPayload,
      };
    });

    const resp = await apiFetch('/api/sync/outbox', {
      method: 'POST',
      body: JSON.stringify({ queue: payloadQueue }),
    });

    let syncedCount = 0;
    for (const resItem of resp.results || []) {
      if (resItem.status === 'synced') {
        await outboxRemove(resItem.id);
        syncedCount++;
      } else {
        await outboxMarkError(resItem.id, resItem.message || 'Gagal sinkronisasi');
      }
    }

    await refreshOutboxCount();

    const boot = await apiFetch('/api/bootstrap');
    await applyBootstrapPayload(boot);
    store.isOnline = true;
    onAfterSyncCallback?.();

    if (syncedCount > 0 && showNotice) {
      showNotice(`${syncedCount} antrean data offline berhasil disinkronkan.`, 'success');
    }

    return { synced: syncedCount };
  } catch (err) {
    if (err.isNetwork) {
      store.isOnline = false;
    }
    return { synced: 0, error: err.message };
  } finally {
    store.isSyncing = false;
    onSyncStateChange?.();
  }
}

export function startSyncMonitor(showNotice) {
  if (heartbeatTimer) clearInterval(heartbeatTimer);

  window.addEventListener('online', async () => {
    const ok = await checkHeartbeat();
    if (ok && store.user) {
      await processOutboxSync({ showNotice });
    }
  });

  window.addEventListener('offline', () => {
    store.isOnline = false;
    onSyncStateChange?.();
  });

  refreshOutboxCount();
  checkHeartbeat();

  heartbeatTimer = setInterval(async () => {
    const ok = await checkHeartbeat();
    if (ok && store.outboxCount > 0 && store.user) {
      await processOutboxSync({ showNotice });
    }
  }, 15000);
}
