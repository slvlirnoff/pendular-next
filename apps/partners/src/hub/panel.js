/*
 * <plaza-demo-panel hub="http://localhost:8800" basket="B-7F3K" [mode="rail"] [plaza-events="…/api/demo/events"]>
 * The "Behind the scenes" panel of the Plaza demo: every call to SwissPass, Stripe, SBB SMAPI and mybuxi
 * for one basket, as it happens, in plain words; partner tabs; fault switches; reset. Plain JS, Shadow DOM.
 * Served by the partners hub at /panel.js. Plaza places it beside the shop; the mock sign-in and payment
 * pages show it folded into a rail.
 */
(() => {
  if (customElements.get('plaza-demo-panel')) return;
  const WHO = {
    plaza: { name: 'Plaza', color: '#1d4ed8' },
    swisspass: { name: 'SwissPass', color: '#a84c2b' },
    stripe: { name: 'Stripe', color: '#6d28d9' },
    smapi: { name: 'SBB SMAPI', color: '#43705d' },
    ondemand: { name: 'mybuxi', color: '#0f766e' },
    mail: { name: 'Email', color: '#636b78' },
  };
  const TABS = ['all', 'swisspass', 'stripe', 'smapi', 'ondemand', 'mail'];
  const FAULTS = [
    { partner: 'stripe', name: 'decline_all', label: 'Card declined', on: true },
    { partner: 'stripe', name: 'webhook_delay_s', label: 'Late webhook (20 s)', on: 20 },
    { partner: 'ondemand', name: 'shuttle_full', label: 'Shuttle full', on: true },
    { partner: 'smapi', name: 'confirm_timeout', label: 'SMAPI timeout on confirm', on: true },
    { partner: 'swisspass', name: 'sign_in_cancelled', label: 'Sign-in cancelled', on: true },
  ];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const tz = { timeZone: 'Europe/Zurich', hourCycle: 'h23' };
  const hms = (iso) => new Date(iso).toLocaleTimeString('en-GB', { ...tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { ...tz, hour: '2-digit', minute: '2-digit' }) : '');
  const chf = (n) => 'CHF ' + Number(n || 0).toFixed(2);
  const pretty = (v) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2));

  const CSS = `
:host{all:initial;display:block;font:400 13px/18px Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#14171a;--b:#e4e7ec;--bs:#cbd5e1;--mut:#4b5563;--sub:#636b78;--acc:#1d4ed8}
:host([mode="docked"]),:host(:not([mode])){height:100%}
*{box-sizing:border-box}
button{font:inherit;cursor:pointer}
:focus-visible{outline:3px solid var(--acc);outline-offset:1px}
.panel{display:flex;flex-direction:column;height:100%;min-height:0;background:#fff;border-left:1px solid var(--b)}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;border-bottom:1px solid var(--b)}
.head h2{margin:0;font:700 15px/20px inherit;font-family:inherit}
.live{display:inline-flex;align-items:center;gap:6px;color:var(--sub);font-size:12px}
.live i{width:8px;height:8px;border-radius:99px;background:#43705d;display:inline-block}
.live.off i{background:#a84c2b}
.tabs{display:flex;gap:2px;padding:0 8px;border-bottom:1px solid var(--b);overflow-x:auto;flex-shrink:0}
.tabs button{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 8px;border:0;background:none;font-weight:600;font-size:12px;color:var(--mut);border-bottom:3px solid transparent;white-space:nowrap}
.tabs button[aria-selected="true"]{color:#14171a;border-bottom-color:#14171a}
.n{min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:#f3f5f8;color:var(--sub);font:700 11px/18px inherit;font-family:inherit;text-align:center}
.body{flex:1;min-height:0;overflow:auto}
.chips{display:flex;flex-wrap:wrap;gap:6px;padding:10px 16px;border-bottom:1px solid var(--b)}
.chip{display:inline-flex;align-items:center;gap:6px;min-height:30px;padding:0 10px;border-radius:99px;border:1px solid var(--bs);background:#fff;font-weight:600;font-size:12px}
.chip[aria-pressed="false"]{color:var(--sub);background:#f3f5f8}
.dot{width:10px;height:10px;border-radius:99px;display:inline-block;flex-shrink:0}
.ev{border-bottom:1px solid var(--b)}
.ev>button{display:grid;grid-template-columns:58px 86px minmax(0,1fr);gap:8px;width:100%;padding:9px 16px;border:0;background:none;text-align:left;align-items:start}
.ev>button:hover{background:#fafafa}
.t{font:500 12px/18px Consolas,"SF Mono",Menlo,monospace;color:var(--sub)}
.who{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:12px;line-height:18px;white-space:nowrap}
.call{font:600 12px/18px Consolas,"SF Mono",Menlo,monospace;overflow-wrap:anywhere}
.say{color:var(--mut)}
.st{font:700 11px Consolas,"SF Mono",Menlo,monospace;padding:1px 6px;border-radius:4px;background:#eaf2ee;color:#43705d;margin-left:4px;white-space:nowrap}
.st.w{background:#f6ece7;color:#a84c2b}.st.i{background:#eaf0fd;color:#1d4ed8}.st.m{background:#f3f5f8;color:var(--sub)}
.detail{padding:0 16px 12px 16px;display:grid;gap:6px}
pre{margin:0;white-space:pre-wrap;word-break:break-word;font:11.5px/16px Consolas,"SF Mono",Menlo,monospace;background:#f3f5f8;padding:8px;border-radius:6px;max-height:260px;overflow:auto}
.lbl{font:600 11px/16px inherit;font-family:inherit;letter-spacing:.8px;text-transform:uppercase;color:var(--sub)}
.sec{padding:14px 16px;display:grid;gap:10px;border-bottom:1px solid var(--b)}
.row{display:flex;justify-content:space-between;gap:8px}
.muted{color:var(--mut)}.sub{color:var(--sub)}
.empty{padding:24px 16px;color:var(--sub)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:0 12px;border-radius:6px;background:#fff;color:var(--acc);border:1px solid #878f9d;font-weight:600;font-size:13px}
.btn.p{background:var(--acc);border-color:var(--acc);color:#fff}
.btn.sm{min-height:30px;padding:0 10px;font-size:12px}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
.foot{border-top:1px solid var(--b);padding:10px 16px;display:grid;gap:8px;flex-shrink:0}
.sws{display:flex;flex-wrap:wrap;gap:6px}
.sw{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 8px;border:1px solid var(--bs);border-radius:6px;background:#fff;font-size:12px;font-weight:500}
.sw input{margin:0;accent-color:#a84c2b}
.states{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.states .st{margin:0}
.steps{display:grid;gap:6px}
.step{display:grid;grid-template-columns:14px minmax(0,1fr) auto;gap:8px;align-items:start}
.ring{width:12px;height:12px;border-radius:99px;border:2px solid #0f766e;margin-top:3px}
.ring.done{background:#0f766e}
.mail{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;width:100%;padding:10px 16px;border:0;border-bottom:1px solid var(--b);background:none;text-align:left}
.mail b{font-weight:600}
iframe{width:100%;height:420px;border:1px solid var(--b);border-radius:6px;background:#fff}
svg.map{width:100%;height:auto;background:#f7f7f5;border:1px solid var(--b);border-radius:8px}
/* rail */
.rail{position:sticky;top:0;width:44px;height:100vh;background:#fafafa;border-left:1px solid var(--b);display:flex;flex-direction:column;align-items:center;padding-top:12px;gap:8px}
.rail .open{writing-mode:vertical-rl;transform:rotate(180deg);min-width:34px;padding:12px 0;border:1px solid var(--bs);border-radius:6px;background:#fff;font-weight:600;font-size:12px;display:flex;align-items:center;gap:8px}
.badge{min-width:20px;height:20px;border-radius:99px;background:var(--acc);color:#fff;font:700 11px/20px inherit;font-family:inherit;text-align:center;transform:rotate(180deg)}
.drawer{position:fixed;top:0;right:0;bottom:0;width:min(440px,100vw);z-index:2147483000;box-shadow:-8px 0 24px rgba(20,23,26,.12)}
`;

  class PlazaDemoPanel extends HTMLElement {
    static get observedAttributes() { return ['basket', 'hub', 'mode']; }
    constructor() {
      super();
      this.root = this.attachShadow({ mode: 'open' });
      this.events = new Map();
      this.tab = 'all';
      this.offParts = new Set();
      this.open = new Set();
      this.state = null;
      this.drawer = false;
      this.mailOpen = null;
    }
    get hub() { return (this.getAttribute('hub') || '').replace(/\/$/, ''); }
    get basket() { return this.getAttribute('basket') || ''; }
    get rail() { return this.getAttribute('mode') === 'rail'; }
    connectedCallback() { this.connect(); this.render(); }
    disconnectedCallback() { this.es?.close(); this.pes?.close(); clearTimeout(this.timer); }
    attributeChangedCallback(name, a, b) {
      if (a === b || !this.isConnected) return;
      if (name !== 'mode') { this.events.clear(); this.connect(); }
      this.render();
    }
    connect() {
      this.es?.close(); this.pes?.close();
      if (!this.hub) return;
      const q = this.basket ? '?basket=' + encodeURIComponent(this.basket) : '';
      this.es = new EventSource(this.hub + '/events' + q);
      this.es.addEventListener('event', (m) => this.add(JSON.parse(m.data)));
      this.es.onopen = () => { this.live = true; this.renderHead(); };
      this.es.onerror = () => { this.live = false; this.renderHead(); };
      const pe = this.getAttribute('plaza-events');
      if (pe) {
        this.pes = new EventSource(pe + (pe.includes('?') ? '&' : '?') + (this.basket ? 'basket=' + encodeURIComponent(this.basket) : ''));
        this.pes.addEventListener('event', (m) => this.add({ partner: 'plaza', ...JSON.parse(m.data) }));
        this.pes.onmessage = (m) => { try { this.add({ partner: 'plaza', ...JSON.parse(m.data) }); } catch { /* ping */ } };
      }
      this.loadState();
    }
    add(e) {
      if (!e || !e.id) return;
      this.events.set(e.id, e);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.loadState(); }, 300);
      this.renderSoon();
    }
    async api(path, opts = {}) {
      const r = await fetch(this.hub + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.statusText);
      return j;
    }
    async loadState() {
      if (!this.hub) return;
      try { this.state = await this.api('/state' + (this.basket ? '?basket=' + encodeURIComponent(this.basket) : '')); } catch { /* hub down */ }
      this.renderSoon();
    }
    renderSoon() { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => this.render()); }
    list() { return [...this.events.values()].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0)); }
    count(p) { return this.list().filter((e) => e.partner === p && e.direction !== 'note').length; }

    render() {
      const keepScroll = this.root.querySelector('.body')?.scrollTop;
      if (this.rail && !this.drawer) {
        const n = this.list().filter((e) => e.direction !== 'note').length;
        this.root.innerHTML = `<style>${CSS}</style><div class="rail"><button class="open" type="button" aria-label="Open Behind the scenes">${n ? `<span class="badge">${n}</span>` : ''}Behind the scenes</button></div>`;
        this.root.querySelector('.open').onclick = () => { this.drawer = true; this.render(); };
        return;
      }
      this.root.innerHTML = `<style>${CSS}</style><div class="panel ${this.rail ? 'drawer' : ''}" role="complementary" aria-label="Behind the scenes">
        <div class="head"><div><h2>Behind the scenes</h2><div class="live ${this.live === false ? 'off' : ''}"><i></i><span>${this.live === false ? 'Hub not reachable' : 'Live'}${this.basket ? ' · basket ' + esc(this.basket) : ' · all baskets'}</span></div></div>
          ${this.rail ? '<button class="btn sm" type="button" data-close>Close</button>' : ''}</div>
        <div class="tabs" role="tablist">${TABS.map((t) => `<button role="tab" type="button" data-tab="${t}" aria-selected="${this.tab === t}">${t === 'all' ? 'All' : esc(WHO[t].name)}<span class="n">${t === 'all' ? this.list().filter((e) => e.direction !== 'note').length : this.count(t)}</span></button>`).join('')}</div>
        <div class="body">${this.bodyHtml()}</div>
        <div class="foot"><div class="lbl">Make it fail</div><div class="sws">${this.faultsHtml()}</div>
          <div class="row"><button class="btn sm" type="button" data-reset>${this.basket ? 'Switches back off' : 'Reset the demo'}</button>${this.resetErr ? `<span class="sub">${esc(this.resetErr)}</span>` : ''}<span class="sub">${this.consolesHtml()}</span></div></div></div>`;
      const body = this.root.querySelector('.body');
      if (keepScroll) body.scrollTop = keepScroll;
      this.wire();
    }
    renderHead() { const l = this.root.querySelector('.live'); if (l) { l.classList.toggle('off', this.live === false); l.querySelector('span').textContent = (this.live === false ? 'Hub not reachable' : 'Live') + (this.basket ? ' · basket ' + this.basket : ' · all baskets'); } }

    bodyHtml() {
      if (!this.hub) return '<div class="empty">Set the hub attribute to the partners hub address.</div>';
      if (this.tab === 'all') return this.timelineHtml();
      const s = this.state || {};
      try {
        if (this.tab === 'swisspass') return this.swisspassHtml(s.swisspass);
        if (this.tab === 'stripe') return this.stripeHtml(s.stripe);
        if (this.tab === 'smapi') return this.smapiHtml(s.smapi);
        if (this.tab === 'ondemand') return this.ondemandHtml(s.ondemand);
        if (this.tab === 'mail') return this.mailHtml(s.mail);
      } catch (e) { return '<div class="empty">Could not show this tab: ' + esc(e.message) + '</div>'; }
      return '';
    }
    timelineHtml() {
      const parts = Object.keys(WHO).filter((p) => this.count(p) || p === 'plaza');
      const chips = `<div class="chips">${parts.map((p) => `<button class="chip" type="button" data-chip="${p}" aria-pressed="${!this.offParts.has(p)}"><span class="dot" style="background:${WHO[p].color}"></span>${esc(WHO[p].name)} ${this.count(p)}</button>`).join('')}</div>`;
      const rows = this.list().filter((e) => !this.offParts.has(e.partner)).map((e) => {
        const w = WHO[e.partner] || { name: e.partner, color: '#999' };
        const call = e.method ? (e.direction === 'webhook' ? 'webhook ' + esc(e.path) : esc(e.method + ' ' + (e.path || ''))) : '';
        const stc = e.status ? `<span class="st ${e.status >= 400 ? 'w' : ''}">${e.status}</span>` : '';
        const open = this.open.has(e.id);
        return `<div class="ev"><button type="button" data-ev="${esc(e.id)}" aria-expanded="${open}"><span class="t">${hms(e.ts)}</span><span class="who"><span class="dot" style="background:${w.color}"></span>${esc(w.name)}</span>
          <span>${call ? `<div class="call">${call}${stc}</div>` : ''}<div class="say">${esc(e.summary)}</div></span></button>
          ${open ? `<div class="detail">${e.request ? `<div class="lbl">Request</div><pre>${esc((e.request.headers ? Object.entries(e.request.headers).map(([k, v]) => k + ': ' + v).join('\n') + '\n\n' : '') + pretty(e.request.body))}</pre>` : ''}${e.response ? `<div class="lbl">Response${e.ms != null ? ' · ' + e.ms + ' ms' : ''}</div><pre>${esc(pretty(e.response.body))}</pre>` : ''}${!e.request && !e.response ? '<div class="sub">No body.</div>' : ''}</div>` : ''}</div>`;
      }).join('');
      return chips + (rows || `<div class="empty">Nothing yet${this.basket ? ' for this basket' : ''}. Each call Plaza makes to a partner shows here as it happens.</div>`);
    }
    swisspassHtml(s) {
      if (!s?.signIns?.length) return '<div class="empty">No SwissPass sign-in for this basket. A guest checkout never calls SwissPass.</div>';
      return s.signIns.map((x) => `<div class="sec"><div class="row"><b>${esc(x.name)}</b><span class="st ${x.outcome === 'cancelled' ? 'w' : ''}">${esc(x.outcome)}</span></div>
        <div class="sub">${hms(x.at)} · client ${esc(x.clientId)} · scopes ${esc(x.scope.join(' '))}</div>
        ${x.claimsSent ? `<div class="lbl">Plaza received</div><pre>${esc(pretty(x.claimsSent))}</pre><details><summary class="sub">ID token, decoded</summary><pre>${esc(pretty(x.idTokenHeader))}\n${esc(pretty(x.idTokenPayload))}</pre></details>` : ''}</div>`).join('');
    }
    stripeHtml(s) {
      if (!s?.sessions?.length) return '<div class="empty">No payment yet for this basket.</div>';
      return s.sessions.map((x) => `<div class="sec"><div class="row"><b>Checkout ${chf(x.amount_total / 100)}</b><span><span class="st ${x.status === 'expired' ? 'w' : x.status === 'open' ? 'i' : ''}">${esc(x.status)}</span><span class="st ${x.payment_status === 'paid' ? '' : 'm'}">${esc(x.payment_status)}</span></span></div>
        ${x.lines.map((l) => `<div class="row muted"><span>${esc(l.name)}</span><span>${(l.unit_amount * l.quantity / 100).toFixed(2)}</span></div>`).join('')}
        ${x.attempts.length ? `<div class="sub">${x.attempts.map((a) => hm(a.at) + ' card …' + esc(a.card.slice(-4)) + ' ' + esc(a.outcome)).join(' · ')}</div>` : ''}</div>`).join('') +
        (s.deliveries?.length ? `<div class="sec"><div class="lbl">Webhooks to Plaza</div>${s.deliveries.map((d) => `<div class="row"><span class="call">${esc(d.type)}</span><span>${d.status ? `<span class="st ${d.status >= 400 ? 'w' : ''}">${d.status}</span>` : '<span class="st m">waiting</span>'}</span></div>`).join('')}</div>` : '') +
        (s.refunds?.length ? `<div class="sec"><div class="lbl">Refunds</div>${s.refunds.map((r) => `<div class="row"><span>${chf(r.amount / 100)}</span><span class="st">${esc(r.status)}</span></div>`).join('')}</div>` : '');
    }
    smapiHtml(s) {
      if (!s?.bookings?.length) return '<div class="empty">No SBB booking yet for this basket.</div>';
      const chain = ['PREBOOKED', 'FULFILLED', 'REFUNDED'];
      return s.bookings.map((b) => `<div class="sec"><div class="row"><b>${esc(b.label)}</b><span class="sub">${esc(b.id)}</span></div>
        <div class="states">${chain.map((k, i) => `${i ? '<span class="sub">→</span>' : ''}<span class="st ${b.status === k ? 'w' : b.history.some((h) => h.status === k) ? '' : 'm'}">${k === 'FULFILLED' ? 'CONFIRMED · FULFILLED' : k}</span>`).join('')}${b.status === 'RELEASED' ? '<span class="st w">RELEASED</span>' : ''}</div>
        ${b.purchaser ? `<div class="sub">Booked by ${esc(b.purchaser)} for ${b.passengers.length} traveller${b.passengers.length > 1 ? 's' : ''}</div>` : ''}
        ${b.passengers.map((p) => `<div class="row muted"><span>${esc(p.name)}${p.dateOfBirth ? ' · ' + esc(p.dateOfBirth.slice(0, 4)) : ''}${p.cards.length ? ' · ' + esc(p.cards.join(', ')) : ''}<br><span class="sub">${esc(p.fare || '')}</span></span><span>${chf(p.price)}</span></div>`).join('')}
        <div class="row"><b>Total</b><b>${chf(b.price)}</b></div>
        ${b.status === 'PREBOOKED' ? `<div class="sub">Held until ${hm(b.holdUntil)}</div>` : ''}
        ${b.tickets.map((t) => `<div class="row"><span>Ticket ${esc(t.control)} <span class="st ${t.status === 'REFUNDED' ? 'w' : ''}">${esc(t.status)}</span></span><span><a href="${esc(t.pdf)}" target="_blank" rel="noopener">PDF</a> · <a href="${esc(t.png)}" target="_blank" rel="noopener">QR</a></span></div>`).join('')}
        <div class="sub">${b.history.map((h) => hm(h.at) + ' ' + esc(h.note)).join(' · ')}</div></div>`).join('');
    }
    ondemandHtml(s) {
      if (!s) return '<div class="empty">mybuxi not reachable.</div>';
      const b = s.bookings?.[0];
      const steps = ['BOOKED', 'WINDOW_NARROWED', 'TIME_CONFIRMED', 'VEHICLE_ON_ITS_WAY', 'PICKED_UP', 'DROPPED_OFF'];
      const words = { BOOKED: 'Booked', WINDOW_NARROWED: 'Window narrowed', TIME_CONFIRMED: 'Time confirmed', VEHICLE_ON_ITS_WAY: 'Vehicle on its way', PICKED_UP: 'Picked up', DROPPED_OFF: 'Dropped off' };
      const done = b ? new Set(b.steps.map((x) => x.status)) : new Set();
      return `<div class="sec"><div class="row"><b>mybuxi Gotthard · dispatcher</b><span class="sub">${s.vehicles.length} vans</span></div>${this.mapSvg(s, b?.id)}</div>
        ${b ? `<div class="sec"><div class="row"><b>${esc(b.label)}</b><span class="st ${b.status === 'FULFILLED' ? '' : 'i'}">${esc(b.status)}</span></div>
          <div class="sub">${b.passengers.length} rider${b.passengers.length > 1 ? 's' : ''}: ${b.passengers.map((p) => esc(p.name) + ' ' + chf(p.price)).join(', ')}${b.ride.coRiders ? ' · shares the van with ' + b.ride.coRiders + ' other' + (b.ride.coRiders > 1 ? 's' : '') : ''}</div>
          <div class="steps">${steps.map((k) => { const x = b.steps.find((y) => y.status === k); return `<div class="step"><span class="ring ${done.has(k) ? 'done' : ''}"></span><span><b>${words[k]}</b>${x ? ' · <span class="muted">' + esc(x.note) + '</span>' : ''}</span><span class="t">${x ? hm(x.at) : ''}</span></div>`; }).join('')}</div>
          ${b.status === 'FULFILLED' && b.ride.status !== 'DROPPED_OFF' ? `<div class="row"><button class="btn p sm" type="button" data-play="${esc(b.id)}">Play the ride</button><button class="btn sm" type="button" data-step="${esc(b.id)}">Next step</button></div>` : ''}</div>`
        : '<div class="empty">No mybuxi ride for this basket yet.</div>'}
        ${s.searches?.length ? `<div class="sec"><div class="lbl">Searches</div>${s.searches.slice(0, 5).map((x) => `<div class="say">${hm(x.at)} · ${esc(x.from)} → ${esc(x.to)}: ${esc(x.note)}</div>`).join('')}</div>` : ''}`;
    }
    mapSvg(s, focus) {
      const pts = s.zone.polygon;
      const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
      const x0 = Math.min(...lons), x1 = Math.max(...lons), y0 = Math.min(...lats), y1 = Math.max(...lats);
      const W = 400, H = Math.round(W * ((y1 - y0) * 111) / ((x1 - x0) * 76));
      const X = (lon) => ((lon - x0) / (x1 - x0) * (W - 20) + 10).toFixed(1), Y = (lat) => ((y1 - lat) / (y1 - y0) * (H - 20) + 10).toFixed(1);
      let g = `<polygon points="${pts.map((p) => X(p[0]) + ',' + Y(p[1])).join(' ')}" fill="#e6f4f2" stroke="#0f766e" stroke-width="1.5"/>`;
      for (const r of s.rides.filter((r) => Date.parse(r.dropoff) > Date.now())) {
        const mine = focus && r.bookingId === focus;
        g += `<line x1="${X(r.fromPt[1])}" y1="${Y(r.fromPt[0])}" x2="${X(r.toPt[1])}" y2="${Y(r.toPt[0])}" stroke="${mine ? '#1d4ed8' : '#9da5a9'}" stroke-width="${mine ? 3 : 1.2}"/>`;
      }
      for (const st of s.stops) g += `<circle cx="${X(st.lon)}" cy="${Y(st.lat)}" r="3.5" fill="#71869a"/><text x="${Number(X(st.lon)) + 5}" y="${Number(Y(st.lat)) + 4}" font-size="10" fill="#38434d" font-family="Inter,sans-serif">${esc(st.name.replace(', Bahnhof', '').replace('Andermatt, ', ''))}</text>`;
      for (const v of s.vehicles) g += `<rect x="${Number(X(v.lon)) - 8}" y="${Number(Y(v.lat)) - 16}" width="16" height="11" rx="3" fill="#0f766e"/><text x="${X(v.lon)}" y="${Number(Y(v.lat)) - 8}" font-size="7.5" fill="#fff" text-anchor="middle" font-family="Inter,sans-serif">${esc(v.name.replace('Bus ', 'B'))}</text>`;
      return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of the mybuxi Gotthard zone with the vans">${g}</svg>`;
    }
    mailHtml(list) {
      if (!list) return '<div class="empty">The demo inbox (Mailpit) is not reachable.</div>';
      if (!list.length) return '<div class="empty">No email for this basket yet. Plaza sends the confirmation with the tickets after payment.</div>';
      const items = list.map((m) => `<button class="mail" type="button" data-mail="${esc(m.id)}"><b>${esc(m.subject)}</b><span class="t">${hm(m.created)}</span><span class="sub">To ${esc(m.to)}${m.attachments ? ' · ' + m.attachments + ' attachment' + (m.attachments > 1 ? 's' : '') : ''}</span></button>`).join('');
      return items + (this.mailOpen ? `<div class="sec"><iframe sandbox="" title="Email" srcdoc="${esc(this.mailOpen)}"></iframe></div>` : '');
    }
    faultsHtml() {
      const f = this.state?.faults || {};
      return FAULTS.map((d) => {
        const cur = (f[d.partner] || []).find((x) => x.name === d.name);
        const on = cur ? !!cur.value : false;
        return `<label class="sw"><input type="checkbox" data-fault="${d.partner}.${d.name}" ${on ? 'checked' : ''}> ${esc(d.label)}</label>`;
      }).join('');
    }
    consolesHtml() {
      const c = this.state?.consoles;
      if (!c) return '';
      return 'Consoles: ' + Object.entries(c).map(([k, u]) => `<a href="${esc(u)}${this.basket ? '?basket=' + encodeURIComponent(this.basket) : ''}" target="_blank" rel="noopener">${esc(WHO[k]?.name || k)}</a>`).join(' · ');
    }
    wire() {
      const $$ = (s) => this.root.querySelectorAll(s);
      $$('[data-tab]').forEach((b) => (b.onclick = () => { this.tab = b.dataset.tab; this.render(); }));
      $$('[data-chip]').forEach((b) => (b.onclick = () => { const p = b.dataset.chip; this.offParts.has(p) ? this.offParts.delete(p) : this.offParts.add(p); this.render(); }));
      $$('[data-ev]').forEach((b) => (b.onclick = () => { const id = b.dataset.ev; this.open.has(id) ? this.open.delete(id) : this.open.add(id); this.render(); }));
      $$('[data-close]').forEach((b) => (b.onclick = () => { this.drawer = false; this.render(); }));
      $$('[data-play]').forEach((b) => (b.onclick = () => this.api('/ondemand/rides/' + b.dataset.play + '/play', { method: 'POST' }).then(() => this.loadState())));
      $$('[data-step]').forEach((b) => (b.onclick = () => this.api('/ondemand/rides/' + b.dataset.step + '/advance', { method: 'POST' }).then(() => this.loadState())));
      $$('[data-mail]').forEach((b) => (b.onclick = async () => { try { const m = await this.api('/mail/messages/' + b.dataset.mail + (this.basket ? '?basket=' + encodeURIComponent(this.basket) : '')); this.mailOpen = m.HTML || '<pre>' + esc(m.Text) + '</pre>'; } catch { this.mailOpen = '<p>Could not open the email.</p>'; } this.render(); }));
      $$('[data-fault]').forEach((i) => (i.onchange = async () => {
        const [partner, name] = i.dataset.fault.split('.');
        const d = FAULTS.find((x) => x.partner === partner && x.name === name);
        await this.api('/faults', { method: 'POST', body: JSON.stringify({ partner, name, basket: this.basket || undefined, value: i.checked ? d.on : (typeof d.on === 'number' ? 0 : false) }) }).catch(() => {});
        this.loadState();
      }));
      $$('[data-reset]').forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        // With a basket: only its fault switches (open to its visitor); without: everything (X-Demo-Admin).
        this.resetErr = '';
        try { await this.api('/reset' + (this.basket ? '?basket=' + encodeURIComponent(this.basket) : ''), { method: 'POST' }); this.events.clear(); this.dispatchEvent(new CustomEvent('demo-reset', { bubbles: true, composed: true })); } catch (e) { this.resetErr = e.message; }
        this.connect(); this.render();
      }));
    }
  }
  customElements.define('plaza-demo-panel', PlazaDemoPanel);
})();
