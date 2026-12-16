/**
 * A fetch that writes each partner call to the basket's timeline (and the admin's event table):
 * method, path, status, duration. The basket comes from the X-Plaza-Basket header.
 */
import type { PlazaEvent } from '../domain/types.js';

export type Log = (e: Omit<PlazaEvent, 'id' | 'ts'>) => void;

const verb: Record<string, string> = {
  'POST /offers': 'offers asked',
  'POST /bookings': 'provisional booking',
  'POST /trips-collection': 'pick-ups asked',
  'GET /zones': 'zones read',
  'POST /v1/checkout/sessions': 'payment page opened',
  'POST /v1/refunds': 'refund',
  'POST /token': 'sign-in code exchanged',
};

export function recordingFetch(source: PlazaEvent['source'], log: Log, inner: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const basketId = h.get('x-plaza-basket') ?? undefined;
    const t0 = Date.now();
    const path = url.pathname;
    const key = `${method} ${path.replace(/\/(bookings|fulfillments|sessions|refund-offers|on-hold-offer)\/[^/]+/g, '/$1/{id}').replace(/^.*\/(token)$/, '/$1')}`;
    try {
      const res = await inner(input, init);
      log({ source, direction: 'outbound', type: 'call', method, path, status: res.status, ms: Date.now() - t0, summary: `${verb[key] ?? key}${res.ok ? '' : ` (${res.status})`}`, ...(basketId ? { basketId } : {}) });
      return res;
    } catch (e) {
      log({ source, direction: 'outbound', type: 'call', method, path, status: 599, ms: Date.now() - t0, summary: `${verb[key] ?? key}: no answer`, ...(basketId ? { basketId } : {}) });
      throw e;
    }
  };
}
