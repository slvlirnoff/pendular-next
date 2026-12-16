/**
 * <paths-planner>: Paths in another site's page, as one custom element.
 *
 *   <script type="module" src="https://paths.example.ch/embed/paths-embed.js"></script>
 *   <paths-planner to="46.63570,8.59210~Hotel Gletschblick~a" to-locked time="arrive" at="15:00"></paths-planner>
 *
 * Every setting is an attribute (see config.ts). The element renders in a shadow root, so the host
 * page's CSS and the widget's never meet. It tells the host page what happens with DOM events:
 *   paths-search  { from, to, at, arrive }       a search starts
 *   paths-results { count }                      trips are on screen
 *   paths-select  { trip }                       a trip is opened
 *   paths-book    { trip, url }                  "Book" pressed: cancel it (preventDefault) to run
 *                                                the booking yourself, e.g. in your own basket
 *   paths-open    { url }                        "Open in Paths"
 */
import { liveProvider } from './api.js';
import { ATTRIBUTES, camel, readSettings, themeVars, type Settings } from './config.js';
import { fill, pickLang, WORDS, type Lang, type Words } from './i18n.js';
import { CSS } from './styles.js';
import { bookingUrl, decodePlace, encodePlace, hm, resolveAt } from './places.js';
import type { Leg, Place, Provider, Trip } from './types.js';
import type { MapHandle } from './map.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const RIDE_COLOR: Record<string, string> = { rail: '#eb0000', bus: '#d4a800', tram: '#1d4ed8', boat: '#0e6ba8', cableway: '#6b4bb8', funicular: '#6b4bb8' };

const ICON = {
  swap: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/></svg>',
  lock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  stop: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 21l2-3M16 21l-2-3"/></svg>',
  pin: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  walk: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="13" cy="4" r="2"/><path d="M10 21l2-6 3 3v3M8 12l2-4 4 1 2 3M12 15l-1-6"/></svg>',
  shuttle: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 17h14l-1.5-6h-11z"/><circle cx="8" cy="18" r="1.5"/><circle cx="16" cy="18" r="1.5"/><path d="M7 11l1.5-4h7l1.5 4"/></svg>',
};

type Status = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; trips: Trip[] } | { kind: 'error' };

export class PathsPlanner extends HTMLElement {
  static observedAttributes = ATTRIBUTES;
  /** Where MapLibre comes from when the map is on. An installation may serve its own copy. */
  static mapLibrary = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl';

  #s: Settings = readSettings(this);
  #root = this.attachShadow({ mode: 'open' });
  #lang: Lang = 'en';
  #w: Words = WORDS.en;
  #from: Place | null = null;
  #to: Place | null = null;
  #time: { mode: 'now' | 'depart' | 'arrive'; at: string } = { mode: 'now', at: '' };
  #status: Status = { kind: 'idle' };
  #open: string | null = null;
  #map: MapHandle | null = null;
  #mapEl: HTMLElement | null = null;
  #frame = 0;
  #seq = 0;
  #dark = matchMedia('(prefers-color-scheme: dark)');

  connectedCallback() {
    this.#dark.addEventListener('change', this.#paint);
    this.#apply(true);
  }
  disconnectedCallback() {
    this.#dark.removeEventListener('change', this.#paint);
    this.#map?.destroy();
    this.#map = null;
  }
  attributeChangedCallback() {
    if (!this.isConnected) return;
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => this.#apply(false));
  }

  /** The settings as properties too: el.layout = 'split', el.accent = '#c8102e'. */
  static {
    for (const a of ATTRIBUTES) {
      const key = camel(a) as keyof Settings;
      Object.defineProperty(this.prototype, key, {
        get(this: PathsPlanner) {
          return this.#s[key];
        },
        set(this: PathsPlanner, v: unknown) {
          if (v === false || v === null || v === undefined) this.removeAttribute(a);
          else this.setAttribute(a, v === true ? '' : String(v));
        },
      });
    }
  }

  /** Starts a search with what is in the fields (also from the host page's own button). */
  search() {
    void this.#search();
  }

  /** The sample timetable is fetched only when asked for: it is not in the main file. */
  async #provider(): Promise<Provider> {
    if (this.#s.demo) return (await import('./demo.js')).demoProvider;
    const base = this.#s.api || PathsPlanner.scriptOrigin || location.origin;
    return liveProvider(base, this.#s.key);
  }
  static scriptOrigin = '';

  #isDark() {
    return this.#s.theme === 'dark' || (this.#s.theme === 'auto' && this.#dark.matches);
  }

  #paint = () => {
    const vars = themeVars(this.#s, this.#isDark());
    const host = this.#root.host as HTMLElement;
    for (const [k, v] of Object.entries(vars)) host.style.setProperty(k, v);
    host.style.colorScheme = this.#isDark() ? 'dark' : 'light';
    this.#map?.setTheme(this.#isDark());
  };

  #apply(first: boolean) {
    const prev = this.#s;
    this.#s = readSettings(this);
    const s = this.#s;
    this.#lang = pickLang(s.lang, this);
    this.#w = WORDS[this.#lang];
    // The ends and the time follow their attributes when those change (or at the start).
    if (first || prev.from !== s.from) this.#from = decodePlace(s.from);
    if (first || prev.to !== s.to) this.#to = decodePlace(s.to);
    if (first || prev.time !== s.time || prev.at !== s.at) this.#time = { mode: s.time, at: (s.at && resolveAt(s.at)) || this.#time.at || resolveAt('08:00')! };
    const searchChanged = !first && ['demo', 'api', 'onDemand', 'modes', 'maxChanges', 'stepFree', 'maxResults', 'from', 'to', 'time', 'at'].some((k) => prev[k as keyof Settings] !== s[k as keyof Settings]);
    if (searchChanged && this.#status.kind !== 'idle') this.#status = { kind: 'idle' };
    this.#paint();
    this.#render();
    if (s.autoSearch && s.results === 'inline' && this.#from && this.#to && this.#status.kind === 'idle') void this.#search();
  }

  // --- Rendering ------------------------------------------------------------------------------------

  #mapMode(): 'off' | 'top' | 'side' | 'background' {
    if (this.#s.layout === 'split') return this.#s.map === 'off' ? 'side' : this.#s.map;
    if (this.#s.layout === 'bar') return 'off';
    return this.#s.map;
  }

  #render() {
    const s = this.#s;
    const w = this.#w;
    const mode = this.#mapMode();
    const height = s.height || (mode === 'side' || mode === 'background' ? '560px' : '');
    const layoutCls = { off: '', top: 'l-top', side: 'l-side', background: 'l-bg' }[mode];
    const fixedTo = s.toLocked && this.#to;
    const heading = s.heading || w.heading;
    const showHeading = s.layout !== 'bar' && heading !== '-';
    const chips = !fixedTo && s.suggest ? s.suggest.split(';').map((x) => decodePlace(x.trim())).filter((p): p is Place => !!p) : [];
    this.#root.innerHTML = `<style>${CSS}</style>
<div class="root ${s.layout} ${layoutCls}" style="${height ? `--h:${esc(height)};` : ''}${mode === 'side' || mode === 'background' ? `height:${esc(height)}` : ''}">
  ${mode !== 'off' ? '<div class="map" part="map"><div class="ml"></div></div>' : ''}
  <div class="content">
    <div class="box" part="form">
      ${showHeading ? `<h2>${esc(heading)}</h2>` : ''}
      <form novalidate>
        <div class="ends">
          ${this.#fieldHtml('from', w.from, w.fromPh, this.#from, false)}
          ${this.#fieldHtml('to', w.to, w.toPh, this.#to, !!fixedTo)}
          ${fixedTo ? '' : `<button type="button" class="swap" aria-label="${esc(w.swap)}" title="${esc(w.swap)}">${ICON.swap}</button>`}
        </div>
        ${chips.length ? `<div class="chips" role="group" aria-label="${esc(w.to)}">${chips.map((p, i) => `<button type="button" class="chip" data-chip="${i}">${esc(p.name)}</button>`).join('')}</div>` : ''}
        <div class="when">
          <div class="seg" role="group">
            ${(['now', 'depart', 'arrive'] as const).map((m) => `<button type="button" data-mode="${m}" aria-pressed="${this.#time.mode === m}">${esc(w[m])}</button>`).join('')}
          </div>
          ${this.#time.mode === 'now' ? '' : `<input type="datetime-local" aria-label="${esc(w[this.#time.mode])}" value="${esc(this.#time.at)}">`}
        </div>
        <button type="submit" class="go" part="button">${esc(w.search)}</button>
      </form>
      ${s.branding || s.demo ? `<div class="credit" part="credit">${s.demo ? `<span class="sample">${esc(w.sample)}</span>` : '<span></span>'}${s.branding ? `<span>${esc(w.with)} <a href="${esc(this.#plannerUrl())}" target="_blank" rel="noopener">Paths</a></span>` : ''}</div>` : ''}
    </div>
    <div class="out" aria-live="polite"></div>
  </div>
</div>`;
    this.#chips = chips;
    this.#wire();
    this.#renderResults();
    this.#setupMap(mode);
  }

  #chips: Place[] = [];

  #fieldHtml(id: 'from' | 'to', label: string, ph: string, p: Place | null, locked: boolean) {
    const v = p ? [p.name, p.detail].filter(Boolean).join(', ') : '';
    return `<div class="field" part="field">
      <label for="${id}">${esc(label)}</label>
      <input id="${id}" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${id}-list" autocomplete="off" spellcheck="false" placeholder="${esc(ph)}" value="${esc(v)}" ${locked ? 'readonly aria-readonly="true"' : ''}>
      ${locked ? `<span class="lock" title="">${ICON.lock}</span>` : ''}
      <ul class="list" id="${id}-list" role="listbox" hidden></ul>
    </div>`;
  }

  #wire() {
    const r = this.#root;
    const form = r.querySelector('form')!;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.#search();
    });
    r.querySelector('.swap')?.addEventListener('click', () => {
      [this.#from, this.#to] = [this.#to, this.#from];
      this.#status = { kind: 'idle' };
      this.#render();
    });
    for (const b of r.querySelectorAll<HTMLButtonElement>('[data-mode]'))
      b.addEventListener('click', () => {
        this.#time = { ...this.#time, mode: b.dataset.mode as 'now' };
        this.#render();
      });
    r.querySelector<HTMLInputElement>('.when input')?.addEventListener('change', (e) => {
      const v = (e.target as HTMLInputElement).value.slice(0, 16);
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) this.#time = { ...this.#time, at: v };
    });
    for (const b of r.querySelectorAll<HTMLButtonElement>('[data-chip]'))
      b.addEventListener('click', () => {
        this.#to = this.#chips[Number(b.dataset.chip)] ?? null;
        this.#render();
        if (this.#from) void this.#search();
        else r.querySelector<HTMLInputElement>('#from')?.focus();
      });
    for (const id of ['from', 'to'] as const) this.#wireField(id);
  }

  #wireField(id: 'from' | 'to') {
    const input = this.#root.querySelector<HTMLInputElement>(`#${id}`)!;
    const list = this.#root.querySelector<HTMLUListElement>(`#${id}-list`)!;
    if (input.readOnly) return;
    let found: Place[] = [];
    let active = -1;
    let timer = 0;
    let ask = 0;
    const close = () => {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };
    const show = () => {
      list.innerHTML = found.length
        ? found.map((p, i) => `<li role="option" id="${id}-o${i}" aria-selected="${i === active}" data-i="${i}"><span class="ic">${p.kind === 'stop' ? ICON.stop : ICON.pin}</span><span>${esc(p.name)}${p.detail ? `<small>${esc(p.detail)}</small>` : ''}</span></li>`).join('')
        : `<li class="empty" aria-disabled="true">${esc(this.#w.noResults)}</li>`;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      if (active >= 0) input.setAttribute('aria-activedescendant', `${id}-o${active}`);
    };
    const choose = (p: Place) => {
      if (id === 'from') this.#from = p;
      else this.#to = p;
      input.value = [p.name, p.detail].filter(Boolean).join(', ');
      close();
      this.#status = { kind: 'idle' };
      this.#renderResults();
      this.#map?.setEnds(this.#from, this.#to);
      const other = this.#root.querySelector<HTMLInputElement>(id === 'from' ? '#to' : '#from');
      if (other && !other.value && !other.readOnly) other.focus();
      else if (this.#s.results === 'inline' && this.#from && this.#to) void this.#search();
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      if (id === 'from') this.#from = null;
      else this.#to = null;
      const text = input.value;
      if (text.trim().length < 2) return close();
      timer = window.setTimeout(async () => {
        const mine = ++ask;
        try {
          const res = await (await this.#provider()).places(text, this.#lang);
          if (mine !== ask) return;
          found = res;
          active = res.length ? 0 : -1;
          show();
        } catch {
          close();
        }
      }, 160);
    });
    input.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!found.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
        show();
      } else if (e.key === 'Enter' && active >= 0 && found[active]) {
        e.preventDefault();
        choose(found[active]!);
      } else if (e.key === 'Escape') close();
    });
    list.addEventListener('mousedown', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-i]');
      if (!li) return;
      e.preventDefault();
      choose(found[Number(li.dataset.i)]!);
    });
    input.addEventListener('blur', () => setTimeout(close, 120));
  }

  #plannerUrl(): string {
    const base = (this.#s.api || PathsPlanner.scriptOrigin || location.origin).replace(/\/$/, '');
    const q = new URLSearchParams();
    if (this.#from) q.set('from', encodePlace(this.#from));
    if (this.#to) q.set('to', encodePlace(this.#to));
    if (this.#time.mode !== 'now') q.set('t', this.#time.at);
    if (this.#time.mode === 'arrive') q.set('arr', '1');
    const o = this.#options();
    if (o) q.set('o', o);
    const hash = q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~').replace(/%3A/g, ':');
    return `${base}/paths/${this.#lang}/${hash ? `#${hash}` : ''}`;
  }

  /** The planner's option word from the settings (@pareto/paths/options). */
  #options(): string {
    const s = this.#s;
    const parts: string[] = [];
    if (s.maxChanges !== '') parts.push(`c${s.maxChanges}`);
    if (s.stepFree) parts.push('stepfree');
    const all = ['rail', 'tram', 'bus', 'boat', 'cable'];
    const used = new Set(s.modes.split(',').map((m) => m.trim()));
    for (const m of all) if (!used.has(m)) parts.push(`no-${m}`);
    return parts.join('.');
  }

  // --- Searching ------------------------------------------------------------------------------------

  async #search() {
    const s = this.#s;
    if (!this.#from || !this.#to) {
      this.#root.querySelector<HTMLInputElement>(this.#from ? '#to' : '#from')?.focus();
      return;
    }
    const at = this.#time.mode === 'now' ? undefined : this.#time.at;
    this.dispatchEvent(new CustomEvent('paths-search', { bubbles: true, composed: true, detail: { from: this.#from, to: this.#to, at, arrive: this.#time.mode === 'arrive' } }));
    if (s.results === 'planner') {
      const url = this.#plannerUrl();
      if (this.dispatchEvent(new CustomEvent('paths-open', { bubbles: true, composed: true, cancelable: true, detail: { url } }))) window.open(url, s.target, 'noopener');
      return;
    }
    const mine = ++this.#seq;
    this.#status = { kind: 'busy' };
    this.#open = null;
    this.#renderResults();
    try {
      const a = await (await this.#provider()).trips({ from: this.#from, to: this.#to, at, arrive: this.#time.mode === 'arrive', options: this.#options(), onDemand: s.onDemand, lang: this.#lang, n: s.maxResults });
      if (mine !== this.#seq) return;
      this.#status = { kind: 'done', trips: a.trips };
      this.dispatchEvent(new CustomEvent('paths-results', { bubbles: true, composed: true, detail: { count: a.trips.length } }));
    } catch {
      if (mine !== this.#seq) return;
      this.#status = { kind: 'error' };
    }
    this.#renderResults();
  }

  #renderResults() {
    const out = this.#root.querySelector<HTMLElement>('.out');
    if (!out) return;
    const w = this.#w;
    const st = this.#status;
    if (st.kind === 'idle') out.innerHTML = '';
    else if (st.kind === 'busy') out.innerHTML = `<div class="status"><span class="spin"></span>${esc(w.searching)}</div>`;
    else if (st.kind === 'error') out.innerHTML = `<div class="status err">${esc(w.error)} <button type="button" class="ghost" data-retry>${esc(w.retry)}</button></div>`;
    else if (!st.trips.length) out.innerHTML = `<div class="status">${esc(w.none)}</div>`;
    else
      out.innerHTML = `<ul class="trips" part="results">${st.trips.map((t) => this.#tripHtml(t)).join('')}</ul>
        <a class="more" href="${esc(this.#plannerUrl())}" target="${this.#s.target}" rel="noopener" data-more>${esc(w.more)} →</a>`;
    out.querySelector('[data-retry]')?.addEventListener('click', () => void this.#search());
    out.querySelector('[data-more]')?.addEventListener('click', (e) => {
      const url = (e.currentTarget as HTMLAnchorElement).href;
      if (!this.dispatchEvent(new CustomEvent('paths-open', { bubbles: true, composed: true, cancelable: true, detail: { url } }))) e.preventDefault();
    });
    for (const b of out.querySelectorAll<HTMLButtonElement>('[data-trip]'))
      b.addEventListener('click', () => {
        const id = b.dataset.trip!;
        this.#open = this.#open === id ? null : id;
        const trip = st.kind === 'done' ? st.trips.find((t) => t.id === id) : undefined;
        if (trip && this.#open) this.dispatchEvent(new CustomEvent('paths-select', { bubbles: true, composed: true, detail: { trip } }));
        this.#renderResults();
      });
    for (const b of out.querySelectorAll<HTMLButtonElement>('[data-book]'))
      b.addEventListener('click', () => {
        const trip = st.kind === 'done' ? st.trips.find((t) => t.id === b.dataset.book) : undefined;
        if (!trip) return;
        const url = bookingUrl(this.#s.bookUrl, trip, this.#lang) ?? trip.legs.find((l) => l.demand?.bookUrl)?.demand?.bookUrl ?? '';
        if (this.dispatchEvent(new CustomEvent('paths-book', { bubbles: true, composed: true, cancelable: true, detail: { trip, url } })) && url) window.open(url, this.#s.target, 'noopener');
      });
    const trips = st.kind === 'done' ? st.trips : [];
    this.#map?.setTrips(trips, this.#open ?? trips[0]?.id ?? null);
    this.#map?.setEnds(this.#from, this.#to);
  }

  #dur(min: number) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} ${this.#w.min}`;
  }

  #badge(l: Leg) {
    if (l.mode === 'walk') return `<span class="badge walk">${ICON.walk}${l.durationMin}′</span>`;
    if (l.mode === 'ondemand') return `<span class="badge ondemand">${ICON.shuttle}${esc(l.line?.name ?? this.#w.onDemand)}</span>`;
    return `<span class="badge ${l.mode === 'rail' ? 'rail' : l.mode === 'bus' ? 'bus' : ''}">${esc(l.line?.name ?? l.mode)}</span>`;
  }

  #tripHtml(t: Trip) {
    const w = this.#w;
    const open = this.#open === t.id;
    const demand = t.legs.filter((l) => l.mode === 'ondemand');
    const changes = t.changes === 0 ? w.changes0 : t.changes === 1 ? w.changes1 : fill(w.changesN, { n: t.changes });
    const sellable = t.legs.some((l) => l.mode !== 'walk');
    const canBook = sellable && (!!this.#s.bookUrl || demand.some((l) => l.demand?.bookUrl));
    const legs = t.legs
      .map((l, i) => {
        const cls = l.mode === 'walk' ? 'walk' : l.mode === 'ondemand' ? 'ondemand' : '';
        const color = RIDE_COLOR[l.mode];
        const what =
          l.mode === 'walk'
            ? fill(w.walk, { n: l.durationMin })
            : l.mode === 'ondemand'
              ? `${esc(w.onDemand)} · ${esc(l.demand?.zone ?? '')}`
              : `${esc(l.line?.name ?? '')}${l.headsign ? ` → ${esc(l.headsign)}` : ''}${l.line?.operator ? ` · ${esc(l.line.operator)}` : ''}`;
        const demandNote = l.demand
          ? `<div class="demand"><strong>${esc(fill(w.bookAhead, { n: l.demand.notice }))}</strong> · ${esc(fill(w.pickup, { from: hm(l.demand.window[0]), to: hm(l.demand.window[1]) }))}</div>`
          : '';
        const platform = l.from.platform ? ` · ${esc(fill(w.platform, { p: l.from.platform }))}` : '';
        return `<li class="leg"><time>${hm(l.departure)}</time><span class="rail-l ${cls}" style="${color ? `--c:${color}` : ''}"></span><div><b>${esc(l.from.name)}</b>${platform}<p>${what}</p>${demandNote}</div></li>${
          i === t.legs.length - 1 ? `<li class="leg end"><time>${hm(l.arrival)}</time><span class="rail-l ${cls}" style="${color ? `--c:${color}` : ''}"></span><div><b>${esc(l.to.name)}</b></div></li>` : ''
        }`;
      })
      .join('');
    return `<li class="trip" part="trip" ${open ? 'data-open' : ''}>
      <button type="button" class="head" data-trip="${esc(t.id)}" aria-expanded="${open}">
        <span class="times">${hm(t.departure)} – ${hm(t.arrival)}</span>
        <span class="dur">${this.#dur(t.durationMin)}</span>
        <span class="meta">${t.legs.map((l) => this.#badge(l)).join('<span class="sep">›</span>')}<span class="sep">·</span>${esc(changes)}${demand.length ? `<span class="sep">·</span><span class="note">${ICON.shuttle}${esc(fill(w.bookAhead, { n: demand[0]!.demand?.notice ?? 30 }))}</span>` : ''}</span>
      </button>
      ${open ? `<ol class="legs">${legs}</ol>` : ''}
      ${open && canBook ? `<div class="actions"><button type="button" class="go" data-book="${esc(t.id)}">${esc(demand.length ? w.bookAll : w.book)}</button></div>` : ''}
    </li>`;
  }

  // --- The map, loaded only when shown ---------------------------------------------------------------

  async #setupMap(mode: string) {
    const holder = this.#root.querySelector<HTMLElement>('.map .ml');
    if (!holder) {
      this.#map?.destroy();
      this.#map = null;
      this.#mapEl = null;
      return;
    }
    // Keep the same map across renders: move its element into the new holder.
    if (this.#map && this.#mapEl) {
      holder.replaceWith(this.#mapEl);
      this.#map.resize();
      this.#view();
      this.#map.setZonesVisible(this.#s.zones);
      this.#renderResults();
      return;
    }
    this.#mapEl = holder;
    const { createMap } = await import('./map.js');
    if (!holder.isConnected) return;
    this.#map = await createMap(holder, this.#root, {
      library: PathsPlanner.mapLibrary,
      demo: this.#s.demo,
      base: (this.#s.api || PathsPlanner.scriptOrigin || location.origin).replace(/\/$/, ''),
      dark: this.#isDark(),
      zones: await (await this.#provider()).zones().catch(() => []),
      showZones: this.#s.zones,
      zoneLabel: this.#w.zone,
    });
    this.#viewKey = '';
    this.#view();
    this.#renderResults();
    void mode;
  }

  #viewKey = '';
  /** Moves the map only when its centre, zoom or the destination changed. */
  #view() {
    const key = [this.#s.center, this.#s.zoom, this.#to?.lat, this.#to?.lon].join('|');
    if (key === this.#viewKey) return;
    this.#viewKey = key;
    this.#map?.setView(this.#s, this.#to);
  }
}
