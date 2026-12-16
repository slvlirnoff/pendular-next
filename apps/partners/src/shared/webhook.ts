import { bus, type Partner } from './log.js';
import { sleep } from './mock.js';

export interface Delivery {
  id: string;
  eventId: string;
  type: string;
  url: string;
  attempts: { at: string; status: number | null; ms: number; reply?: string; error?: string }[];
  /** Status of the last attempt; null while waiting or on network error. */
  status: number | null;
  basketId?: string;
  headers: Record<string, string>;
  body: string;
}

export interface SendOptions {
  partner: Partner;
  url: string;
  type: string;
  eventId: string;
  body: string;
  headers: Record<string, string>;
  basketId?: string;
  summary: string;
  /** Wait before the first attempt (fault: late webhook). */
  delayMs?: number;
  /** Attempts in all (default 3), with 2 s and 6 s between them. */
  attempts?: number;
  /** Fault: drop it, nothing is sent. */
  drop?: boolean;
}

/**
 * Deliver one webhook to Plaza, retrying like the real partners do, and log each attempt on the bus.
 * Returns at once; the delivery record fills in as attempts are made.
 */
export function sendWebhook(o: SendOptions, store?: Delivery[]): Delivery {
  const d: Delivery = { id: `wh_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, eventId: o.eventId, type: o.type, url: o.url, attempts: [], status: null, basketId: o.basketId, headers: o.headers, body: o.body };
  store?.push(d);
  const ev = bus.add({
    partner: o.partner, direction: 'webhook', method: 'POST', path: o.type, basketId: o.basketId,
    summary: o.drop ? `${o.summary} · dropped on purpose (fault switch)` : o.delayMs ? `${o.summary} · held back ${Math.round(o.delayMs / 1000)} s (fault switch)` : `${o.summary} · sending`,
    request: { headers: o.headers, body: safe(o.body) },
  });
  if (o.drop) return d;
  void (async () => {
    if (o.delayMs) await sleep(o.delayMs);
    const max = o.attempts ?? 3;
    for (let i = 0; i < max; i++) {
      if (i > 0) await sleep(i === 1 ? 2000 : 6000);
      const t0 = performance.now();
      try {
        const res = await fetch(o.url, { method: 'POST', headers: { 'content-type': 'application/json', ...o.headers }, body: o.body, signal: AbortSignal.timeout(10_000) });
        const reply = (await res.text()).slice(0, 2000);
        const ms = Math.round(performance.now() - t0);
        d.attempts.push({ at: new Date().toISOString(), status: res.status, ms, reply });
        d.status = res.status;
        bus.update(ev.id, {
          status: res.status, ms,
          summary: res.ok ? `${o.summary} · Plaza answered ${res.status}` : `${o.summary} · Plaza answered ${res.status}${i + 1 < max ? ', retrying' : ', giving up'}`,
          response: { body: safe(reply) },
        });
        if (res.ok) return;
      } catch (e) {
        const ms = Math.round(performance.now() - t0);
        d.attempts.push({ at: new Date().toISOString(), status: null, ms, error: (e as Error).message });
        bus.update(ev.id, { ms, summary: `${o.summary} · Plaza not reachable${i + 1 < max ? ', retrying' : ', giving up'}`, response: { body: (e as Error).message } });
      }
    }
  })();
  return d;
}

function safe(s: string): unknown {
  try { return JSON.parse(s); } catch { return s; }
}
