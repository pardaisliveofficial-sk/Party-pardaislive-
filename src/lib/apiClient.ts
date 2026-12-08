/// <reference types="vite/client" />
import { Capacitor } from '@capacitor/core';

export interface ApiResponse<T = any> {
  data: T;
  status: number;
}

function isSameOriginPreviewHost(hostname: string): boolean {
  const host = String(hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host.endsWith('.run.app') ||
    host.includes('ais-dev-') ||
    host.includes('ais-pre-')
  );
}

function detectApiBaseUrl(): string {
  const explicit = String(import.meta.env?.VITE_API_BASE_URL || '').trim();
  try {
    if (Capacitor.isNativePlatform()) {
      return (explicit || 'https://api.pardaisparty.soulverseapps.com').replace(/\/$/, '');
    }
    if (typeof window !== 'undefined') {
      const host = String(window.location.hostname || '').toLowerCase();
      if (isSameOriginPreviewHost(host)) {
        return '';
      }
      if (explicit) return explicit.replace(/\/$/, '');
      if (host.endsWith('pardaisparty.soulverseapps.com')) {
        return 'https://api.pardaisparty.soulverseapps.com';
      }
    } else if (explicit) {
      return explicit.replace(/\/$/, '');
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

const inFlightGetRequests = new Map<string, Promise<ApiResponse<any>>>();

async function request<T = any>(
  method: string,
  url: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<ApiResponse<T>> {
  const upperMethod = String(method || 'GET').toUpperCase();
  const targetUrl = resolveApiUrl(url);
  const isCrossOrigin = Boolean(API_BASE_URL) && targetUrl.startsWith(API_BASE_URL);
  const deviceId = getClientDeviceId();

  const dedupeKey =
    upperMethod === 'GET' && (!headers || Object.keys(headers).length === 0)
      ? targetUrl
      : '';
  if (dedupeKey && inFlightGetRequests.has(dedupeKey)) {
    return inFlightGetRequests.get(dedupeKey) as Promise<ApiResponse<T>>;
  }

  const execute = async (): Promise<ApiResponse<T>> => {
    const baseHeaders: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(deviceId ? { 'X-Device-Id': deviceId } : {}),
      ...(headers || {}),
    };

    const payloadBody = body !== undefined ? JSON.stringify(body) : undefined;
    // Only retry safe idempotent reads; never blindly retry non-idempotent POST/PUT/DELETE mutations (gifts, withdrawals, payments)
    const maxAttempts = upperMethod === 'GET' || upperMethod === 'HEAD' ? 2 : 1;

    let response: Response | undefined;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId =
        controller && typeof window !== 'undefined'
          ? window.setTimeout(() => controller.abort(), 28000)
          : null;
      try {
        response = await fetch(targetUrl, {
          method: upperMethod,
          credentials: isCrossOrigin ? 'include' : 'same-origin',
          headers: baseHeaders,
          ...(payloadBody !== undefined ? { body: payloadBody } : {}),
          ...(controller ? { signal: controller.signal } : {}),
        });
        lastError = undefined;
        break;
      } catch (err) {
        lastError = err;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        if (attempt < maxAttempts && (err instanceof TypeError || isAbort)) {
          await new Promise((resolve) => window.setTimeout(resolve, 650 * attempt));
          continue;
        }
        if (isAbort) {
          throw new Error('Request timed out. Please check your internet connection and try again.');
        }
        throw err;
      } finally {
        if (timeoutId !== null) window.clearTimeout(timeoutId);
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
  };

  if (!dedupeKey) return execute();

  const promise = execute().finally(() => {
    inFlightGetRequests.delete(dedupeKey);
  });
  inFlightGetRequests.set(dedupeKey, promise);
  return promise;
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
  uploadBinaryWithProgress: <T = any>(
    url: string,
    blob: Blob,
    headers: Record<string, string>,
    onProgress?: (pct: number) => void
  ): Promise<ApiResponse<T>> => {
    const targetUrl = resolveApiUrl(url);
    const isCrossOrigin = Boolean(API_BASE_URL) && targetUrl.startsWith(API_BASE_URL);
    const deviceId = getClientDeviceId();
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', targetUrl, true);
      xhr.withCredentials = isCrossOrigin;
      if (deviceId) xhr.setRequestHeader('X-Device-Id', deviceId);
      Object.entries(headers || {}).forEach(([k, v]) => {
        if (v) xhr.setRequestHeader(k, v);
      });
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.min(99, Math.round((ev.loaded / Math.max(1, ev.total)) * 100)));
        }
      };
      xhr.onload = () => {
        let data: any = null;
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          data = xhr.responseText || null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve({ data: data as T, status: xhr.status });
        } else {
          const msg = (data && typeof data === 'object' && (data.error || data.message)) || `Upload failed (${xhr.status})`;
          reject(new Error(String(msg)));
        }
      };
      xhr.onerror = () => reject(new Error('Network error while uploading media.'));
      xhr.send(blob);
    });
  },
};

export const ws = {
  connect: () => ({
    on: () => undefined,
    off: () => undefined,
    close: () => undefined,
  }),
};
