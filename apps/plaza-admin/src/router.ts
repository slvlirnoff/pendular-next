/** Hash routes: "#/orders/O-00012?status=paid" → { path: ["orders","O-00012"], query }. */
import { useEffect, useState } from 'react';

function read() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p = '', q = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(q)) as Record<string, string> };
}
export function useRoute() {
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => setR(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return r;
}
export const href = (...parts: string[]) => '#/' + parts.map(encodeURIComponent).join('/');
/** Replaces the query of the current route (filters live in the URL). */
export function setQuery(q: Record<string, string | undefined>) {
  const { path } = read();
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) s.set(k, v);
  const qs = s.toString();
  history.replaceState(null, '', `#/${path.map(encodeURIComponent).join('/')}${qs ? `?${qs}` : ''}`);
  dispatchEvent(new HashChangeEvent('hashchange'));
}
