/**
 * The providers' Perrons (apps/perron): Plaza's OSDM calls already go through them (SMAPI_BASE, ONDEMAND_BASE);
 * this is their own record interface. Plaza reads each traveller's ticket there (the shared ticket schema: the
 * provider's barcode and live status, the traveller's own link) and the one a provider changed.
 */
import type { StoredRecord, Ticket } from '@pareto/schemas';

export interface PerronConfig {
  base: string;
  key: string;
  fetch?: typeof fetch;
}

export type TicketRecord = StoredRecord<Ticket> & { link?: string; linkUntil?: string };

export function perronClient(cfg: PerronConfig) {
  const f = cfg.fetch ?? fetch;
  async function get<T>(path: string, keyed = true): Promise<T | null> {
    const r = await f(`${cfg.base}${path}`, { headers: keyed ? { 'X-Perron-Key': cfg.key, accept: 'application/json' } : { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Perron ${path} → ${r.status}`);
    return (await r.json()) as T;
  }
  return {
    base: cfg.base,
    /** A booking's tickets, one per traveller. */
    async tickets(bookingId: string): Promise<TicketRecord[]> {
      return (await get<{ records: TicketRecord[] }>(`/x-perron/tickets?booking=${encodeURIComponent(bookingId)}`))?.records ?? [];
    },
    /** One ticket; fresh: the Perron reads the provider again first (a live check). */
    ticket: (fulfillmentId: string, fresh = false) => get<TicketRecord>(`/x-perron/tickets/${encodeURIComponent(fulfillmentId)}${fresh ? '?fresh=1' : ''}`),
    /** A traveller's ticket by its link (no key: the link is the key). */
    link: (token: string) => get<TicketRecord>(`/x-perron/links/${encodeURIComponent(token)}`, false),
    async reset(adminToken: string): Promise<void> {
      await f(`${cfg.base}/x-perron/reset`, { method: 'POST', headers: { 'X-Demo-Admin': adminToken }, signal: AbortSignal.timeout(5000) });
    },
  };
}
export type PerronClient = ReturnType<typeof perronClient>;
