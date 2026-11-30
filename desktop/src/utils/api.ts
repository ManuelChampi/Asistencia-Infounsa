import desktopConfig from '../../desktop-config.json';

const defaultHost = (desktopConfig as any)?.api_host || 'localhost';
const DEFAULT_API_BASE = `http://${defaultHost}:43000`;

function migrateLegacyApiBase(value: string | null) {
  if (!value) return DEFAULT_API_BASE;
  try {
    const url = new URL(value);
    const isPreviousRemote = url.hostname === '217.216.90.70' && url.port === '43000';
    const isLegacyLocalPort = (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && url.port === '3000';
    if (isPreviousRemote || isLegacyLocalPort) {
      localStorage.removeItem('ast_access_token');
      localStorage.removeItem('ast_refresh_token');
      localStorage.removeItem('ast_user');
      return DEFAULT_API_BASE;
    }
  } catch {
    // Preserve a user-provided URL so its validation error remains visible.
  }
  return value;
}

const storedApiBase = localStorage.getItem('ast_api_url');
export let API_BASE = migrateLegacyApiBase(storedApiBase);
if (API_BASE !== storedApiBase) localStorage.setItem('ast_api_url', API_BASE);

export function updateApiBase(url: string) {
  API_BASE = url;
  localStorage.setItem('ast_api_url', url);
}


async function resolveApiBase() {
  return API_BASE;
}

const STORAGE_KEYS = {
  ACCESS_TOKEN:  'ast_access_token',
  REFRESH_TOKEN: 'ast_refresh_token',
  USER:          'ast_user',
};

function getElectronApi() {
  return (window as any).electronAPI;
}

function clearPlaintextTokenCache() {
  localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
}

if (getElectronApi()?.getAuthStateSync) {
  // Limpia copias creadas por versiones anteriores que guardaban JWT en el renderer.
  clearPlaintextTokenCache();
}

// ── Gestión de Tokens ──────────────────────────────────────────

export function getStoredTokens() {
  const electronAPI = getElectronApi();
  if (electronAPI?.getAuthStateSync) {
    clearPlaintextTokenCache();
    const tokenState = electronAPI.getAuthStateSync();
    return {
      accessToken: tokenState?.accessToken ?? null,
      refreshToken: tokenState?.refreshToken ?? null,
    };
  }

  return {
    accessToken:  localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN),
    refreshToken: localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN),
  };
}

export function storeSession(accessToken: string, refreshToken: string, user: object) {
  localStorage.setItem(STORAGE_KEYS.USER,          JSON.stringify(user));
  const electronAPI = getElectronApi();
  if (electronAPI?.setAuthToken) {
    clearPlaintextTokenCache();
    electronAPI.setAuthToken({ accessToken, refreshToken });
  } else {
    localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN,  accessToken);
    localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
  }
}

export function clearSession() {
  localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.USER);
  const electronAPI = getElectronApi();
  if (electronAPI?.setAuthToken) {
    electronAPI.setAuthToken({ accessToken: null, refreshToken: null });
  }
}

export function getStoredUser(): Record<string, any> | null {
  const raw = localStorage.getItem(STORAGE_KEYS.USER);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// ── Auto-refresh de Access Token ───────────────────────────────

async function attemptRefresh(): Promise<string | null> {
  const { refreshToken } = getStoredTokens();
  if (!refreshToken) return null;

  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!res.ok) {
      clearSession();
      return null;
    }
    const data = await res.json();
    const electronAPI = getElectronApi();
    if (electronAPI?.setAuthToken) {
      clearPlaintextTokenCache();
      electronAPI.setAuthToken({ accessToken: data.access_token, refreshToken });
    } else {
      localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, data.access_token);
    }
    return data.access_token;
  } catch {
    return null;
  }
}

// ── Fetch autenticado con interceptor 401 ─────────────────────

export async function apiFetch(
  path: string,
  options: RequestInit = {},
  onUnauthorized?: () => void,
): Promise<Response> {
  const { accessToken } = getStoredTokens();

  const headers = new Headers(options.headers ?? {});
  headers.set('Content-Type', 'application/json');
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  // Si es 401, intenta refrescar el token y reintentar UNA vez
  if (res.status === 401) {
    const newToken = await attemptRefresh();
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    } else {
      // Refresh falló → logout automático
      onUnauthorized?.();
    }
  }

  return res;
}

// ── Auth helpers ───────────────────────────────────────────────

export async function apiLogin(username: string, password: string) {
  const apiBase = await resolveApiBase();
  
  try {
    const healthRes = await fetch(`${apiBase}/health`, { signal: AbortSignal.timeout(3000) });
    if (healthRes.ok) {
      const health = await healthRes.json().catch(() => null);
      if (health && health.service !== 'asistencia-api') {
        throw new Error('El servidor configurado no corresponde a la API de Asistencia.');
      }
    }
  } catch (err: any) {
    if (err.message && err.message.includes('corresponde')) {
      throw err;
    }
  }

  const res = await fetch(`${apiBase}/auth/login`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? 'Credenciales incorrectas');
  }
  return res.json();
}

export async function apiRegister(data: {
  fullName: string;
  email: string;
  username: string;
  password: string;
}) {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = Array.isArray(err.message) ? err.message.join('. ') : err.message;
    throw new Error(msg ?? 'Error al registrar');
  }
  return res.json();
}

export async function apiGetCurrentUser(userId: number, onUnauthorized?: () => void) {
  const res = await apiFetch(`/users/${userId}`, {}, onUnauthorized);
  if (!res.ok) throw new Error('No se pudo obtener el perfil del usuario');
  return res.json();
}
