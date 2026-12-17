/** Calls to Pocket's routes in the Plaza API (/api/pocket, same sign-in as the shop). */
import type { Alert, Pass, Profile, SavedPlace, StoredRecord, Ticket, CompanionScope } from '../../../../packages/schemas/src/index';
import { ApiError, langHeader } from '../api';

export type { Alert, CompanionScope, Pass, Profile, SavedPlace, Ticket };

export interface PocketTicket extends StoredRecord<Ticket> {
  link?: string;
  role: 'traveller' | 'purchaser' | 'both';
  perron: string;
  whose: string;
  via: 'own' | 'guardian' | 'companion';
}
/** A notification: the publisher's record, the space it came from (a provider, Plaza) and whose space it is. */
export interface PocketAlert extends StoredRecord<Alert> {
  source: string;
  whose: string;
}
export interface PocketAlerts {
  alerts: PocketAlert[];
  unread: number;
  seenAt: string | null;
  errors: string[];
}
export interface PocketView {
  account: string;
  profile: Profile | null;
  cards: Pass[];
  passes: (StoredRecord<Pass> & { perron: string; whose: string })[];
  perrons: { id: string; name: string; connected: boolean; passes: boolean; kind: 'provider' | 'marketplace' }[];
  declined: { name: string; at: string }[];
  wards: ({ account: string } & Profile)[];
  given: { id: string; grantee: string; granteeName?: string; scopes: CompanionScope[]; createdAt: string }[];
  received: { id: string; owner: string; ownerName: string; scopes: CompanionScope[]; createdAt: string }[];
}
export interface Invitation {
  owner: string;
  ownerName: string;
  scopes: CompanionScope[];
  expiresAt: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/pocket${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...langHeader(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, j.error ?? 'error', j.message ?? `HTTP ${res.status}`);
  return j as T;
}

export const pocketApi = {
  /** Pocket's own sign-in (its SwissPass client), back to `returnTo` on Pocket's address. */
  session: () => call<{ customer: { firstName: string; lastName: string } | null }>('GET', '/session'),
  loginUrl: (returnTo: string, lang: string) => `/api/pocket/auth/login?${new URLSearchParams({ returnTo, lang })}`,
  logout: () => call<{ logoutUrl: string | null }>('POST', '/auth/logout'),
  me: () => call<PocketView>('GET', '/me'),
  tickets: () => call<{ tickets: PocketTicket[]; errors: { perron: string; message: string }[] }>('GET', '/tickets'),
  alerts: () => call<PocketAlerts>('GET', '/alerts'),
  alertsSeen: (until?: string) => call<null>('POST', '/alerts/seen', until ? { until } : {}),
  profile: (p: { walkSpeed?: string; stepFree?: boolean; bike?: boolean; savedPlaces?: SavedPlace[] }) => call<{ profile: Profile }>('PUT', '/profile', p),
  connect: (perron: string) => call<PocketView>('POST', `/perrons/${perron}`),
  disconnect: (perron: string) => call<PocketView>('DELETE', `/perrons/${perron}`),
  linkPass: (q: { perron: string; number: string; for?: string }) => call<{ me: PocketView }>('POST', '/passes', q),
  unlinkPass: (perron: string, number: string, whose?: string) => call<PocketView>('DELETE', `/passes/${perron}/${encodeURIComponent(number)}${whose ? `?for=${encodeURIComponent(whose)}` : ''}`),
  addWard: (q: { firstName: string; lastName: string; birthDate: string }) => call<PocketView>('POST', '/wards', q),
  removeWard: (account: string) => call<PocketView>('DELETE', `/wards/${encodeURIComponent(account)}`),
  invite: (scopes: CompanionScope[]) => call<{ token: string; scopes: CompanionScope[] }>('POST', '/invites', { scopes }),
  invitation: (token: string) => call<Invitation>('GET', `/invites/${encodeURIComponent(token)}`),
  decline: (token: string) => call<null>('POST', `/invites/${encodeURIComponent(token)}/decline`),
  accept: (token: string) => call<{ ownerName: string }>('POST', `/invites/${encodeURIComponent(token)}/accept`),
  revoke: (id: string) => call<PocketView>('DELETE', `/grants/${encodeURIComponent(id)}`),
  pathsOptions: (with_: string[] = []) => call<{ o: string }>('GET', `/paths-options${with_.length ? `?with=${with_.map(encodeURIComponent).join(',')}` : ''}`),
};
