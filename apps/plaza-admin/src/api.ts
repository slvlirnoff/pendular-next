/** The admin API client: JSON with the session cookie; errors arrive as plain sentences. */
import { useCallback, useEffect, useRef, useState } from 'react';

const BASE = '/admin/api';
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
let onSignedOut: () => void = () => undefined;
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn; };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(BASE + path, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.status === 401 && !path.startsWith('/login')) onSignedOut();
    throw new ApiError(res.status, body.error ?? 'http', body.message ?? `Request failed (${res.status}).`);
  }
  return res.json() as Promise<T>;
}
export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const put = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
export const del = <T>(path: string) => api<T>(path, { method: 'DELETE' });

export const qs = (p: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};
export const exportUrl = (path: string, params: Record<string, string | number | undefined>) => BASE + path + qs(params);

/** Loads `path`; keeps the last answer while a new one loads (no jumps). */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const n = ++seq.current;
    setBusy(true);
    api<T>(path).then(
      (d) => { if (n === seq.current) { setData(d); setError(null); setBusy(false); } },
      (e: Error) => { if (n === seq.current) { setError(e); setBusy(false); } },
    );
  }, [path]);
  useEffect(load, [load]);
  return { data, error, busy, reload: load, setData };
}
