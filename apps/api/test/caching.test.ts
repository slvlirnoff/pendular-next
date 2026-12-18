import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { cacheControl, caching } from '../src/caching.js';

describe('cache control of the sites', () => {
  it('asks again for a page, keeps a built file for a year, leaves the rest', () => {
    expect(cacheControl('/fr/', 'text/html; charset=utf-8')).toBe('no-cache');
    expect(cacheControl('/prisme/en/', 'text/html')).toBe('no-cache');
    expect(cacheControl('/assets/index-C0zyEvZa.js', 'text/javascript')).toBe('public, max-age=31536000, immutable');
    expect(cacheControl('/paths/assets/index-BEwMUo1s.css', 'text/css')).toBe('public, max-age=31536000, immutable');
    // The Inter files: not hashed, but they never change.
    expect(cacheControl('/fonts/Inter-400.woff2', 'font/woff2')).toBe('public, max-age=2592000');
    // Not hashed: another font, the map's glyphs, the map style, an icon.
    expect(cacheControl('/fonts/Noto%20Sans%20Regular/0-255.pbf', 'application/x-protobuf')).toBeNull();
    expect(cacheControl('/fonts/inter.woff2', 'font/woff2')).toBeNull();
    expect(cacheControl('/map/style.json', 'application/json')).toBeNull();
    // The API decides for itself, whatever it answers.
    expect(cacheControl('/api/health', 'text/html')).toBeNull();
  });

  it('sets the header on what a route answers, unless the route did', async () => {
    const app = new Hono();
    app.use('*', caching);
    app.get('/fr/', (c) => c.html('<p>page</p>'));
    app.get('/assets/app-abcdef12.js', (c) => c.body('x', 200, { 'content-type': 'text/javascript' }));
    app.get('/own/', (c) => c.html('<p>page</p>', 200, { 'cache-control': 'max-age=60' }));
    // A response handed over from another app, as for a site on a host of its own.
    const other = new Hono();
    other.get('/other/', (c) => c.html('<p>other</p>'));
    app.get('/other/', (c) => other.fetch(c.req.raw));
    expect((await app.request('/fr/')).headers.get('cache-control')).toBe('no-cache');
    expect((await app.request('/assets/app-abcdef12.js')).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await app.request('/own/')).headers.get('cache-control')).toBe('max-age=60');
    expect((await app.request('/other/')).headers.get('cache-control')).toBe('no-cache');
    expect(await (await app.request('/fr/')).text()).toBe('<p>page</p>');
  });
});
