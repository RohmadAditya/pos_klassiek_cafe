const DB_NAME = 'klassiek_pos_db_v1';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('product_images')) {
        db.createObjectStore('product_images', { keyPath: 'url' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function idbGet(key, fallback = null) {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
      req.onerror = () => resolve(fallback);
    });
  } catch (_) {
    return fallback;
  }
}

export async function idbSet(key, value) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ key, value, updated_at: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {
    return false;
  }
}

export async function idbDelete(key) {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (_) {
    return false;
  }
}

export async function outboxAdd(action, payload, clientUuid = null) {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    const record = {
      action,
      client_uuid: clientUuid || payload.client_uuid || null,
      payload,
      created_at: new Date().toISOString(),
      status: 'pending',
      error: null,
    };
    const req = tx.objectStore('outbox').add(record);
    req.onsuccess = () => resolve({ ...record, id: req.result });
    tx.onerror = () => reject(tx.error);
  });
}

export async function outboxGetAll() {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('outbox', 'readonly');
      const req = tx.objectStore('outbox').getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => a.id - b.id);
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  } catch (_) {
    return [];
  }
}

export async function outboxRemove(id) {
  const db = await openDb();
  return await new Promise((resolve) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

export async function outboxMarkError(id, errorMessage) {
  const db = await openDb();
  return await new Promise((resolve) => {
    const tx = db.transaction('outbox', 'readwrite');
    const store = tx.objectStore('outbox');
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      if (getReq.result) {
        getReq.result.status = 'error';
        getReq.result.error = errorMessage;
        store.put(getReq.result);
      }
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

export async function outboxClear() {
  const db = await openDb();
  return await new Promise((resolve) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').clear();
    tx.oncomplete = () => resolve(true);
  });
}

export async function cacheProductImageDataUrl(url, dataUrl) {
  if (!url || !dataUrl) return;
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction('product_images', 'readwrite');
      tx.objectStore('product_images').put({ url, dataUrl, cached_at: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (_) {}
}

export async function getCachedProductImageDataUrl(url) {
  if (!url) return null;
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('product_images', 'readonly');
      const req = tx.objectStore('product_images').get(url);
      req.onsuccess = () => resolve(req.result ? req.result.dataUrl : null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

export async function clearClientSessionData({ clearOutbox = true } = {}) {
  try {
    const db = await openDb();
    const stores = clearOutbox ? ['kv', 'outbox'] : ['kv'];
    await new Promise((resolve) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore('kv').clear();
      if (clearOutbox) {
        tx.objectStore('outbox').clear();
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (_) {}
}
