import { idbGet, idbSet } from './pwa/idb.js';

let cachedToken = null;
const DEFAULT_CACHE_TTL_MS = 15000;
const getResponseCache = new Map();

export function invalidateApiCache(prefix = null) {
  if (!prefix) {
    getResponseCache.clear();
    return;
  }
  for (const key of getResponseCache.keys()) {
    if (key.startsWith(prefix)) {
      getResponseCache.delete(key);
    }
  }
}

export function isAbortError(err) {
  return Boolean(err && (err.isAborted || err.name === 'AbortError'));
}

export async function setAuthToken(token) {
  cachedToken = token;
  invalidateApiCache();
  if (token) {
    await idbSet('auth_token', token);
    try { localStorage.setItem('klassiek_token', token); } catch (_) {}
  } else {
    await idbSet('auth_token', null);
    try { localStorage.removeItem('klassiek_token'); } catch (_) {}
  }
}

export async function getAuthToken() {
  if (cachedToken) return cachedToken;
  try {
    const ls = localStorage.getItem('klassiek_token');
    if (ls) {
      cachedToken = ls;
      return ls;
    }
  } catch (_) {}
  cachedToken = await idbGet('auth_token', null);
  return cachedToken;
}

export class ApiError extends Error {
  constructor(message, status, data = null, isNetwork = false, isAborted = false) {
    super(message);
    this.status = status;
    this.data = data;
    this.isNetwork = isNetwork;
    this.isAborted = isAborted;
    if (isAborted) this.name = 'AbortError';
  }
}

export async function apiFetch(path, options = {}) {
  const { skipCache = false, cacheTtl = DEFAULT_CACHE_TTL_MS, ...fetchOptions } = options;
  const method = String(fetchOptions.method || 'GET').toUpperCase();
  const isGet = method === 'GET';

  if (isGet && !skipCache) {
    const cached = getResponseCache.get(path);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const token = await getAuthToken();
  const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');

  const isFormData = fetchOptions.body instanceof FormData;
  const headers = {
    Accept: 'application/json',
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(fetchOptions.headers || {}),
  };

  let response;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      headers,
      credentials: 'same-origin',
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ApiError('Permintaan dibatalkan.', 0, null, false, true);
    }
    throw new ApiError('Koneksi jaringan terputus (Offline).', 0, null, true, false);
  }

  let data = null;
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    let msg = data?.message || `Kesalahan server (${response.status}).`;
    if (data?.errors && typeof data.errors === 'object') {
      const uniqueErrors = [...new Set(Object.values(data.errors).flat().filter(Boolean))];
      if (uniqueErrors.length === 1) {
        msg = uniqueErrors[0];
      } else if (uniqueErrors.length > 1) {
        const extra = uniqueErrors.length - 1;
        msg = `${uniqueErrors[0]} (+${extra} kesalahan lainnya)`;
      }
    }
    throw new ApiError(msg, response.status, data, false, false);
  }

  if (isGet && !skipCache && cacheTtl > 0) {
    getResponseCache.set(path, { data, expiresAt: Date.now() + cacheTtl });
  } else if (!isGet) {
    invalidateApiCache();
  }

  return data;
}
