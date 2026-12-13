/**
 * S2 (organic usage simulation): the actors' only way into the tool. One Chromium, one browser
 * context per actor (its own sign-in, its own device size), driven by short commands. Actors see
 * the page as an accessibility tree with refs, click and type by ref, and get a screenshot before
 * each submit. Every command is logged (actor, demo-free wall time, sizes) for the report and costs.
 *
 *   node docs/usability/sim/browser-server.mjs            # listens on :8799
 *   SIM_DESK=http://localhost:5177/ SIM_ME=http://localhost:5178/ SIM_API=http://127.0.0.1:8789
 *
 * POST /open  {actor, user, app: "desk"|"me", device: "phone"|"desktop"}
 * POST /do    {actor, cmd: "look"|"menu"|"click"|"type"|"select"|"press"|"scroll"|"back"|"shot"|"mail"|"reload", ref?, text?, value?, key?}
 * GET  /health
 */
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { trim } from './trim.mjs';
import { pdfText } from './pdftext.mjs';
import { createRequire } from 'node:module';
// Playwright as installed on the machine (global install or the repo's), loaded the CommonJS way.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.SIM_PORT ?? 8799);
const DESK = process.env.SIM_DESK ?? 'http://localhost:5177/';
const ME = process.env.SIM_ME ?? 'http://localhost:5178/';
const API = process.env.SIM_API ?? 'http://127.0.0.1:8789';
const OUT = process.env.SIM_OUT ?? join(process.cwd(), 'sim-out');
mkdirSync(join(OUT, 'shots'), { recursive: true });

const browser = await chromium.launch();
/** actor -> { ctx, page, user, app, shots } */
const actors = new Map();
const MAX_SNAPSHOT = 24_000;

async function look(page, opts = {}) {
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  let tree = trim(await page.ariaSnapshot({ mode: 'ai' }), opts);
  // Long lists: keep the head, say what was cut (an actor scrolls or filters like a person).
  if (tree.length > MAX_SNAPSHOT) tree = `${tree.slice(0, MAX_SNAPSHOT)}\n… (page continues, ${tree.length - MAX_SNAPSHOT} more characters: scroll or filter)`;
  return `${await page.title()} · ${new URL(page.url()).hash || '/'}\n${tree}${await shownPdfs(page)}`;
}

/** A file's bytes as the page sees it (blob: and the API's own URLs need the page's session). */
async function bytesIn(page, src) {
  const b64 = await page
    .evaluate(async (u) => {
      const r = await fetch(u);
      if (!r.ok) return null;
      const blob = await r.blob();
      return await new Promise((ok) => {
        const fr = new FileReader();
        fr.onload = () => ok(String(fr.result).split(',')[1] ?? '');
        fr.readAsDataURL(blob);
      });
    }, src)
    .catch(() => null);
  return b64 ? Buffer.from(b64, 'base64') : null;
}

const pdfBlock = (label, bytes) => {
  const text = bytes ? pdfText(bytes) : '';
  return `\n[${label}]\n${text ? text.slice(0, 4000) : '(a PDF whose text cannot be shown here)'}`;
};

/** Headless Chromium draws no PDF: what a person would read in an embedded PDF preview, as text. */
async function shownPdfs(page) {
  const srcs = await page.$$eval('iframe[src], embed[src], object[data]', (els) => els.map((e) => ({ src: e.getAttribute('src') ?? e.getAttribute('data'), title: e.getAttribute('title') ?? '' }))).catch(() => []);
  let out = '';
  for (const { src, title } of srcs.slice(0, 3)) {
    const bytes = await bytesIn(page, src);
    if (bytes && bytes.subarray(0, 5).toString('latin1') === '%PDF-') out += pdfBlock(`PDF shown in the page${title ? `: ${title}` : ''}`, bytes);
  }
  return out;
}

const log = (row) => appendFileSync(join(OUT, 'actions.jsonl'), `${JSON.stringify({ t: new Date().toISOString(), ...row })}\n`);

async function open({ actor, user, app, device }) {
  const old = actors.get(actor);
  if (old) await old.ctx.close();
  const opts = device === 'phone' ? { ...devices['iPhone 13'] } : { viewport: { width: 1440, height: 900 } };
  const ctx = await browser.newContext({ ...opts, locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  const page = await ctx.newPage();
  // Headless Chromium has no PDF viewer: a PDF link is read in act() instead of followed. Anything
  // else that still turns into a download or a new tab is dropped (the person stays on the tool).
  page.on('download', (d) => void d.cancel().catch(() => {}));
  ctx.on('page', (tab) => void (tab === page ? null : tab.close().catch(() => {})));
  // Only the tool's own addresses load: the actor cannot reach the API or anything else by URL.
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    const ok = u.startsWith(app === 'desk' ? DESK : ME) || u.startsWith(API) || u.includes('/api/') || u.startsWith('data:') || u.startsWith('blob:') || /tile|basemap|geo\.admin|openstreetmap|fonts\./.test(u);
    return ok ? route.continue() : route.abort();
  });
  await page.goto(`${app === 'desk' ? DESK : ME}?as=${encodeURIComponent(user)}&sim=1`);
  actors.set(actor, { ctx, page, user, app, shots: 0 });
  const out = await look(page);
  log({ actor, cmd: 'open', chars: out.length });
  return out;
}

// Cast members' own accounts: the "everyone else" player may never act as them.
const FORBID = new Set((process.env.SIM_FORBID ?? '').split(',').filter(Boolean));

async function act({ actor, cmd, ref, text, value, key }) {
  if (cmd === 'as') {
    // "Everyone else" becomes another employee: their phone app, a fresh browser.
    const user = String(text ?? '').trim().toUpperCase();
    if (!/^E-\d{4}$/.test(user)) throw new Error('as needs an employee id like E-0044');
    if (FORBID.has(user)) throw new Error(`${user} is a main character: you cannot act for them`);
    const out = await open({ actor, user, app: 'me', device: 'phone' });
    log({ actor, cmd, user });
    return `You are now ${user} on their phone.\n${out}`;
  }
  const a = actors.get(actor);
  if (!a) throw new Error(`open ${actor} first`);
  const { page } = a;
  const el = () => page.locator(`aria-ref=${ref}`);
  const started = Date.now();
  let note = '';
  switch (cmd) {
    case 'look':
      break;
    case 'menu':
      await page.waitForTimeout(50);
      break;
    case 'reload':
      // Turn start: the page shows what the data says now (the clock moved while the person was away).
      await page.reload();
      break;
    case 'click': {
      // A link to a PDF (open or download): the person reads the document and is back on the page.
      const link = await el().evaluate((n) => { const x = n.closest('a'); return x ? { href: x.href, download: x.getAttribute('download'), name: x.textContent?.trim() } : null; }, undefined, { timeout: 5000 }).catch(() => null);
      const bytes = link && /^blob:|\/api\/files\/|\.pdf(\?|$)/i.test(link.href) ? await bytesIn(page, link.href) : null;
      if (bytes && bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
        note = pdfBlock(link.download ? `Downloaded ${link.download} and opened it` : "Opened the PDF in a new tab (you are back on the page after reading it)", bytes).trimStart();
        break;
      }
      // A native drop-down opens outside the page in headless Chromium, so clicking it shows nothing (run 3:
      // Daniel clicked the car type list and gave up). Show its options, as the opened list would.
      const opts = await el().evaluate((n) => (n.tagName === 'SELECT' ? [...n.options].map((o) => o.label || o.text) : null), undefined, { timeout: 5000 }).catch(() => null);
      if (opts) {
        note = `The list opens: ${opts.map((o) => `"${o}"`).join(', ')}. Pick one with select <ref> <option>.`;
        break;
      }
      await el().click({ timeout: 5000 });
      break;
    }
    case 'type':
      await el().fill(String(text ?? ''), { timeout: 5000 });
      break;
    case 'select':
      await el().selectOption({ label: String(value) }, { timeout: 5000 }).catch(() => el().selectOption(String(value), { timeout: 5000 }));
      break;
    case 'press':
      await page.keyboard.press(String(key ?? 'Enter'));
      break;
    case 'scroll':
      await page.mouse.wheel(0, value === 'up' ? -700 : 700);
      break;
    case 'back':
      await page.goBack();
      break;
    case 'shot': {
      const file = `${actor}-${String(++a.shots).padStart(3, '0')}.png`;
      await page.screenshot({ path: join(OUT, 'shots', file) });
      note = `saved ${file}`;
      break;
    }
    case 'mail': {
      // The person's mailbox: what the tool e-mailed them (the outbox), newest first. Desk users get none.
      const r = await fetch(`${API}/api/desk/outbox?employeeId=${encodeURIComponent(a.user)}`, { headers: { 'X-Demo-User': 'desk-mobility' } });
      const list = r.ok ? await r.json() : [];
      const now = (await (await fetch(`${API}/api/demo/clock`)).json()).now;
      const items = (Array.isArray(list) ? list : []).filter((m) => !m.scheduled && m.at <= now).slice(0, 8);
      const out = items.length ? items.map((m) => `— ${new Date(m.at).toLocaleString('fr-CH', { timeZone: 'Europe/Zurich', dateStyle: 'short', timeStyle: 'short' })} · ${m.subject}\n${String(m.body).slice(0, 1500)}`).join('\n\n') : 'No e-mail.';
      log({ actor, cmd, chars: out.length, ms: Date.now() - started });
      return out;
    }
    default:
      throw new Error(`unknown command ${cmd}`);
  }
  await page.waitForTimeout(250);
  const out = (note ? `${note}\n` : '') + (cmd === 'shot' ? '' : await look(page, { menu: cmd === 'menu' }));
  log({ actor, cmd, ref, chars: out.length, ms: Date.now() - started });
  return out;
}

createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  try {
    const b = body ? JSON.parse(body) : {};
    if (req.method === 'GET') return void res.writeHead(200).end('ok');
    const out = req.url === '/open' ? await open(b) : req.url === '/do' ? await act(b) : (() => { throw new Error('POST /open or /do'); })();
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(out);
  } catch (e) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end(`Could not do that: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`sim browser on :${PORT}, out ${OUT}`));
