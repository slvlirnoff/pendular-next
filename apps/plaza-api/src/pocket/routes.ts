/**
 * Pocket's routes, under /api/pocket, on the shop's session (one SwissPass sign-in for both).
 *   GET  /me                          profile, cards, linked passes, providers, people, permissions
 *   PUT  /profile                     walking speed, step-free, bike, saved places
 *   GET  /tickets                     tickets from each connected Perron (mine, my children's, shared with me)
 *   GET  /alerts  POST /alerts/seen   notifications from every connected space (newest first, unread count)
 *   POST /perrons/:id  DELETE …       connect to a provider's Perron, or leave it
 *   POST /passes {perron, number, for?}   link a pass by its number   DELETE /passes/:perron/:number?for=
 *   POST /wards  DELETE /wards/:account  a child's profile kept by its guardian
 *   POST /invites {scopes}  GET /invites/:token  POST /invites/:token/accept|decline   "let someone book for me"
 *   DELETE /grants/:id                withdraw (owner) or give up (grantee) a permission
 *   GET  /people                      who I may put on a booking (the shop's "+ Add traveller")
 *   GET  /paths-options?with=         Paths options from the saved preferences
 *   GET  /events                      live: a space changed (server-sent events)
 *   POST /webhooks/perron             a Perron says spaces changed
 */
import { errorText, requestLang } from '../errorText.js';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Customer } from '../domain/types.js';
import { PocketError, type Pocket } from './pocket.js';

/** `webhookKey`: the key Pocket holds at the Perrons; a Perron's nudge carries it (X-Perron-Key). */
/**
 * `me`: who is signed in to Pocket. `shopMe`: who is signed in to the shop, for the two routes the shop calls on
 * its own host (people, paths-options); the rest of Pocket is Pocket's sign-in only.
 */
export function pocketRoutes(p: Pocket, me: (c: Context) => Customer | undefined, webhookKey?: string, shopMe: (c: Context) => Customer | undefined = me) {
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof PocketError) return c.json({ error: e.code, message: errorText(requestLang(c.req.header('x-plaza-lang')), e.message) }, e.status as 400);
    console.error(e);
    return c.json({ error: 'pocket', message: (e as Error).message }, 502);
  });
  const who = (c: Context): Customer => {
    const cu = me(c);
    if (!cu?.sub) throw new PocketError('sign_in', 'sign in with SwissPass first', 401);
    return cu;
  };
  const body = async <T>(c: Context) => ((await c.req.json().catch(() => ({}))) as T);

  app.get('/me', async (c) => c.json(await p.view(who(c))));
  app.put('/profile', async (c) => c.json({ profile: await p.setProfile(who(c), await body(c)) }));
  app.get('/tickets', async (c) => c.json(await p.tickets(who(c))));
  app.get('/alerts', async (c) => c.json(await p.alerts(who(c))));
  app.post('/alerts/seen', async (c) => {
    const b = await body<{ until?: string }>(c);
    await p.alertsSeen(who(c), typeof b.until === 'string' ? b.until : undefined);
    return c.body(null, 204);
  });
  app.post('/perrons/:id', async (c) => {
    await p.connect(who(c), c.req.param('id'));
    return c.json(await p.view(who(c)));
  });
  app.delete('/perrons/:id', async (c) => {
    await p.disconnect(who(c), c.req.param('id'));
    return c.json(await p.view(who(c)));
  });
  app.post('/passes', async (c) => {
    const b = await body<{ perron?: string; number?: string; for?: string }>(c);
    const rec = await p.linkPass(who(c), b.perron ?? 'mybuxi', String(b.number ?? ''), b.for);
    return c.json({ pass: rec, me: await p.view(who(c)) });
  });
  app.delete('/passes/:perron/:number', async (c) => {
    await p.unlinkPass(who(c), c.req.param('perron'), c.req.param('number'), c.req.query('for'));
    return c.json(await p.view(who(c)));
  });
  app.post('/wards', async (c) => {
    await p.addWard(who(c), await body(c));
    return c.json(await p.view(who(c)));
  });
  app.delete('/wards/:account', async (c) => {
    await p.removeWard(who(c), c.req.param('account'));
    return c.json(await p.view(who(c)));
  });
  app.post('/invites', async (c) => {
    const b = await body<{ scopes?: string[] }>(c);
    return c.json(await p.invite(who(c), Array.isArray(b.scopes) ? b.scopes.map(String) : []));
  });
  app.get('/invites/:token', async (c) => c.json(await p.invitation(c.req.param('token'))));
  app.post('/invites/:token/accept', async (c) => c.json(await p.accept(who(c), c.req.param('token'))));
  app.post('/invites/:token/decline', async (c) => {
    await p.decline(who(c), c.req.param('token'));
    return c.body(null, 204);
  });
  app.delete('/grants/:id', async (c) => {
    await p.revoke(who(c), c.req.param('id'));
    return c.json(await p.view(who(c)));
  });
  app.get('/people', async (c) => {
    const cu = shopMe(c);
    return c.json({ people: cu?.sub ? await p.people(cu) : [] });
  });
  app.get('/paths-options', async (c) => {
    const cu = shopMe(c);
    if (!cu?.sub) throw new PocketError('sign_in', 'sign in with SwissPass first', 401);
    const allowed = new Set((await p.people(cu)).map((x) => x.account));
    const with_ = (c.req.query('with') ?? '').split(',').filter((a) => allowed.has(a));
    return c.json({ o: await p.pathsOptions(cu, with_) });
  });

  app.get('/events', (c) => {
    const cu = who(c);
    return streamSSE(c, async (stream) => {
      const account = await p.ensure(cu);
      const queue: string[] = [];
      let wake: (() => void) | null = null;
      const off = p.subscribe(account, (e) => {
        queue.push(JSON.stringify(e));
        wake?.();
      });
      stream.onAbort(() => {
        off();
        wake?.();
      });
      await stream.writeSSE({ event: 'hello', data: '{}' });
      while (!stream.aborted) {
        if (!queue.length) await Promise.race([new Promise<void>((ok) => (wake = ok)), new Promise((ok) => setTimeout(ok, 25_000))]);
        wake = null;
        if (stream.aborted) break;
        if (!queue.length) {
          await stream.writeSSE({ event: 'ping', data: '{}' });
          continue;
        }
        for (const x of queue.splice(0)) await stream.writeSSE({ event: 'changed', data: x });
      }
      off();
    });
  });

  // From the Perrons: these spaces changed. Only a nudge (Pocket reads the spaces again with its own key).
  app.post('/webhooks/perron', async (c) => {
    if (webhookKey && c.req.header('x-perron-key') !== webhookKey) return c.json({ error: 'key' }, 401);
    const b = await body<{ perron?: string; accounts?: string[]; what?: string }>(c);
    const accounts = (b.accounts ?? []).filter((a) => typeof a === 'string' && /^acct:[a-z0-9]{8,64}$/.test(a)).slice(0, 50);
    if (!b.perron || !accounts.length) return c.json({ error: 'event' }, 400);
    await p.spacesChanged(String(b.perron).slice(0, 16), accounts, String(b.what ?? 'ticket').slice(0, 16));
    return c.body(null, 204);
  });
  return app;
}
