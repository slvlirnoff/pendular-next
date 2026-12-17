/**
 * The providers' Perrons (apps/perron): Plaza's OSDM calls already go through them (SMAPI_BASE, ONDEMAND_BASE);
 * this is their own record interface. Plaza reads each traveller's ticket there (the shared ticket schema: the
 * provider's barcode and live status, the traveller's own link) and the one a provider changed.
 */
import type { Alert, Pass, StoredRecord, Ticket } from '@pareto/schemas';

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

/** A ticket as a wallet reads it in a traveller's space: as the traveller, the purchaser, or both. */
export type SpaceTicket = TicketRecord & { role: 'traveller' | 'purchaser' | 'both' };

export class PerronRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/**
 * A wallet's side of a Perron (Pocket): connect to a traveller's space after an ownership check, read the
 * tickets in it (as traveller and as purchaser), link passes by number. The Perron tells the wallet's webhook
 * when a space changes.
 */
export function perronWallet(cfg: PerronConfig & { id: string; name: string; prefix?: string }) {
  const f = cfg.fetch ?? fetch;
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await f(`${cfg.base}${path}`, {
      method,
      headers: { 'X-Perron-Key': cfg.key, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await r.json().catch(() => ({}))) as T & { error?: string; message?: string };
    if (!r.ok) throw new PerronRefused(r.status, j.error ?? 'perron', j.message ?? `${cfg.name} said ${r.status}`);
    return j;
  }
  const sp = (account: string) => `${cfg.prefix ?? '/x-perron'}/spaces/${encodeURIComponent(account)}`;
  return {
    id: cfg.id,
    name: cfg.name,
    connect: (account: string, holder: { firstName?: string; lastName?: string; birthDate?: string }) =>
      call<{ account: string; readers: string[] }>('POST', `${sp(account)}/readers`, { proof: { kind: 'trusted_wallet' }, holder }),
    leave: (account: string) => call<unknown>('DELETE', `${sp(account)}/readers`),
    tickets: async (account: string) => (await call<{ rev: number; records: SpaceTicket[] }>('GET', `${sp(account)}/tickets`)).records,
    passes: async (account: string, fresh = false) => (await call<{ records: StoredRecord<Pass>[] }>('GET', `${sp(account)}/passes${fresh ? '?fresh=1' : ''}`)).records,
    linkPass: (account: string, number: string) => call<StoredRecord<Pass>>('POST', `${sp(account)}/passes`, { number }),
    unlinkPass: (account: string, number: string) => call<unknown>('DELETE', `${sp(account)}/passes/${encodeURIComponent(number)}`),
    /** The traveller's notifications in this space (shared alert schema), newest first. */
    alerts: async (account: string, since = 0) => (await call<{ rev: number; records: StoredRecord<Alert>[] }>('GET', `${sp(account)}/alerts${since ? `?since=${since}` : ''}`)).records,
  };
}
export type PerronWallet = ReturnType<typeof perronWallet>;
/** A space that holds only notifications (a marketplace's own: Plaza's under /x-plaza). */
export type AlertSpace = Pick<PerronWallet, 'id' | 'name' | 'connect' | 'leave' | 'alerts'>;
