/**
 * Counting how the tools are used: pages opened and what is done on them, sent to the Umami of
 * the installation (deploy/compose.yml, "stats"), on the page's own host. No cookie, nothing
 * stored in the browser.
 *
 * What is sent says what was done, never where: the path of the page without its query (which
 * holds the places), the name of an action and a few words or numbers about it (a mode, a
 * layer, a duration). No place, no coordinates, nothing typed.
 *
 * Without an Umami behind (development, an installation without statistics) the first answer
 * says so and nothing more is sent.
 */
export type Site = 'pareto' | 'paths' | 'prisme';

/** The sites as deploy/stats-sites.mjs creates them in Umami. */
const WEBSITE: Record<Site, string> = {
  pareto: '0c268647-09ef-4862-b86e-acb2bc246be0',
  paths: 'ec55a02f-d397-47f3-9f07-8a81042e7b3b',
  prisme: '4d6cf11b-adbc-4d1c-bf31-a2fff311195a',
};

/** Caddy hands this to Umami's /api/send (deploy/Caddyfile). */
const SEND = '/_s/api/send';

export type EventData = Record<string, string | number | boolean | null | undefined>;

let site: Site | null = null;
let off = import.meta.env.DEV && import.meta.env.VITE_STATS !== '1';
/** Umami's answer to the last event: sent back, it keeps the visit together without a cookie. */
let cache: string | undefined;
/** One at a time and in order: an action is counted after the page it happened on. */
let queue: Promise<void> = Promise.resolve();
let lastPage: string | null = null;

async function post(payload: Record<string, unknown>): Promise<void> {
  if (off) return;
  try {
    const res = await fetch(SEND, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cache ? { 'x-umami-cache': cache } : {}) },
      body: JSON.stringify({ type: 'event', payload }),
      // Still sent when the page is left right after.
      keepalive: true,
      credentials: 'omit',
    });
    if (!res.ok) {
      off = true;
      return;
    }
    const answer = (await res.json().catch(() => null)) as { cache?: string } | null;
    if (answer?.cache) cache = answer.cache;
  } catch {
    off = true;
  }
}

function send(extra: Record<string, unknown>): void {
  if (off || !site || typeof window === 'undefined') return;
  const payload = {
    website: WEBSITE[site],
    hostname: location.hostname,
    language: navigator.language,
    screen: `${screen.width}x${screen.height}`,
    // The path alone: the query holds the places of a search.
    url: location.pathname,
    ...extra,
  };
  queue = queue.then(() => post(payload));
}

/** Where the visitor came from: another site's address without its query, nothing for a page of this one. */
function comingFrom(): string | undefined {
  try {
    if (!document.referrer) return undefined;
    const r = new URL(document.referrer);
    return r.hostname === location.hostname ? undefined : r.origin + r.pathname;
  } catch {
    return undefined;
  }
}

/** Which site this page counts for; then counts the page. Called once, when the page starts. */
export function startStats(which: Site): void {
  site = which;
  page();
}

/** A page is shown: called again when the path changes (another language, the method page). */
export function page(): void {
  if (lastPage === location.pathname) return;
  const first = lastPage === null;
  lastPage = location.pathname;
  send(first ? { referrer: comingFrom() } : {});
}

/** Something was done: its name ("trips", "layer") and what says how, in a few plain values. */
export function track(name: string, data?: EventData): void {
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(data ?? {})) if (v !== null && v !== undefined) clean[k] = v;
  send({ name, ...(Object.keys(clean).length ? { data: clean } : {}) });
}

/**
 * A duration as a range ("5-10 s"): what a wait was like, comparable from one event to another.
 */
export function seconds(ms: number): string {
  const s = ms / 1000;
  for (const [limit, label] of [[1, '<1 s'], [2, '1-2 s'], [5, '2-5 s'], [10, '5-10 s'], [20, '10-20 s'], [40, '20-40 s'], [60, '40-60 s'], [120, '1-2 min']] as const) if (s < limit) return label;
  return '>2 min';
}

const settling = new Map<string, number>();

/**
 * Counts a value once it has stopped changing (a slider being dragged): the last one after
 * `wait` ms. `key` names what is changing: one timer each.
 */
export function trackSettled(key: string, name: string, data: EventData, wait = 1500): void {
  window.clearTimeout(settling.get(key));
  settling.set(
    key,
    window.setTimeout(() => {
      settling.delete(key);
      track(name, data);
    }, wait),
  );
}

/** A count as a range ("21-100"): how big a list was, not its size. */
export function range(n: number): string {
  for (const [limit, label] of [[1, '0'], [21, '1-20'], [101, '21-100'], [501, '101-500'], [2001, '501-2000']] as const) if (n < limit) return label;
  return '>2000';
}
