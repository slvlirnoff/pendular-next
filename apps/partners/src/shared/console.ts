import type { MockInfo } from './mock.js';

/** PathWorks Tech tokens (apps/web/src/styles/tokens.css) plus the on-demand teal, as on the Plaza design canvas. */
/** The partner mocks' favicon (docs/brand/favicons/partners.svg), shared by every mock page. */
export const FAVICON_LINK = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='11' fill='%23636b78'/%3E%3Cg transform='translate(24 24) scale(.8) translate(-24 -24)' fill='none' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cg transform='scale(2)' stroke-width='1.7'%3E%3Ccircle cx='5' cy='6' r='2.2' stroke='%23ffffff'/%3E%3Ccircle cx='5' cy='18' r='2.2' stroke='%23ffffff'/%3E%3Ccircle cx='19' cy='12' r='2.2' fill='%23ffffff' stroke='%23ffffff'/%3E%3Cpath d='M7.2 6h2.3c2.5 0 3 6 5.5 6h1.8M7.2 18h2.3c2.5 0 3-6 5.5-6' stroke='%23ffffff'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E">`;

export const BASE_CSS = `
:root{--bg:#fafafa;--bg-alt:#f3f5f8;--surface:#fff;--border:#e4e7ec;--border-strong:#cbd5e1;--border-control:#878f9d;
--text:#14171a;--text-muted:#4b5563;--text-subtle:#636b78;--accent:#1d4ed8;--accent-dark:#1740b0;--accent-tint:#eaf0fd;
--signal:#a84c2b;--signal-tint:#f6ece7;--success:#43705d;--success-tint:#eaf2ee;--od:#0f766e;--od-tint:#e6f4f2;
--font-sans:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;--font-mono:Consolas,"SF Mono",Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:400 14px/20px var(--font-sans)}
a{color:var(--accent);text-decoration:none}a:hover{color:var(--accent-dark);text-decoration:underline}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.mockbar{background:var(--signal-tint);color:var(--signal);font:600 12px/16px var(--font-sans);padding:8px 16px;border-bottom:1px solid var(--border)}
.mono{font-family:var(--font-mono)}
.tab{font-variant-numeric:tabular-nums}
.lbl{font:600 11px/16px var(--font-sans);letter-spacing:.8px;text-transform:uppercase;color:var(--text-subtle)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;padding:0 14px;border-radius:6px;background:#fff;color:var(--accent);border:1px solid var(--border-control);font:600 13px var(--font-sans);cursor:pointer}
.btn:hover{background:var(--accent-tint)}
.btn.primary{background:var(--accent);color:#fff;border-color:var(--accent)}
.btn.primary:hover{background:var(--accent-dark)}
.btn:disabled{opacity:.5;cursor:default}
.card{background:#fff;border:1px solid var(--border);border-radius:10px;padding:16px;min-width:0}
.card h2{margin:0 0 12px;font:700 15px var(--font-sans)}
table{border-collapse:collapse;width:100%}
th{font:600 11px/16px var(--font-sans);letter-spacing:.6px;text-transform:uppercase;color:var(--text-subtle);text-align:left;padding:6px 8px;border-bottom:1px solid var(--border)}
td{padding:6px 8px;border-bottom:1px solid var(--border);font-size:13px;vertical-align:top}
.st{font:700 11px var(--font-mono);padding:1px 6px;border-radius:4px;background:var(--success-tint);color:var(--success);white-space:nowrap}
.st.warn{background:var(--signal-tint);color:var(--signal)}
.st.info{background:var(--accent-tint);color:var(--accent)}
.st.mute{background:var(--bg-alt);color:var(--text-subtle)}
pre{margin:0;white-space:pre-wrap;word-break:break-word;font:12px/17px var(--font-mono);background:var(--bg-alt);padding:8px;border-radius:6px;max-height:340px;overflow:auto}
.muted{color:var(--text-muted)}.subtle{color:var(--text-subtle)}
`;

/** The live console of one mock: request log, fault switches, reset, and the partner's own view. */
export function consolePage(info: MockInfo, partnerJs: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${info.title} console (mock)</title>${FAVICON_LINK}
<style>${BASE_CSS}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:16px 24px;background:#fff;border-bottom:1px solid var(--border)}
header h1{margin:0;font:700 20px var(--font-sans)}
main{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:16px;padding:16px 24px;align-items:start}
@media (max-width:980px){main{grid-template-columns:1fr}}
.faults{display:flex;flex-wrap:wrap;gap:8px}
.sw{display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 10px;border:1px solid var(--border-strong);border-radius:6px;background:#fff;font:500 12px var(--font-sans)}
.sw input[type=number]{width:64px;font:inherit;padding:2px 4px}
.ev{border-bottom:1px solid var(--border)}
.ev summary{display:grid;grid-template-columns:64px 74px minmax(0,1fr) auto;gap:8px;padding:8px 4px;cursor:pointer;list-style:none;align-items:start}
.ev summary::-webkit-details-marker{display:none}
.ev .t{font:12px/18px var(--font-mono);color:var(--text-subtle)}
.ev .call{font:600 12px/18px var(--font-mono);overflow-wrap:anywhere}
.ev .say{font-size:13px;color:var(--text-muted)}
.ev .body{padding:0 4px 10px;display:grid;gap:6px}
.dir{font:600 11px var(--font-sans);color:var(--text-subtle);text-transform:uppercase;letter-spacing:.5px}
#log{max-height:calc(100vh - 220px);overflow:auto}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
</style></head><body>
<div class="mockbar">Mock · stands in for ${info.imitates} · demo data only</div>
<header><div><div class="lbl">Partner console</div><h1>${info.title}</h1></div>
<div class="row"><label class="sw">Basket <input id="basket" placeholder="all" size="10"></label>
<button class="btn" id="reset" type="button">Reset this mock</button></div></header>
<main>
<div style="display:grid;gap:16px;min-width:0">
<section class="card"><h2>Fault switches</h2><div class="faults" id="faults"></div></section>
<section class="card" id="state"><h2>State</h2><div class="subtle">Loading…</div></section>
</div>
<section class="card"><h2>Live request log</h2><div id="log"></div></section>
</main>
<script>
const BASE = ${JSON.stringify(info.publicUrl)};
const PARTNER = ${JSON.stringify(info.partner)};
${CONSOLE_CLIENT_JS}
${partnerJs}
boot();
</script></body></html>`;
}

/** Client code shared by the four consoles (plain JS, no build). */
export const CONSOLE_CLIENT_JS = `
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const tz = { timeZone: 'Europe/Zurich', hourCycle: 'h23' };
const hms = (iso) => new Date(iso).toLocaleTimeString('en-GB', { ...tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hm = (iso) => iso ? new Date(iso).toLocaleTimeString('en-GB', { ...tz, hour: '2-digit', minute: '2-digit' }) : '';
const day = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { ...tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const chf = (n) => 'CHF ' + Number(n).toFixed(2);
const st = (s) => { const v = String(s ?? ''); const cls = /FAIL|DECLIN|EXPIR|CANCEL|REFUND|ERROR|RELEASED|requires/i.test(v) ? 'warn' : /PREBOOK|open|ON_HOLD|PROPOSED|BOOKED|WINDOW/i.test(v) ? 'info' : ''; return '<span class="st ' + cls + '">' + esc(v) + '</span>'; };
const pretty = (v) => v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2);
let basket = new URLSearchParams(location.search).get('basket') || '';
let es = null;
async function api(path, opts = {}) {
  const r = await fetch(BASE + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  return r.json().catch(() => ({}));
}
function renderEvent(e) {
  const d = document.createElement('details');
  d.className = 'ev'; d.dataset.id = e.id;
  const call = e.method ? esc(e.method + ' ' + e.path) : '<span class="dir">' + esc(e.direction) + '</span>';
  const status = e.status ? ' <span class="st ' + (e.status >= 400 ? 'warn' : '') + '">' + e.status + '</span>' : '';
  d.innerHTML = '<summary><span class="t">' + hms(e.ts) + '</span><span class="dir">' + esc(e.direction) + '</span>' +
    '<span><div class="call">' + call + status + '</div><div class="say">' + esc(e.summary) + '</div></span>' +
    '<span class="t">' + (e.ms != null ? e.ms + ' ms' : '') + '</span></summary>' +
    '<div class="body">' + (e.basketId ? '<div class="subtle">Basket ' + esc(e.basketId) + '</div>' : '') +
    (e.request ? '<div class="dir">Request</div><pre>' + esc((e.request.headers ? Object.entries(e.request.headers).map(([k, v]) => k + ': ' + v).join('\\n') + '\\n\\n' : '') + pretty(e.request.body)) + '</pre>' : '') +
    (e.response ? '<div class="dir">Response</div><pre>' + esc(pretty(e.response.body)) + '</pre>' : '') + '</div>';
  return d;
}
function connect() {
  if (es) es.close();
  $('#log').innerHTML = '';
  es = new EventSource(BASE + '/console/events' + (basket ? '?basket=' + encodeURIComponent(basket) : ''));
  es.addEventListener('event', (m) => {
    const e = JSON.parse(m.data);
    const old = $('#log').querySelector('[data-id="' + e.id + '"]');
    const el = renderEvent(e);
    if (old) { el.open = old.open; old.replaceWith(el); } else $('#log').prepend(el);
    scheduleState();
  });
}
let stateTimer = null;
function scheduleState() { clearTimeout(stateTimer); stateTimer = setTimeout(loadState, 250); }
async function loadState() {
  let j;
  try { j = await api('/console/state' + (basket ? '?basket=' + encodeURIComponent(basket) : '')); }
  catch (e) { j = { error: e.message || 'Not available' }; }
  if (j.error) { $('#state').innerHTML = '<p class="subtle">' + esc(j.error) + '</p>'; return; }
  renderFaults(j.faults || []);
  const box = $('#state');
  box.innerHTML = '';
  if (window.renderState) window.renderState(j.state, box); else box.innerHTML = '<pre>' + esc(pretty(j.state)) + '</pre>';
}
function renderFaults(list) {
  const el = $('#faults');
  if (el.contains(document.activeElement) && document.activeElement.type === 'number') return;
  el.innerHTML = list.length ? '' : '<span class="subtle">None for this partner.</span>';
  for (const f of list) {
    const l = document.createElement('label'); l.className = 'sw';
    if (f.kind === 'bool') {
      l.innerHTML = '<input type="checkbox"' + (f.value ? ' checked' : '') + '> ' + esc(f.label);
      l.querySelector('input').onchange = (ev) => setFault(f.name, ev.target.checked);
    } else {
      l.innerHTML = esc(f.label) + ' <input type="number" min="0" value="' + f.value + '"> ' + esc(f.unit || '');
      l.querySelector('input').onchange = (ev) => setFault(f.name, Number(ev.target.value));
    }
    el.append(l);
  }
}
const bq = () => (basket ? '?basket=' + encodeURIComponent(basket) : '');
async function setFault(name, value) { await api('/console/faults' + bq(), { method: 'POST', body: JSON.stringify({ [name]: value }) }); loadState(); }
async function post(path, body) { const j = await api(path, { method: 'POST', body: JSON.stringify(body || {}) }); loadState(); return j; }
function boot() {
  $('#basket').value = basket;
  $('#basket').onchange = (e) => { basket = e.target.value.trim(); const u = new URL(location.href); basket ? u.searchParams.set('basket', basket) : u.searchParams.delete('basket'); history.replaceState(null, '', u); connect(); loadState(); };
  $('#reset').onclick = async () => { await api('/console/reset' + bq(), { method: 'POST' }); connect(); loadState(); };
  connect(); loadState();
}
`;

/**
 * Customer-facing page of a mock (sign-in, payment): a one-line banner that says it stands in for the real page, and a
 * neutral look. It is on the customer's way, so no demo tools here: the Behind the scenes panel lives on the shop's /demo.
 * `bar` is the banner in the page's language (default: English "Mock · stands in for …").
 */
/** A mock's own page; `bare` leaves out the centred column (the page draws its own), `after` goes after the page (the demo helper, scripts). */
export function mockPage(o: { title: string; imitates: string; body: string; lang?: string; bar?: string; extraCss?: string; bare?: boolean; after?: string }): string {
  return `<!doctype html><html lang="${attr(o.lang ?? 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${o.title} (mock)</title>${FAVICON_LINK}<style>${BASE_CSS}
.shell{display:flex;min-height:100vh}
.page{flex:1;min-width:0;display:flex;flex-direction:column}
.content{max-width:520px;width:100%;margin:32px auto;padding:0 16px;display:flex;flex-direction:column;gap:16px}
h1{margin:0;font:700 24px/30px var(--font-sans)}
.pick{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;align-items:center;width:100%;min-height:56px;padding:10px 14px;border:1px solid var(--border-strong);border-radius:6px;background:#fff;text-align:left;cursor:pointer;font:400 13px/18px var(--font-sans);color:var(--text-muted)}
.pick b{font:600 14px var(--font-sans);color:var(--text)}
.pick:has(input:checked){border:2px solid var(--accent);background:var(--accent-tint);padding:9px 13px}
.pick input{position:absolute;opacity:0;pointer-events:none}
.cta{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:6px;background:var(--accent);color:#fff;font:600 14px var(--font-sans);border:0;cursor:pointer;width:100%}
.cta:hover{background:var(--accent-dark)}
.cta.ghost{background:#fff;color:var(--accent);border:1px solid var(--border-control)}
.field{display:grid;gap:4px}.field input{min-height:40px;padding:0 10px;border:1px solid var(--border-control);border-radius:6px;font:inherit}
.err{background:var(--signal-tint);color:var(--signal);padding:10px 12px;border-radius:6px;font-weight:600}
${o.extraCss ?? ''}</style></head><body><div class="shell"><div class="page">
<div class="mockbar">${o.bar ?? `Mock · stands in for ${o.imitates}`}</div>
${o.bare ? o.body : `<div class="content">${o.body}</div>`}</div></div>${o.after ?? ''}</body></html>`;
}

const attr = (s: string) => s.replace(/[&"<>]/g, (ch) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[ch]!);
