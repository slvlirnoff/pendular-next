/**
 * <paths-planner>: Paths in another site's page, as one custom element.
 *
 *   <script type="module" src="https://paths.example.ch/embed/paths-embed.js"></script>
 *   <paths-planner key="…" to="46.63570,8.59210~Hotel Gletschblick~a" to-locked time="arrive" at="15:00"></paths-planner>
 *
 * Every setting is an attribute (see config.ts). The element renders in a shadow root, so the host
 * page's CSS and the widget's never meet. It tells the host page what happens with DOM events:
 *   paths-search  { from, to, at, arrive }       a search starts
 *   paths-results { count }                      trips are on screen
 *   paths-select  { trip }                       a trip is opened
 *   paths-book    { trip, url, price, travellers } "Book" pressed: cancel it (preventDefault) to run
 *                                                the booking yourself, e.g. in your own basket
 *   paths-travellers { travellers, text }        the visitor changed who travels
 *   paths-open    { url }                        "All connections in Paths", or a search in planner mode
 *   paths-error   { status }                     the server refused or failed (403: the site key)
 */
import { ApiError, liveProvider } from './api.js';
import { ATTRIBUTES, camel, readSettings, themeVars, type Settings } from './config.js';
import { fill, pickLang, WORDS, type Lang, type Words } from './i18n.js';
import { bookingUrl, decodePlace, encodePlace, hm, resolveAt } from './places.js';
import { STYLES } from './styles.js';
import { CARDS, counts, encodeTravellers, groupPrice, KINDS, MAX_TRAVELLERS, needs, parseTravellers, type Card, type Traveller, type TravellerKind } from './travellers.js';
import type { MapHandle } from './map.js';
import type { Leg, Place, Price, Provider, Trip } from './types.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const RIDE_COLOR: Record<string, string> = { rail: '#eb0000', bus: '#d4a800', tram: '#1d4ed8', metro: '#1d4ed8', boat: '#0e6ba8', cableway: '#6b4bb8', funicular: '#6b4bb8' };
/**
 * Styles without inline CSS, so that a host page's Content-Security-Policy need not allow
 * 'unsafe-inline': one constructed sheet shared by every widget of the page (a <style> only in
 * browsers without it), and style values set through the CSSOM after the markup.
 */
let SHEET: CSSStyleSheet | null | undefined;
function adopted(root: ShadowRoot): boolean {
  if (SHEET === undefined) {
    try {
      SHEET = new CSSStyleSheet();
      SHEET.replaceSync(STYLES);
    } catch {
      SHEET = null;
    }
  }
  if (!SHEET || !('adoptedStyleSheets' in root)) return false;
  if (!root.adoptedStyleSheets.includes(SHEET)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, SHEET];
  return true;
}
function applyStyles(scope: ParentNode) {
  for (const el of scope.querySelectorAll<HTMLElement>('[data-style]')) {
    el.style.cssText = el.dataset.style!;
    el.removeAttribute('data-style');
  }
}
/** Links from the timetable's notices: only web addresses become links. */
const safeUrl = (u: string | undefined) => !!u && /^https?:\/\//i.test(u);
const STREET = new Set(['walk', 'bike', 'ebike', 'sharedBike', 'car']);
const minutes = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 60000);

const ICON = {
  people: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/></svg>',
  swap: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/></svg>',
  lock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  stop: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 21l2-3M16 21l-2-3"/></svg>',
  pin: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  walk: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="13" cy="4" r="2"/><path d="M10 21l2-6 3 3v3M8 12l2-4 4 1 2 3M12 15l-1-6"/></svg>',
  bike: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9l2 7"/></svg>',
  car: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 16h14v-4l-2-5H7l-2 5z"/><circle cx="8" cy="17" r="1.5"/><circle cx="16" cy="17" r="1.5"/></svg>',
  warn: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>',
};

type Status = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; trips: Trip[]; now: string } | { kind: 'error'; status: number };

export class PathsPlanner extends HTMLElement {
  static observedAttributes = ATTRIBUTES;
  /**
   * Where MapLibre comes from when the map is on: set it to serve your own copy. Otherwise the
   * Paths server's (/embed/vendor/), then unpkg.
   */
  static mapLibrary = '';
  /** The server the script was loaded from: the default Paths server of every widget. */
  static scriptOrigin = '';

  #s: Settings = readSettings(this);
  #root = this.attachShadow({ mode: 'open' });
  #lang: Lang = 'en';
  #w: Words = WORDS.en;
  #from: Place | null = null;
  #to: Place | null = null;
  #time: { mode: 'now' | 'depart' | 'arrive'; at: string } = { mode: 'now', at: '' };
  #status: Status = { kind: 'idle' };
  #prices: Record<string, Price> = {};
  /** The fare service's prices by trip, full and half fare; the group's prices are made from them. */
  #fares: { full: Record<string, Price>; half: Record<string, Price> } = { full: {}, half: {} };
  #group: Traveller[] = [];
  #groupOpen = false;
  #open: string | null = null;
  #chips: Place[] = [];
  #map: MapHandle | null = null;
  #mapEl: HTMLElement | null = null;
  #mapFailed = false;
  #viewKey = '';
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
    this.#mapEl = null;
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

  get #base() {
    return (this.#s.api || PathsPlanner.scriptOrigin || location.origin).replace(/\/$/, '');
  }

  /** The sample timetable is fetched only when asked for: it is not in the main file. */
  async #provider(): Promise<Provider> {
    if (this.#s.demo) return (await import('./demo.js')).demoProvider;
    return liveProvider(this.#base, this.#s.key);
  }

  #isDark() {
    return this.#s.theme === 'dark' || (this.#s.theme === 'auto' && this.#dark.matches);
  }

  #paint = () => {
    const host = this.#root.host as HTMLElement;
    for (const [k, v] of Object.entries(themeVars(this.#s, this.#isDark()))) host.style.setProperty(k, v);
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
    if (first || prev.travellers !== s.travellers) this.#group = parseTravellers(s.travellers);
    if (first || prev.time !== s.time || prev.at !== s.at) this.#time = { mode: s.time, at: (s.at && resolveAt(s.at)) || this.#time.at || resolveAt('08:00')! };
    const searchKeys: (keyof Settings)[] = ['demo', 'api', 'key', 'modes', 'maxChanges', 'stepFree', 'maxResults', 'from', 'to', 'time', 'at', 'lang'];
    if (!first && searchKeys.some((k) => prev[k] !== s[k])) this.#status = { kind: 'idle' };
    if (!first && prev.prices !== s.prices) this.#fares = { full: {}, half: {} };
    this.#groupPrices();
    if (!first && (prev.demo !== s.demo || prev.api !== s.api)) this.#dropMap();
    this.#paint();
    this.#render();
    if (s.autoSearch && s.results === 'inline' && this.#from && this.#to && this.#status.kind === 'idle') void this.#search();
    else if (this.#status.kind === 'done' && s.prices !== 'off') void this.#loadPrices(this.#status.trips);
  }

  // --- Rendering ------------------------------------------------------------------------------------

  #mapMode(): 'off' | 'top' | 'side' | 'background' {
    if (this.#mapFailed || this.#s.layout === 'bar') return 'off';
    if (this.#s.layout === 'split') return this.#s.map === 'off' ? 'side' : this.#s.map;
    return this.#s.map;
  }

  #render() {
    const s = this.#s;
    const w = this.#w;
    const mode = this.#mapMode();
    const tall = mode === 'side' || mode === 'background';
    const height = s.height || (tall ? '560px' : '');
    const layoutCls = { off: '', top: 'l-top', side: 'l-side', background: 'l-bg' }[mode];
    const fixedTo = s.toLocked && this.#to;
    const heading = s.heading || w.heading;
    const showHeading = s.layout !== 'bar' && heading !== '-';
    const chips = !fixedTo && s.suggest ? s.suggest.split(';').map((x) => decodePlace(x.trim())).filter((p): p is Place => !!p) : [];
    const style = [height ? `--h:${esc(height)}` : '', tall ? `height:${esc(height)}` : ''].filter(Boolean).join(';');
    this.#root.innerHTML = `${adopted(this.#root) ? '' : `<style>${STYLES}</style>`}
<div class="root ${s.layout} ${layoutCls}" data-style="${style}">
  ${mode !== 'off' ? '<div class="map" part="map"><div class="ml"></div></div>' : ''}
  <div class="content">
    <div class="box" part="form">
      ${showHeading ? `<h2>${esc(heading)}</h2>` : ''}
      <form novalidate role="search" aria-label="${esc(heading)}">
        <div class="ends">
          ${this.#fieldHtml('from', w.from, w.fromPh, this.#from, false)}
          ${this.#fieldHtml('to', w.to, w.toPh, this.#to, !!fixedTo)}
          ${fixedTo ? '' : `<button type="button" class="swap" aria-label="${esc(w.swap)}" title="${esc(w.swap)}">${ICON.swap}</button>`}
        </div>
        ${chips.length ? `<div class="chips" role="group" aria-label="${esc(w.to)}">${chips.map((p, i) => `<button type="button" class="chip" data-chip="${i}" aria-pressed="${this.#to?.name === p.name}">${esc(p.name)}</button>`).join('')}</div>` : ''}
        <div class="when">
          <div class="seg" role="group" aria-label="${esc(w.now)} / ${esc(w.depart)} / ${esc(w.arrive)}">
            ${(['now', 'depart', 'arrive'] as const).map((m) => `<button type="button" data-mode="${m}" aria-pressed="${this.#time.mode === m}">${esc(w[m])}</button>`).join('')}
          </div>
          ${this.#time.mode === 'now' ? '' : `<input type="datetime-local" aria-label="${esc(w[this.#time.mode])}" value="${esc(this.#time.at)}">`}
          ${s.editTravellers ? `<button type="button" class="who" aria-expanded="${this.#groupOpen}" aria-controls="who-panel" title="${esc(w.travellers)}">${ICON.people}<span>${esc(this.#who())}</span></button>` : ''}
        </div>
        ${s.editTravellers && this.#groupOpen ? this.#groupHtml() : ''}
        <button type="submit" class="go" part="button">${esc(w.search)}</button>
      </form>
      ${s.branding || s.demo ? `<div class="credit" part="credit">${s.demo ? `<span class="sample">${esc(w.sample)}</span>` : '<span></span>'}${s.branding ? `<span>${esc(w.with)} <a href="${esc(this.#plannerUrl())}" target="_blank" rel="noopener">Paths</a></span>` : ''}</div>` : ''}
    </div>
    <div class="out" aria-live="polite"></div>
  </div>
</div>`;
    applyStyles(this.#root);
    this.#chips = chips;
    this.#wire();
    this.#renderResults();
    void this.#setupMap();
  }

  #fieldHtml(id: 'from' | 'to', label: string, ph: string, p: Place | null, locked: boolean) {
    const v = p ? [p.name, p.detail].filter(Boolean).join(', ') : '';
    return `<div class="field" part="field">
      <label for="${id}">${esc(label)}</label>
      <input id="${id}" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${id}-list" autocomplete="off" spellcheck="false" enterkeyhint="search" placeholder="${esc(ph)}" value="${esc(v)}" ${locked ? 'readonly aria-readonly="true"' : ''}>
      ${locked ? `<span class="lock" aria-hidden="true">${ICON.lock}</span>` : ''}
      <ul class="list" id="${id}-list" role="listbox" aria-label="${esc(label)}" hidden></ul>
    </div>`;
  }

  #wire() {
    const r = this.#root;
    r.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.#search();
    });
    r.querySelector('.swap')?.addEventListener('click', () => {
      [this.#from, this.#to] = [this.#to, this.#from];
      this.#status = { kind: 'idle' };
      this.#render();
      if (this.#s.results === 'inline' && this.#from && this.#to) void this.#search();
    });
    for (const b of r.querySelectorAll<HTMLButtonElement>('[data-mode]'))
      b.addEventListener('click', () => {
        this.#time = { ...this.#time, mode: b.dataset.mode as 'now' };
        this.#render();
        r.querySelector<HTMLElement>(`[data-mode="${b.dataset.mode}"]`)?.focus();
      });
    r.querySelector<HTMLInputElement>('.when input')?.addEventListener('change', (e) => {
      const v = (e.target as HTMLInputElement).value.slice(0, 16);
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) this.#time = { ...this.#time, at: v };
    });
    r.querySelector('.who')?.addEventListener('click', () => {
      this.#groupOpen = !this.#groupOpen;
      this.#render();
      r.querySelector<HTMLElement>(this.#groupOpen ? '.group select' : '.who')?.focus();
    });
    const at = (el: Element, k: string) => Number((el as HTMLElement).dataset[k]);
    for (const sel of r.querySelectorAll<HTMLSelectElement>('[data-kind]'))
      sel.addEventListener('change', () => {
        const kind = sel.value as TravellerKind;
        const t = this.#group[at(sel, 'kind')]!;
        this.#group[at(sel, 'kind')] = { kind, card: CARDS[kind].includes(t.card) ? t.card : 'none' };
        this.#groupChanged();
        r.querySelector<HTMLElement>(`[data-kind="${sel.dataset.kind}"]`)?.focus();
      });
    for (const sel of r.querySelectorAll<HTMLSelectElement>('[data-card]'))
      sel.addEventListener('change', () => {
        const i = at(sel, 'card');
        this.#group[i] = { ...this.#group[i]!, card: sel.value as Card };
        this.#groupChanged();
        r.querySelector<HTMLElement>(`[data-card="${i}"]`)?.focus();
      });
    for (const b of r.querySelectorAll<HTMLButtonElement>('[data-remove]'))
      b.addEventListener('click', () => {
        this.#group.splice(at(b, 'remove'), 1);
        this.#groupChanged();
        r.querySelector<HTMLElement>('[data-add], .group select')?.focus();
      });
    r.querySelector('[data-add]')?.addEventListener('click', () => {
      const last = this.#group[this.#group.length - 1];
      this.#group.push({ kind: last?.kind === 'child' ? 'child' : 'adult', card: last?.kind !== 'infant' && last ? last.card : 'none' });
      this.#groupChanged();
      r.querySelector<HTMLElement>(`[data-kind="${this.#group.length - 1}"]`)?.focus();
    });
    r.querySelector('[data-done]')?.addEventListener('click', () => {
      this.#groupOpen = false;
      this.#render();
      r.querySelector<HTMLElement>('.who')?.focus();
    });
    for (const b of r.querySelectorAll<HTMLButtonElement>('[data-chip]'))
      b.addEventListener('click', () => {
        this.#to = this.#chips[Number(b.dataset.chip)] ?? null;
        this.#status = { kind: 'idle' };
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
      list.querySelector(`#${id}-o${active}`)?.scrollIntoView({ block: 'nearest' });
    };
    const choose = (p: Place) => {
      if (id === 'from') this.#from = p;
      else this.#to = p;
      input.value = [p.name, p.detail].filter(Boolean).join(', ');
      close();
      this.#status = { kind: 'idle' };
      this.#renderResults();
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
        } catch (e) {
          if (mine === ask) close();
          this.#reportError(e);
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
      } else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0 && found[active]) {
        if (e.key === 'Enter') e.preventDefault();
        choose(found[active]!);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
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
    const q = new URLSearchParams();
    if (this.#from) q.set('from', encodePlace(this.#from));
    if (this.#to) q.set('to', encodePlace(this.#to));
    if ((this.#from || this.#to) && this.#time.mode !== 'now') q.set('t', this.#time.at);
    if ((this.#from || this.#to) && this.#time.mode === 'arrive') q.set('arr', '1');
    const o = this.#options();
    if (o && (this.#from || this.#to)) q.set('o', o);
    const hash = q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~').replace(/%3A/g, ':');
    return `${this.#base}/paths/${this.#lang}/${hash ? `#${hash}` : ''}`;
  }

  /** The planner's option word from the settings (@pareto/paths/options). */
  #options(): string {
    const s = this.#s;
    const parts: string[] = [];
    if (s.maxChanges !== '') parts.push(`c${s.maxChanges}`);
    if (s.stepFree) parts.push('stepfree');
    const used = new Set(s.modes.split(',').map((m) => m.trim()));
    for (const m of ['rail', 'tram', 'bus', 'boat', 'cable']) if (!used.has(m)) parts.push(`no-${m}`);
    return parts.join('.');
  }

  #event(name: string, detail: unknown, cancelable = false) {
    return this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, cancelable, detail }));
  }

  /** A refusal is said once in the console, for whoever installs the widget. */
  #reportError(e: unknown) {
    const status = e instanceof ApiError ? e.status : 0;
    this.#event('paths-error', { status });
    if (status === 403) console.warn('[paths-planner] The Paths server refused this site: check the key attribute and that the server lists this page’s address for it.');
    if (status === 429) console.warn('[paths-planner] This site’s requests are over the server’s limit for now.');
  }

  // --- Searching ------------------------------------------------------------------------------------

  async #search() {
    const s = this.#s;
    if (!this.#from || !this.#to) {
      this.#root.querySelector<HTMLInputElement>(this.#from ? '#to' : '#from')?.focus();
      return;
    }
    const at = this.#time.mode === 'now' ? undefined : this.#time.at;
    this.#event('paths-search', { from: this.#from, to: this.#to, at, arrive: this.#time.mode === 'arrive' });
    if (s.results === 'planner') {
      const url = this.#plannerUrl();
      if (this.#event('paths-open', { url }, true)) window.open(url, s.target, 'noopener');
      return;
    }
    const mine = ++this.#seq;
    this.#status = { kind: 'busy' };
    this.#open = null;
    this.#prices = {};
    this.#fares = { full: {}, half: {} };
    this.#renderResults();
    try {
      const a = await (await this.#provider()).trips({ from: this.#from, to: this.#to, at, arrive: this.#time.mode === 'arrive', options: this.#options(), lang: this.#lang, n: s.maxResults });
      if (mine !== this.#seq) return;
      this.#status = { kind: 'done', trips: a.trips, now: a.now };
      this.#event('paths-results', { count: a.trips.length });
      this.#renderResults();
      void this.#loadPrices(a.trips);
    } catch (e) {
      if (mine !== this.#seq) return;
      this.#status = { kind: 'error', status: e instanceof ApiError ? e.status : 0 };
      this.#reportError(e);
      this.#renderResults();
    }
  }

  /**
   * Prices come a second or two after the trips (the fare service is slow): the trips do not wait.
   * The fare service is asked only for the fares the group needs (full, half or both), once per
   * search; a change of travellers reprices from what is already known.
   */
  async #loadPrices(trips: Trip[]) {
    if (this.#s.prices === 'off' || !trips.length) return;
    const mine = this.#seq;
    const need = needs(this.#group);
    const missing = (fares: Record<string, Price>) => trips.some((t) => !(t.id in fares));
    const ask = async (half: boolean) => {
      const which = half ? 'half' : 'full';
      if (!missing(this.#fares[which]) || this.#asked.has(`${mine}:${which}`)) return;
      this.#asked.add(`${mine}:${which}`);
      try {
        const p = await (await this.#provider()).prices(trips, half);
        if (mine !== this.#seq) return;
        this.#fares[which] = { ...this.#fares[which], ...p };
      } catch {
        /* no prices: the trips stand without */
      }
    };
    await Promise.all([need.full ? ask(false) : null, need.half ? ask(true) : null]);
    if (mine !== this.#seq) return;
    this.#groupPrices();
    this.#renderResults();
  }
  #asked = new Set<string>();

  /** The group's price of each trip, from the full and half fares known so far. */
  #groupPrices() {
    const out: Record<string, Price> = {};
    if (this.#s.prices !== 'off' && this.#status.kind === 'done')
      for (const t of this.#status.trips) {
        const p = groupPrice(this.#group, this.#fares.full[t.id], this.#fares.half[t.id]);
        if (p && (this.#fares.full[t.id] || this.#fares.half[t.id] || p.chf === 0)) out[t.id] = p;
      }
    this.#prices = out;
  }

  /** "2 adults, 1 child, 1 under 6". */
  #who() {
    const w = this.#w;
    const c = counts(this.#group);
    const part = (n: number, one: string, many: string) => (n ? [n === 1 ? one : fill(many, { n })] : []);
    return [...part(c.adult, w.adult1, w.adultN), ...part(c.child, w.child1, w.childN), ...part(c.infant, w.infant1, w.infantN)].join(', ');
  }

  #groupHtml() {
    const w = this.#w;
    const kindWord = (k: TravellerKind) => w[`kind_${k}` as const];
    const cardWord = (c: Card) => w[`card_${c}` as const];
    const rows = this.#group
      .map(
        (t, i) => `<li>
        <select data-kind="${i}" aria-label="${esc(w.travellers)} ${i + 1}">${KINDS.map((k) => `<option value="${k}" ${k === t.kind ? 'selected' : ''}>${esc(kindWord(k))}</option>`).join('')}</select>
        ${CARDS[t.kind].length > 1 ? `<select data-card="${i}" aria-label="${esc(kindWord(t.kind))} ${i + 1}">${CARDS[t.kind].map((c) => `<option value="${c}" ${c === t.card ? 'selected' : ''}>${esc(cardWord(c))}</option>`).join('')}</select>` : '<span></span>'}
        ${this.#group.length > 1 ? `<button type="button" class="ghost x" data-remove="${i}" aria-label="${esc(w.removeTraveller)} ${i + 1}" title="${esc(w.removeTraveller)}">×</button>` : '<span></span>'}
      </li>`,
      )
      .join('');
    return `<div class="group" id="who-panel" role="group" aria-label="${esc(w.travellers)}">
      <ol>${rows}</ol>
      <div class="group-foot">
        ${this.#group.length < MAX_TRAVELLERS ? `<button type="button" class="ghost" data-add>+ ${esc(w.addTraveller)}</button>` : '<span></span>'}
        <button type="button" class="ghost" data-done>${esc(w.done)}</button>
      </div>
    </div>`;
  }

  /** After a change of travellers: the attribute is left alone, prices follow, and the host hears of it. */
  #groupChanged() {
    this.#groupPrices();
    this.#render();
    this.#event('paths-travellers', { travellers: this.#group.map((t) => ({ ...t })), text: encodeTravellers(this.#group) });
    if (this.#status.kind === 'done') void this.#loadPrices(this.#status.trips);
  }

  #renderResults() {
    const out = this.#root.querySelector<HTMLElement>('.out');
    if (!out) return;
    const w = this.#w;
    const st = this.#status;
    const focused = (this.#root.activeElement as HTMLElement | null)?.dataset?.trip;
    if (st.kind === 'idle') out.innerHTML = '';
    else if (st.kind === 'busy') out.innerHTML = `<div class="status" role="status"><span class="spin"></span>${esc(w.searching)}</div>`;
    else if (st.kind === 'error') out.innerHTML = `<div class="status err" role="alert">${esc(st.status === 403 ? w.refused : w.error)} ${st.status === 403 ? '' : `<button type="button" class="ghost" data-retry>${esc(w.retry)}</button>`}</div>`;
    else if (!st.trips.length) out.innerHTML = `<div class="status" role="status">${esc(w.none)} <a class="more" href="${esc(this.#plannerUrl())}" target="${this.#s.target}" rel="noopener" data-more>${esc(w.more)} →</a></div>`;
    else
      out.innerHTML = `<ul class="trips" part="results">${st.trips.map((t) => this.#tripHtml(t, st.now)).join('')}</ul>
        <div class="after">${this.#s.prices !== 'off' && Object.keys(this.#prices).length ? `<span class="fare-note">${esc(fill(w.priceNote, { who: this.#who() }))}</span>` : '<span></span>'}<a class="more" href="${esc(this.#plannerUrl())}" target="${this.#s.target}" rel="noopener" data-more>${esc(w.more)} →</a></div>`;
    applyStyles(out);
    out.querySelector('[data-retry]')?.addEventListener('click', () => void this.#search());
    out.querySelector('[data-more]')?.addEventListener('click', (e) => {
      if (!this.#event('paths-open', { url: (e.currentTarget as HTMLAnchorElement).href }, true)) e.preventDefault();
    });
    for (const b of out.querySelectorAll<HTMLButtonElement>('[data-trip]'))
      b.addEventListener('click', () => {
        const id = b.dataset.trip!;
        this.#open = this.#open === id ? null : id;
        const trip = st.kind === 'done' ? st.trips.find((t) => t.id === id) : undefined;
        if (trip && this.#open) this.#event('paths-select', { trip });
        this.#renderResults();
      });
    for (const b of out.querySelectorAll<HTMLButtonElement>('[data-book]'))
      b.addEventListener('click', () => {
        const trip = st.kind === 'done' ? st.trips.find((t) => t.id === b.dataset.book) : undefined;
        if (!trip) return;
        const url = bookingUrl(this.#s.bookUrl, trip, this.#lang, this.#group) ?? '';
        if (this.#event('paths-book', { trip, url, price: this.#prices[trip.id] ?? null, travellers: this.#group.map((t) => ({ ...t })) }, true) && url) window.open(url, this.#s.target, 'noopener');
      });
    if (focused) out.querySelector<HTMLElement>(`[data-trip="${CSS_ESCAPE(focused)}"]`)?.focus();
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
    if (l.mode === 'walk') return `<span class="badge walk" title="${esc(fill(this.#w.walk, { n: l.durationMin }))}">${ICON.walk}${l.durationMin}′</span>`;
    if (l.mode === 'bike' || l.mode === 'ebike' || l.mode === 'sharedBike') return `<span class="badge walk">${ICON.bike}${l.durationMin}′</span>`;
    if (l.mode === 'car') return `<span class="badge walk">${ICON.car}${l.durationMin}′</span>`;
    const cls = l.mode === 'rail' ? 'rail' : l.mode === 'bus' ? 'bus' : '';
    return `<span class="badge ${cls}${l.cancelled ? ' gone' : ''}">${esc(l.line?.name || l.line?.category || l.mode)}</span>`;
  }

  /** "08:09" with its delay: "+3" when the vehicle runs late. */
  #time2(at: string, scheduled: string | undefined) {
    const late = scheduled ? minutes(at, scheduled) : 0;
    return late > 0 ? `${hm(scheduled!)}<span class="late">${esc(fill(this.#w.delayed, { n: late }))}</span>` : hm(at);
  }

  #tripHtml(t: Trip, now: string) {
    const w = this.#w;
    const open = this.#open === t.id;
    const rides = t.legs.filter((l) => !STREET.has(l.mode));
    const first = rides[0] ?? t.legs[0]!;
    const changes = t.changes === 0 ? w.changes0 : t.changes === 1 ? w.changes1 : fill(w.changesN, { n: t.changes });
    const cancelled = t.legs.some((l) => l.cancelled);
    const notices = [...new Map(t.legs.flatMap((l) => l.notices ?? []).map((n) => [n.title, n])).values()];
    const price = this.#prices[t.id];
    const soon = minutes(first.departure, now);
    const canBook = !!this.#s.bookUrl && rides.length > 0 && !cancelled;
    const lastLeg = t.legs[t.legs.length - 1]!;
    const legs = t.legs
      .map((l, i) => {
        const street = STREET.has(l.mode);
        const color = RIDE_COLOR[l.mode];
        const what = street
          ? l.mode === 'walk'
            ? fill(w.walk, { n: l.durationMin })
            : `${l.durationMin} ${w.min}${l.parking ? ` · P+Rail ${esc(l.parking.name)}` : ''}`
          : `${esc(l.line?.name ?? '')}${l.headsign || l.line?.headsign ? ` → ${esc(l.headsign ?? l.line?.headsign ?? '')}` : ''}${l.line?.operator ? ` · ${esc(l.line.operator)}` : ''}`;
        const platform = !street && l.from.platform ? ` · <span class="${l.from.platformChanged ? 'changed' : ''}">${esc(fill(w.platform, { p: l.from.platform }))}</span>` : '';
        const legNotes = (l.notices ?? []).map((n) => `<p class="notice">${ICON.warn}${safeUrl(n.url) ? `<a href="${esc(n.url!)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : esc(n.title)}</p>`).join('');
        const rail = `<span class="rail-l ${street ? 'walk' : ''}" data-style="${color ? `--c:${color}` : ''}"></span>`;
        return `<li class="leg${l.cancelled ? ' gone' : ''}"><time>${this.#time2(l.departure, l.scheduledDeparture)}</time>${rail}<div><b>${esc(l.from.name)}</b>${platform}<p>${what}${l.cancelled ? ` · <strong class="warn">${esc(w.cancelled)}</strong>` : ''}</p>${legNotes}</div></li>${
          i === t.legs.length - 1 ? `<li class="leg end"><time>${this.#time2(l.arrival, l.scheduledArrival)}</time>${rail}<div><b>${esc(l.to.name)}</b>${!street && l.to.platform ? ` · ${esc(fill(w.platform, { p: l.to.platform }))}` : ''}</div></li>` : ''
        }`;
      })
      .join('');
    const summary = `${hm(t.departure)}–${hm(t.arrival)}, ${this.#dur(t.durationMin)}, ${changes}${price ? `, CHF ${price.chf.toFixed(2)}` : ''}`;
    return `<li class="trip${cancelled ? ' is-gone' : ''}" part="trip" ${open ? 'data-open' : ''}>
      <button type="button" class="head" data-trip="${esc(t.id)}" aria-expanded="${open}" aria-label="${esc(summary)}">
        <span class="times">${this.#time2(t.departure, first === t.legs[0] ? first.scheduledDeparture : undefined)} – ${this.#time2(t.arrival, lastLeg.scheduledArrival)}</span>
        <span class="dur">${this.#dur(t.durationMin)}</span>
        <span class="meta">${t.legs.map((l) => this.#badge(l)).join('<span class="sep">›</span>')}<span class="sep">·</span>${esc(changes)}${
          soon >= 0 && soon <= 30 && this.#time.mode === 'now' ? `<span class="sep">·</span><span class="soon">${esc(fill(w.leaves, { n: soon }))}</span>` : ''
        }${cancelled ? `<span class="sep">·</span><strong class="warn">${esc(w.cancelled)}</strong>` : notices.length ? `<span class="sep">·</span><span class="warn" title="${esc(notices.map((n) => n.title).join(' · '))}">${ICON.warn}${esc(w.notice)}</span>` : ''}</span>
        ${price ? `<span class="price">${esc(fill(w.priceFrom, { p: `CHF ${price.chf.toFixed(2)}` }))}</span>` : ''}
      </button>
      ${open ? `<ol class="legs">${legs}</ol>` : ''}
      ${open && canBook ? `<div class="actions"><button type="button" class="go" data-book="${esc(t.id)}">${esc(w.book)}${price ? ` · CHF ${price.chf.toFixed(2)}${this.#group.length > 1 ? ` ${esc(fill(w.forGroup, { n: this.#group.length }))}` : ''}` : ''}</button></div>` : ''}
    </li>`;
  }

  // --- The map, loaded only when shown ---------------------------------------------------------------

  #dropMap() {
    this.#map?.destroy();
    this.#map = null;
    this.#mapEl = null;
    this.#viewKey = '';
  }

  async #setupMap() {
    const holder = this.#root.querySelector<HTMLElement>('.map .ml');
    if (!holder) return this.#dropMap();
    // Keep the same map across renders: move its element into the new holder.
    if (this.#mapEl) {
      holder.replaceWith(this.#mapEl);
      this.#map?.resize();
      this.#view();
      return;
    }
    this.#mapEl = holder;
    try {
      const { createMap } = await import('./map.js');
      const sample = this.#s.demo ? await import('./demo.js') : null;
      if (this.#mapEl !== holder) return;
      const map = await createMap(holder, this.#root, {
        libraries: [PathsPlanner.mapLibrary, `${this.#base}/embed/vendor/maplibre-gl`, 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl'].filter(Boolean),
        sample: sample ? { lines: sample.DEMO_LINES, stops: Object.values(sample.DEMO_STOPS) } : null,
        base: this.#base,
        dark: this.#isDark(),
        attribution: this.#s.demo ? this.#w.sample : '© OpenStreetMap · OpenFreeMap · opentransportdata.swiss',
      });
      if (this.#mapEl !== holder) return map.destroy();
      this.#map = map;
      this.#viewKey = '';
      this.#view();
      this.#renderResults();
    } catch {
      // No map library (blocked by the page's rules, offline): the widget goes on without a map.
      this.#mapFailed = true;
      this.#dropMap();
      this.#render();
    }
  }

  /** Moves the map only when its centre, zoom or the destination changed. */
  #view() {
    const key = [this.#s.center, this.#s.zoom, this.#to?.lat, this.#to?.lon].join('|');
    if (!this.#map || key === this.#viewKey) return;
    this.#viewKey = key;
    this.#map.setView(this.#s, this.#to);
  }
}

const CSS_ESCAPE = (s: string) => (globalThis.CSS?.escape ? globalThis.CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));
