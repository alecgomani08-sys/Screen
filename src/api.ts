let inMemoryToken: string | null = null;

const rawApiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
export const API_BASE_URL = rawApiBase.trim().replace(/\/+$/, '');

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export class ApiUnavailableError extends Error {
  constructor(message = 'Backend API is not reachable on this host.') {
    super(message);
    this.name = 'ApiUnavailableError';
  }
}

export async function apiRequest<T>(path: string, init: ApiRequestOptions = {}): Promise<T> {
  const { timeoutMs = 10000, ...fetchInit } = init;
  const headers = new Headers(fetchInit.headers);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!(fetchInit.body instanceof FormData) && !headers.has('Content-Type') && fetchInit.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined' && timeoutMs > 0
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const res = await fetch(resolveApiUrl(path), {
      ...fetchInit,
      headers,
      signal: fetchInit.signal ?? controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text();
    const looksLikeHtml =
      contentType.includes('text/html') ||
      /^\s*<!doctype\s+html/i.test(text) ||
      /^\s*<html[\s>]/i.test(text);

    // On static hosts (e.g. Cloudflare Workers / Pages SPA fallback), /api/* returns index.html with 200 OK.
    if (looksLikeHtml) {
      throw new ApiUnavailableError(
        'This action needs the screenit backend API (Supabase / server API) connected.'
      );
    }

    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (!res.ok) {
          throw new Error(`Request failed (${res.status})`);
        }
        throw new ApiUnavailableError('Server returned an unexpected non-JSON response.');
      }
    }

    if (!res.ok) {
      const errObj = data as { error?: string } | null;
      throw new Error(errObj?.error || `Request failed (${res.status})`);
    }

    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiUnavailableError('Request timed out. Check your connection and try again.');
    }
    throw err;
  } finally {
    if (timeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout(timeoutId);
    }
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 100 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
