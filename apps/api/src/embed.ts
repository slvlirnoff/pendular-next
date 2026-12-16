import type { MiddlewareHandler } from 'hono';

/**
 * Paths on other sites (<paths-planner>, apps/paths-embed): which sites may ask the Paths API
 * from their pages, and how much.
 *
 * PATHS_EMBED_SITES lists them, one site key and its page addresses per entry, entries
 * separated by ";" (or new lines), addresses by ",":
 *   PATHS_EMBED_SITES="gletschblick-7Hq2=https://www.hotel-gletschblick.ch,https://hotel-gletschblick.ch; demo-x81=*"
 * "*" lets any page use that key (for trying the widget out; give it a small budget). A key
 * is not a secret (it is in the page): what it does is tie a budget and an address to a site,
 * and let one be withdrawn.
 *
 * PATHS_EMBED_PER_MINUTE (default 60) is each key's budget of requests a minute: a search is one
 * request, its prices one more, place suggestions one per pause in typing.
 *
 * The planner's own pages (no Origin header, or this server's own) are not concerned.
 */
export interface EmbedSite {
  key: string;
  /** Page origins ("https://www.example.ch"), or "*" for any. */
  origins: string[];
}

export function parseSites(v: string | undefined): EmbedSite[] {
  return (v ?? '')
    .split(/[;\n]/)
    .map((e) => e.trim())
    .filter(Boolean)
    .flatMap((e) => {
      const [key, list = ''] = e.split('=', 2).map((x) => x.trim()) as [string, string?];
      const origins = list.split(',').map((o) => o.trim().replace(/\/$/, '').toLowerCase()).filter(Boolean);
      return /^[\w-]{4,64}$/.test(key) && origins.length ? [{ key, origins }] : [];
    });
}

/** At most `perMinute` a minute for each key, refilled continuously (a token bucket). */
export class Budget {
  #buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    readonly perMinute: number,
    private now: () => number = Date.now,
  ) {}
  take(key: string): boolean {
    const t = this.now();
    const b = this.#buckets.get(key) ?? { tokens: this.perMinute, at: t };
    b.tokens = Math.min(this.perMinute, b.tokens + ((t - b.at) / 60000) * this.perMinute);
    b.at = t;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.#buckets.set(key, b);
    return ok;
  }
}

const ALLOW_HEADERS = 'content-type, x-paths-key';

/**
 * CORS for the Paths API, with site keys. A request from another site's page carries its Origin;
 * it is answered only with a key listed for that origin, and within the key's budget. The answer
 * says which origin may read it (never "*"), and never with cookies.
 */
export function embedAccess(sites: EmbedSite[], budget: Budget, selfOrigins: (host: string | undefined) => string[]): MiddlewareHandler {
  const anyOrigin = (o: string) => sites.some((s) => s.origins.includes('*') || s.origins.includes(o));
  return async (c, next) => {
    const origin = c.req.header('origin')?.toLowerCase();
    if (!origin || selfOrigins(c.req.header('host')).includes(origin)) return next();
    const cors = (res: Response) => {
      res.headers.set('access-control-allow-origin', origin);
      res.headers.append('vary', 'Origin');
      return res;
    };
    // The browser asks first, without the key: answer for any origin some key admits.
    if (c.req.method === 'OPTIONS') {
      if (!anyOrigin(origin)) return c.body(null, 403);
      const res = new Response(null, { status: 204 });
      res.headers.set('access-control-allow-methods', 'GET, POST');
      res.headers.set('access-control-allow-headers', ALLOW_HEADERS);
      res.headers.set('access-control-max-age', '86400');
      return cors(res);
    }
    const key = c.req.header('x-paths-key') ?? '';
    const site = sites.find((s) => s.key === key && (s.origins.includes('*') || s.origins.includes(origin)));
    if (!site) return cors(c.json({ error: 'this site is not set up for Paths: unknown key, or not for this address' }, 403));
    if (!budget.take(site.key)) {
      const res = c.json({ error: 'too many requests for this site, try again in a minute' }, 429);
      res.headers.set('retry-after', '30');
      return cors(res);
    }
    await next();
    c.res = cors(new Response(c.res.body, c.res));
  };
}

/** The origins of this server's own pages, for the host a request names. */
export function ownOrigins(host: string | undefined): string[] {
  if (!host) return [];
  const h = host.toLowerCase();
  return [`https://${h}`, `http://${h}`];
}
