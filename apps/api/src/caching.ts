import type { MiddlewareHandler } from 'hono';

/**
 * How long a browser may keep what the sites serve. The page (HTML) is asked again at every
 * load, so an update shows without a forced refresh; the built files under /assets/ have the
 * hash of their content in their name (Vite), so a new version is a new name and the old one can
 * be kept for a year. Other files (fonts, icons, map style) and the API are left as they are.
 */
export function cacheControl(path: string, contentType: string | null): string | null {
  if (path.startsWith('/api/')) return null;
  if (/\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(path)) return 'public, max-age=31536000, immutable';
  if (contentType?.startsWith('text/html')) return 'no-cache';
  return null;
}

/** Sets Cache-Control on what the sites serve (cacheControl), unless a route already did. */
export const caching: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.res.status !== 200 || c.res.headers.has('cache-control')) return;
  const value = cacheControl(c.req.path, c.res.headers.get('content-type'));
  if (!value) return;
  // A response handed over from another app (a site on a host of its own) may hold its headers fixed.
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set('cache-control', value);
};
