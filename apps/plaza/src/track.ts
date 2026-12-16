/**
 * Page views of the shop, sent to the Umami of the installation on the page's own host
 * (POST /_s/api/send, deploy/plaza/Caddyfile), like the Pareto sites (apps/web/src/lib/track.ts).
 * No cookie, nothing stored in the browser.
 *
 * Only the kind of page is sent: basket and order ids are replaced (/basket/:id, /order/:id) and the
 * query (a Paths payload with places and travellers, tokens, a Stripe session) is dropped. No name,
 * e-mail, basket or order id ever leaves.
 *
 * The site: VITE_PLAZA_STATS_WEBSITE (deploy/stats-sites.mjs, "Plaza demo"); empty, or no Umami
 * behind (development), and nothing is sent.
 */
const WEBSITE: string = import.meta.env.VITE_PLAZA_STATS_WEBSITE ?? '';
const SEND = '/_s/api/send';

let off = !WEBSITE || (import.meta.env.DEV && import.meta.env.VITE_STATS !== '1');
/** Umami's answer to the last event: sent back, it keeps the visit together without a cookie. */
let cache: string | undefined;
let queue: Promise<void> = Promise.resolve();
let last: string | null = null;

/** The path as counted: ids replaced, no query, no hash. */
export function pagePath(path: string): string {
  const p = path.split(/[?#]/)[0] || '/';
  const parts = p.split('/').filter(Boolean);
  if (parts[0] === 'basket' && parts[1] && parts[1] !== 'new') return '/basket/:id';
  if (parts[0] === 'order' && parts[1]) return '/order/:id';
  if (parts[0] === 'basket' && parts[1] === 'new') return '/basket/new';
  return '/' + parts.join('/');
}

async function post(payload: Record<string, unknown>): Promise<void> {
  if (off) return;
  try {
    const res = await fetch(SEND, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cache ? { 'x-umami-cache': cache } : {}) },
      body: JSON.stringify({ type: 'event', payload }),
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

/** Where the visitor came from: another site's address without its query; nothing for this site. */
function comingFrom(): string | undefined {
  try {
    if (!document.referrer) return undefined;
    const r = new URL(document.referrer);
    return r.hostname === location.hostname ? undefined : r.origin + r.pathname;
  } catch {
    return undefined;
  }
}

/** One page view; the same page twice in a row counts once. */
export function trackPage(path: string, lang: string): void {
  if (off || typeof window === 'undefined') return;
  const url = pagePath(path);
  if (url === last) return;
  const first = last === null;
  last = url;
  const referrer = first ? comingFrom() : undefined;
  const payload = {
    website: WEBSITE,
    hostname: location.hostname,
    language: lang,
    screen: `${screen.width}x${screen.height}`,
    url,
    title: document.title,
    ...(referrer ? { referrer } : {}),
  };
  queue = queue.then(() => post(payload));
}
