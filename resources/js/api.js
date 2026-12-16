import { idbGet, idbSet } from './pwa/idb.js';

let cachedToken = null;

export async function setAuthToken(token) {
  cachedToken = token;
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
  constructor(message, status, data = null, isNetwork = false) {
    super(message);
    this.status = status;
    this.data = data;
    this.isNetwork = isNetwork;
  }
}

export async function apiFetch(path, options = {}) {
  const token = await getAuthToken();
  const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');

  const isFormData = options.body instanceof FormData;
  const headers = {
    Accept: 'application/json',
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      credentials: 'same-origin',
    });
  } catch (err) {
    throw new ApiError('Koneksi jaringan terputus (Offline).', 0, null, true);
  }

  let data = null;
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    let msg = data?.message || `Kesalahan server (${response.status}).`;
    if (data?.errors && typeof data.errors === 'object') {
      const firstErr = Object.values(data.errors).flat()[0];
      if (firstErr) msg = firstErr;
    }
    throw new ApiError(msg, response.status, data, false);
  }

  return data;
}
