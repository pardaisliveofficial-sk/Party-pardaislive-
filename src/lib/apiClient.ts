/// <reference types="vite/client" />
import { Capacitor } from '@capacitor/core';

export interface ApiResponse<T = any> {
  data: T;
  status: number;
}

function detectApiBaseUrl(): string {
  const explicit = String(import.meta.env?.VITE_API_BASE_URL || '').trim();
  if (explicit) return explicit.replace(/\/$/, '');
  try {
    if (Capacitor.isNativePlatform()) {
      return 'https://api.pardaisparty.soulverseapps.com';
    }
    if (typeof window !== 'undefined') {
      const host = String(window.location.hostname || '').toLowerCase();
      if (host.endsWith('pardaisparty.soulverseapps.com')) {
        return 'https://api.pardaisparty.soulverseapps.com';
      }
    }
  } catch {
    // Fallback to same-origin
  }
  return '';
}

const API_BASE_URL = detectApiBaseUrl();

function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) {
    return url;
  }
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export function resolveMediaUrl(url: string | null | undefined): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (
    clean.startsWith('data:') ||
    clean.startsWith('blob:') ||
    /^https?:\/\//i.test(clean)
  ) {
    return clean;
  }
  if (clean.startsWith('/api/')) {
    return resolveApiUrl(clean);
  }
  return clean;
}

function getClientDeviceId(): string {
  try {
    if (typeof window === 'undefined') return '';
    const existing = localStorage.getItem('pardaisDeviceId');
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) return existing;
    const generated =
      'dev_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : Math.random().toString(36).slice(2) + Date.now().toString(36));
    localStorage.setItem('pardaisDeviceId', generated);
    return generated;
  } catch {
    return '';
  }
}

async function request<T = any>(
  method: string,
  url: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<ApiResponse<T>> {
  const targetUrl = resolveApiUrl(url);
  const isCrossOrigin = Boolean(API_BASE_URL) && targetUrl.startsWith(API_BASE_URL);
  const deviceId = getClientDeviceId();

  const init: RequestInit = {
    method,
    credentials: isCrossOrigin ? 'include' : 'same-origin',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(deviceId ? { 'X-Device-Id': deviceId } : {}),
      ...(headers || {}),
    },
  };

  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }

  let response: Response | undefined;
  let lastError: unknown;
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await fetch(targetUrl, init);
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && err instanceof TypeError) {
        await new Promise((resolve) => window.setTimeout(resolve, 650 * attempt));
        continue;
      }
      throw err;
    }
  }
  if (!response) {
    throw lastError ?? new Error('Network request failed');
  }
  const contentType = response.headers.get('content-type') || '';
  let data: any = null;

  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  } else {
    const text = await response.text().catch(() => '');
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const message =
      (data && typeof data === 'object' && (data.error || data.message)) ||
      (typeof data === 'string' && data) ||
      `Request failed (${response.status})`;
    throw new Error(String(message));
  }

  return { data: data as T, status: response.status };
}

export const api = {
  get: <T = any>(url: string, headers?: Record<string, string>) =>
    request<T>('GET', url, undefined, headers),
  post: <T = any>(url: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>('POST', url, body, headers),
  put: <T = any>(url: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>('PUT', url, body, headers),
  patch: <T = any>(url: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>('PATCH', url, body, headers),
  delete: <T = any>(url: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>('DELETE', url, body, headers),
  postKeepalive: (url: string, body?: unknown) => {
    try {
      const targetUrl = resolveApiUrl(url);
      const isCrossOrigin = Boolean(API_BASE_URL) && targetUrl.startsWith(API_BASE_URL);
      const deviceId = getClientDeviceId();
      void fetch(targetUrl, {
        method: 'POST',
        keepalive: true,
        credentials: isCrossOrigin ? 'include' : 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(deviceId ? { 'X-Device-Id': deviceId } : {}),
        },
        body: JSON.stringify(body ?? {}),
      }).catch(() => undefined);
    } catch {
      // ignore beacon errors during unload
    }
  },
};

export const ws = {
  connect: () => ({
    on: () => undefined,
    off: () => undefined,
    close: () => undefined,
  }),
};
