import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { bus, type DemoEvent } from '../shared/log.js';
import { BASE_CSS } from '../shared/console.js';
import { adminOk, cors, escapeHtml, publicMode, sseOf, viewOk, VIEW_REFUSED, type Mock } from '../shared/mock.js';

/**
 * The partners hub: one address for the Behind the scenes panel. Merged live events of the four mocks,
 * Plaza's own lines and the emails in Mailpit; each partner's state for one basket; fault switches;
 * reset of everything; the panel script.
 */

export interface HubOptions {
  mocks: Mock[];
  publicUrl: string;
  /** Mailpit HTTP API, e.g. http://localhost:8025 (inbox UI at the same address). */
  mailpitUrl: string;
  /** Mailpit inbox as people open it (behind Caddy: /mail). */
  mailpitPublicUrl: string;
  /** Seconds between two resets from the public page (0 = no limit). */
  resetEverySeconds: number;
}

interface MailSummary { id: string; subject: string; to: string; from: string; created: string; attachments: number; basketId?: string }

export function createHub(o: HubOptions) {
  const app = new Hono();
  app.use('*', cors());
  const byPartner = new Map(o.mocks.map((m) => [m.info.partner, m]));
  let lastReset = 0;
  const panelJs = readFileSync(new URL('./panel.js', import.meta.url), 'utf8');

  // ── Mailpit ───────────────────────────────────────────────────────────────────────
  const mails = new Map<string, MailSummary>();
  let mailOk: boolean | null = null;
  async function pollMail() {
    try {
      const r = await fetch(`${o.mailpitUrl}/api/v1/messages?limit=100`, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { messages: { ID: string; Subject: string; To: { Address: string }[]; From: { Address: string }; Created: string; Attachments: number }[] };
      mailOk = true;
      for (const m of j.messages.slice().reverse()) {
        if (mails.has(m.ID)) continue;
        let basketId: string | undefined;
        try {
          const h = (await (await fetch(`${o.mailpitUrl}/api/v1/message/${m.ID}/headers`, { signal: AbortSignal.timeout(3000) })).json()) as Record<string, string[]>;
          basketId = h['X-Plaza-Basket']?.[0];
        } catch { /* no headers */ }
        const s: MailSummary = { id: m.ID, subject: m.Subject, to: m.To.map((x) => x.Address).join(', '), from: m.From?.Address ?? '', created: m.Created, attachments: m.Attachments, basketId };
        mails.set(m.ID, s);
        bus.add({ partner: 'mail', direction: 'outbound', summary: `Email to ${s.to}: “${s.subject}”${s.attachments ? `, ${s.attachments} attachment${s.attachments > 1 ? 's' : ''}` : ''}`, basketId, ts: m.Created, response: { body: { id: m.ID, from: s.from, to: s.to, subject: s.subject } } });
      }
    } catch {
      mailOk = false;
    }
  }
  const mailTimer = setInterval(pollMail, 3000);
  mailTimer.unref();
  void pollMail();

  // ── Routes ────────────────────────────────────────────────────────────────────────
  app.get('/', (c) => c.html(indexPage()));
  app.get('/panel.js', (c) => c.body(panelJs, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }));
  app.get('/events', (c) => {
    const basket = c.req.query('basket') || undefined;
    if (!viewOk(c, basket)) return c.json(VIEW_REFUSED, 403);
    return sseOf(c, null, basket, c.req.query('since') || undefined);
  });
  /** Plaza can post its own lines (partner "plaza") so the panel shows "Plaza asked, partner answered". */
  app.post('/events', async (c) => {
    const b = (await c.req.json().catch(() => null)) as Partial<DemoEvent> | null;
    // A line for one basket shows only in that basket's panel; a line for everyone needs admin.
    if (!b?.basketId && !adminOk(c)) return c.json({ error: 'basketId required; lines for every basket need X-Demo-Admin' }, 403);
    if (!b?.summary) return c.json({ error: 'summary is required' }, 400);
    const e = bus.add({ partner: 'plaza', direction: b.direction ?? 'note', summary: String(b.summary).slice(0, 400), basketId: b.basketId, method: b.method, path: b.path, status: b.status, ms: b.ms, request: b.request, response: b.response });
    return c.json(e, 201);
  });

  app.get('/state', (c) => {
    const basket = c.req.query('basket') || undefined;
    if (!viewOk(c, basket)) return c.json(VIEW_REFUSED, 403);
    const out: Record<string, unknown> = {};
    for (const m of o.mocks) out[m.info.partner] = m.state(basket);
    out.mail = mailOk === false ? null : [...mails.values()].filter((m) => !basket || m.basketId === basket).reverse();
    out.faults = Object.fromEntries(o.mocks.map((m) => [m.info.partner, m.faults.all(basket)]));
    out.publicMode = publicMode();
    out.consoles = Object.fromEntries(o.mocks.map((m) => [m.info.partner, `${m.info.publicUrl}/console`]));
    out.mailUrl = publicMode() ? null : o.mailpitPublicUrl;
    return c.json(out);
  });

  // A fault switch for one basket (body.basket or ?basket=) is open to its visitor; a global one needs admin.
  app.post('/faults', async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { partner?: string; name?: string; value?: unknown; basket?: string };
    const basket = b.basket || c.req.query('basket') || undefined;
    if (!basket && !adminOk(c)) return c.json({ error: 'Name your basket to switch faults for it; global switches need X-Demo-Admin' }, 403);
    const m = byPartner.get(b.partner as never);
    if (!m || !b.name) return c.json({ error: 'partner and name are required' }, 400);
    const admin = c.req.header('x-demo-admin');
    const r = await m.app.request(`/console/faults${basket ? `?basket=${encodeURIComponent(basket)}` : ''}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(admin ? { 'x-demo-admin': admin } : {}) }, body: JSON.stringify({ [b.name]: b.value }) });
    return c.json(await r.json(), r.status as 200);
  });

  app.post('/reset', async (c) => {
    const basket = c.req.query('basket') || undefined;
    if (basket && !adminOk(c)) {
      // Public demo: a visitor's Reset puts their basket's fault switches back; the others' data stays.
      for (const m of o.mocks) m.faults.clearBasket(basket);
      bus.add({ partner: 'plaza', direction: 'note', summary: 'Fault switches of this basket reset', basketId: basket });
      return c.json({ ok: true, scope: 'basket', at: new Date().toISOString() });
    }
    if (!adminOk(c)) return c.json({ error: 'X-Demo-Admin required' }, 403);
    const wait = lastReset + o.resetEverySeconds * 1000 - Date.now();
    if (wait > 0 && !(process.env.DEMO_ADMIN_TOKEN && c.req.header('x-demo-admin'))) return c.json({ error: `Reset again in ${Math.ceil(wait / 1000)} s` }, 429);
    lastReset = Date.now();
    for (const m of o.mocks) m.reset();
    bus.clear();
    mails.clear();
    let mail = 'not reachable';
    try {
      const r = await fetch(`${o.mailpitUrl}/api/v1/messages`, { method: 'DELETE', signal: AbortSignal.timeout(3000) });
      mail = r.ok ? 'emptied' : `answered ${r.status}`;
    } catch { /* no Mailpit */ }
    bus.add({ partner: 'plaza', direction: 'note', summary: `Demo reset: the four partners reseeded, test inbox ${mail}` });
    return c.json({ ok: true, mail, at: new Date().toISOString() });
  });

  for (const action of ['play', 'advance']) {
    app.post(`/ondemand/rides/:id/${action}`, async (c) => {
      const m = byPartner.get('ondemand');
      if (!m) return c.json({ error: 'no on-demand mock' }, 404);
      const r = await m.app.request(`/console/rides/${encodeURIComponent(c.req.param('id'))}/${action}${c.req.query('every') ? `?every=${c.req.query('every')}` : ''}`, { method: 'POST' });
      return c.json(await r.json(), r.status as 200);
    });
  }

  app.get('/mail/messages', (c) => {
    const basket = c.req.query('basket') || undefined;
    if (!viewOk(c, basket)) return c.json(VIEW_REFUSED, 403);
    return c.json({ reachable: mailOk !== false, messages: [...mails.values()].filter((m) => !basket || m.basketId === basket).reverse() });
  });
  app.get('/mail/messages/:id', async (c) => {
    const basket = c.req.query('basket') || undefined;
    const known = mails.get(c.req.param('id'));
    if (!adminOk(c) && (!basket || known?.basketId !== basket)) return c.json(VIEW_REFUSED, 403);
    try {
      const r = await fetch(`${o.mailpitUrl}/api/v1/message/${encodeURIComponent(c.req.param('id'))}`, { signal: AbortSignal.timeout(3000) });
      return c.json(await r.json(), r.status as 200);
    } catch {
      return c.json({ error: 'Mailpit not reachable' }, 502);
    }
  });

  function indexPage() {
    const rows = o.mocks.map((m) => `<tr><td><b>${escapeHtml(m.info.title)}</b><div class="subtle">${escapeHtml(m.info.imitates)}</div></td><td><a href="${m.info.publicUrl}/console">Console</a></td><td class="mono">${escapeHtml(m.info.publicUrl)}</td></tr>`).join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Plaza demo partners</title><link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='11' fill='%23636b78'/%3E%3Cg transform='translate(24 24) scale(.8) translate(-24 -24)' fill='none' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cg transform='scale(2)' stroke-width='1.7'%3E%3Ccircle cx='5' cy='6' r='2.2' stroke='%23ffffff'/%3E%3Ccircle cx='5' cy='18' r='2.2' stroke='%23ffffff'/%3E%3Ccircle cx='19' cy='12' r='2.2' fill='%23ffffff' stroke='%23ffffff'/%3E%3Cpath d='M7.2 6h2.3c2.5 0 3 6 5.5 6h1.8M7.2 18h2.3c2.5 0 3-6 5.5-6' stroke='%23ffffff'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E"><style>${BASE_CSS}
      body{display:flex;min-height:100vh}main{flex:1;max-width:900px;margin:0 auto;padding:24px;display:grid;gap:16px;align-content:start}aside{width:420px;height:100vh;position:sticky;top:0}</style></head><body>
      <main><div class="mockbar" style="border-radius:6px">Demo · these are stand-ins for Plaza's partners, speaking their real interfaces</div>
      <h1 style="margin:0;font:700 24px var(--font-sans)">Plaza demo partners</h1>
      <section class="card"><table><tr><th>Partner</th><th></th><th>Address</th></tr>${rows}
      <tr><td><b>Test inbox</b><div class="subtle">Mailpit catches every email Plaza sends</div></td><td><a href="${escapeHtml(o.mailpitPublicUrl)}">Inbox</a></td><td class="mono">${escapeHtml(o.mailpitPublicUrl)}</td></tr></table></section>
      <section class="card"><h2>Embed the panel</h2><pre>&lt;script src="${escapeHtml(o.publicUrl)}/panel.js"&gt;&lt;/script&gt;
&lt;plaza-demo-panel hub="${escapeHtml(o.publicUrl)}" basket="B-..."&gt;&lt;/plaza-demo-panel&gt;</pre></section></main>
      <aside><script src="${escapeHtml(o.publicUrl)}/panel.js"></script><plaza-demo-panel hub="${escapeHtml(o.publicUrl)}"></plaza-demo-panel></aside></body></html>`;
  }

  return { app, pollMail };
}
