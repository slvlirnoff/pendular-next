/**
 * The configurator: every setting of <paths-planner> as a control (built from FIELDS), the
 * widget itself in a host page at three widths, the code to paste, and the events the host page
 * would receive. Served by a Paths server, the preview runs on its timetable; anywhere else (a
 * copy of the page, an artifact) on the sample timetable, which needs no server.
 */
import '../src/index.js';
import { changedAttributes, DEFAULTS, FIELDS, kebab, PALETTES, type Field, type Settings } from '../src/config.js';
import { DEMO_PLACES, DEMO_STOPS } from '../src/demo.js';
import { liveProvider } from '../src/api.js';
import { demoProvider } from '../src/demo.js';
import { decodePlace, encodePlace, hm } from '../src/places.js';
import type { Place, Provider } from '../src/types.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Whether this page is served by a Paths server (its API answers): then the preview is live. */
let live = false;
let sample = true;
const scriptUrl = () => (live ? `${location.origin}/embed/paths-embed.js` : 'https://paths.example.ch/embed/paths-embed.js');
const provider = (): Provider => (state.demo ? demoProvider : liveProvider(location.origin, ''));
const PLAZA = 'https://plaza.example.ch/basket/new?payload={payload}&lang={lang}';
/** Places of the presets by position only: a stop id of the sample means nothing to a real timetable. */
const enc = (p: Place) => encodePlace({ name: p.name, ...(p.detail ? { detail: p.detail } : {}), lat: p.lat, lon: p.lon, kind: p.kind === 'stop' ? 'place' : p.kind });
const place = (name: string) => [...Object.values(DEMO_STOPS), ...DEMO_PLACES].find((p) => p.name === name)!;
const HOTEL = enc(place('Hotel Gletschblick'));


interface Preset {
  id: string;
  name: string;
  note: string;
  ground: string;
  values: Partial<Settings>;
}

const PRESETS: Preset[] = [
  { id: 'default', name: 'Paths', note: 'The defaults', ground: 'plain', values: {} },
  {
    id: 'hotel',
    name: 'Hotel',
    note: 'Fixed destination, arrive for check-in',
    ground: 'warm',
    values: { palette: 'lakeside', accent: '#7c4a2d', radius: 'round', layout: 'panel', heading: 'Getting to Hotel Gletschblick', to: HOTEL, toLocked: true, time: 'arrive', at: '15:00', travellers: 'adult:half,adult:half', bookUrl: PLAZA, from: enc(place('Zürich HB')), autoSearch: true },
  },
  {
    id: 'tourism',
    name: 'Tourism office',
    note: 'Trips beside a map, trailheads as chips',
    ground: 'cool',
    values: {
      palette: 'glacier',
      layout: 'split',
      map: 'side',
      center: '46.615,8.57',
      zoom: 10.5,
      heading: 'Around the valley without a car',
      suggest: ['Gemsstock cable car', 'Göscheneralp', 'Furka car train', 'Pesciüm cable car'].map((n) => enc(place(n))).join(';'),
      from: enc(place('Andermatt')),
      bookUrl: PLAZA,
    },
  },
  {
    id: 'transit',
    name: 'Bus operator',
    note: 'One line in a dark hero, opens Paths',
    ground: 'dark',
    values: { theme: 'dark', palette: 'graphite', accent: '#ffd400', radius: 'sharp', layout: 'bar', results: 'planner', branding: false },
  },
  {
    id: 'event',
    name: 'Ski day',
    note: 'Map on top, leave early',
    ground: 'plain',
    values: { palette: 'forest', layout: 'panel', map: 'top', zoom: 11, to: enc(place('Oberalp ski area')), from: enc(place('Luzern')), time: 'depart', at: '07:00', heading: 'Ski day at Oberalp', maxResults: 2, travellers: 'adult:half,adult,child:junior,child', bookUrl: PLAZA },
  },
];

const WIDTHS = [
  { id: 'desktop', label: 'Desktop', w: 1120 },
  { id: 'tablet', label: 'Tablet', w: 768 },
  { id: 'phone', label: 'Phone', w: 380 },
];
const GROUNDS = [
  { id: 'plain', label: 'White page' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'dark', label: 'Dark page' },
];

const KEY = 'paths-configurator-v1';
let state: Settings = { ...DEFAULTS, demo: true };
let useSample = false;
let width = 'desktop';
let ground = 'plain';
let preset = 'default';
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { state: Settings; width: string; ground: string; preset: string } | null;
  if (saved) ({ state, width, ground, preset } = { ...saved, state: { ...DEFAULTS, ...saved.state, demo: true } });
  if (saved) useSample = !!(saved as { useSample?: boolean }).useSample;
} catch {
  /* no storage: start fresh */
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ state, width, ground, preset, useSample }));
  } catch {
    /* ignore */
  }
};

const el = document.createElement('paths-planner');
$('slot').appendChild(el);

// --- Controls --------------------------------------------------------------------------------------

const HIDDEN = new Set<keyof Settings>(['demo', 'api']);
const visible = (f: Field) => {
  if (!f.when) return true;
  const v = state[f.when.key];
  if (f.when.is) return f.when.is.includes(v);
  if (f.when.not) return !f.when.not.includes(v);
  return true;
};

function control(f: Field): string {
  const id = `f-${f.key}`;
  const v = state[f.key];
  const help = f.help ? `<small>${esc(f.help)}</small>` : '';
  if (f.key === 'from' || f.key === 'to') {
    const p = decodePlace(String(v));
    return `<div class="row"><label for="${id}">${esc(f.label)}</label>
      ${p ? `<div class="picked"><span>${esc([p.name, p.detail].filter(Boolean).join(', '))}</span><button type="button" class="btn ghost tiny" data-clear="${f.key}">Clear</button></div>` : ''}
      <div class="find"><input type="search" id="${id}" data-find="${f.key}" placeholder="${p ? 'Change: type a place' : 'Empty: the visitor types it'}" autocomplete="off"><ul class="found" data-for="${f.key}"></ul></div>
      ${f.key === 'from' ? `<small>Search ${state.demo ? 'the sample timetable’s places' : 'stops, addresses and places'}; the code holds it as Paths writes a place in its address.</small>` : ''}</div>`;
  }
  if (f.key === 'suggest') {
    const list = String(v).split(';').filter(Boolean).map((x) => decodePlace(x)).filter((x): x is Place => !!x);
    return `<div class="row"><label for="${id}">${esc(f.label)}</label>
      ${list.length ? `<div class="chips">${list.map((x, i) => `<span class="chip">${esc(x.name)}<button type="button" data-unsuggest="${i}" aria-label="Remove ${esc(x.name)}">×</button></span>`).join('')}</div>` : ''}
      <div class="find"><input type="search" id="${id}" data-find="suggest" placeholder="Add a place" autocomplete="off"><ul class="found" data-for="suggest"></ul></div>${help}</div>`;
  }
  if (f.key === 'modes') {
    const on = new Set(String(v).split(','));
    return `<fieldset class="row"><legend>${esc(f.label)}</legend><div class="checks">${['rail', 'bus', 'tram', 'boat', 'cable'].map((m) => `<label><input type="checkbox" data-mode="${m}" ${on.has(m) ? 'checked' : ''}> ${m}</label>`).join('')}</div></fieldset>`;
  }
  switch (f.kind) {
    case 'bool':
      return `<label class="row toggle" for="${id}"><input type="checkbox" id="${id}" data-k="${f.key}" ${v ? 'checked' : ''}><span>${esc(f.label)}</span>${help}</label>`;
    case 'enum':
      if (f.choices!.length <= 4)
        return `<div class="row"><span>${esc(f.label)}</span><div class="seg" role="group" aria-label="${esc(f.label)}">${f.choices!.map((c) => `<button type="button" data-k="${f.key}" data-v="${esc(c)}" aria-pressed="${v === c}">${esc(c || 'any')}</button>`).join('')}</div>${help}</div>`;
      if (f.key === 'palette')
        return `<div class="row"><span>${esc(f.label)}</span><div class="swatches">${f.choices!.map((c) => {
          const p = PALETTES[c]!;
          return `<button type="button" class="sw" data-k="palette" data-v="${c}" aria-pressed="${v === c}" title="${c}"><i style="background:${p.accent}"></i><i style="background:${p.light.alt}"></i><i style="background:${p.dark.bg}"></i><em>${c}</em></button>`;
        }).join('')}</div></div>`;
      return `<label class="row" for="${id}"><span>${esc(f.label)}</span><select id="${id}" data-k="${f.key}">${f.choices!.map((c) => `<option ${v === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>${help}</label>`;
    case 'color': {
      const brand = ['#1d4ed8', '#c8102e', '#7c4a2d', '#0f766e', '#6d28d9', '#ffd400', '#111827'];
      return `<div class="row"><label for="${id}">${esc(f.label)}</label><div class="color">
        <input type="color" id="${id}" data-k="accent" value="${esc(String(v) || PALETTES[state.palette]!.accent)}">
        <input type="text" data-k="accent" value="${esc(String(v))}" placeholder="${esc(PALETTES[state.palette]!.accent)}" aria-label="Brand colour, hex" spellcheck="false">
        ${brand.map((c) => `<button type="button" class="dot" data-k="accent" data-v="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}
        <button type="button" class="btn ghost tiny" data-k="accent" data-v="">Palette’s</button></div>${help}</div>`;
    }
    case 'number':
      return `<label class="row" for="${id}"><span>${esc(f.label)} <output>${esc(String(v))}</output></span><input type="range" id="${id}" data-k="${f.key}" min="${f.min}" max="${f.max}" step="${f.key === 'zoom' ? 0.5 : 1}" value="${esc(String(v))}">${help}</label>`;
    default:
      return `<label class="row" for="${id}"><span>${esc(f.label)}</span><input type="text" id="${id}" data-k="${f.key}" value="${esc(String(v))}" spellcheck="false">${help}</label>`;
  }
}

const GROUP_NOTE: Record<string, string> = {
  Look: '',
  Layout: '',
  get Map() {
    return state.demo ? 'The sample map has no base map; on a Paths server the widget draws Paths’ own map.' : '';
  },
  Search: '',
  Results: '',
};
let openGroups = new Set(['Look', 'Layout', 'Map', 'Search']);

function renderControls() {
  const groups = [...new Set(FIELDS.map((f) => f.group))];
  $('groups').innerHTML = groups
    .map(
      (g) => `<details class="group" data-g="${g}" ${openGroups.has(g) ? 'open' : ''}><summary>${g}</summary>${GROUP_NOTE[g] ? `<p class="gnote">${GROUP_NOTE[g]}</p>` : ''}
      ${FIELDS.filter((f) => f.group === g && !HIDDEN.has(f.key) && visible(f)).map(control).join('')}</details>`,
    )
    .join('');
  $('presets').innerHTML = PRESETS.map((p) => `<button type="button" class="preset" data-preset="${p.id}" aria-pressed="${preset === p.id}"><b>${p.name}</b><small>${p.note}</small></button>`).join('');
}

function set<K extends keyof Settings>(k: K, v: Settings[K]) {
  state = { ...state, [k]: v };
  preset = '';
  update();
}

$('groups').addEventListener('toggle', (e) => {
  const d = e.target as HTMLDetailsElement;
  if (d.open) openGroups.add(d.dataset.g!);
  else openGroups.delete(d.dataset.g!);
}, true);

// --- Places: searched in the preview's own timetable ----------------------------------------------

let findTimer = 0;
let found: Place[] = [];
function find(input: HTMLInputElement) {
  clearTimeout(findTimer);
  const list = input.parentElement!.querySelector<HTMLUListElement>('.found')!;
  const text = input.value.trim();
  if (text.length < 2) return void (list.innerHTML = '');
  findTimer = window.setTimeout(async () => {
    try {
      found = await provider().places(text, 'en');
    } catch {
      found = [];
    }
    list.innerHTML = found.length
      ? found.map((p, i) => `<li><button type="button" data-pick="${i}" data-target="${input.dataset.find}">${esc(p.name)}${p.detail ? ` <small>${esc(p.detail)}</small>` : ''}</button></li>`).join('')
      : '<li class="none">No place found</li>';
  }, 180);
}
$('groups').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const pick = t.closest<HTMLButtonElement>('[data-pick]');
  if (pick) {
    const p = found[Number(pick.dataset.pick)];
    if (!p) return;
    const k = pick.dataset.target as 'from' | 'to' | 'suggest';
    const code = encodePlace(p);
    return set(k, (k === 'suggest' ? [...state.suggest.split(';').filter(Boolean), code].join(';') : code) as never);
  }
  const clear = t.closest<HTMLButtonElement>('[data-clear]');
  if (clear) return set(clear.dataset.clear as 'from' | 'to', '' as never);
  const un = t.closest<HTMLButtonElement>('[data-unsuggest]');
  if (un) return set('suggest', state.suggest.split(';').filter(Boolean).filter((_, i) => i !== Number(un.dataset.unsuggest)).join(';'));
});

$('groups').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-k]');
  if (!b) return;
  set(b.dataset.k as keyof Settings, b.dataset.v as never);
});
$('groups').addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.find) return find(t);
  if (t.dataset.mode !== undefined) {
    const sel = [...$('groups').querySelectorAll<HTMLInputElement>('input[data-mode]:checked')].map((i) => i.dataset.mode!);
    return set('modes', sel.join(','));
  }
  const k = t.dataset.k as keyof Settings | undefined;
  if (!k) return;
  const f = FIELDS.find((x) => x.key === k)!;
  if (f.kind === 'bool') return set(k, t.checked as never);
  if (f.kind === 'number') {
    const out = t.parentElement?.querySelector('output');
    if (out) out.textContent = t.value;
    state = { ...state, [k]: Number(t.value) };
    preset = '';
    return update(false);
  }
  if (f.kind === 'color' && t.type === 'text' && t.value && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(t.value)) return;
  if (t.type === 'text') {
    state = { ...state, [k]: t.value };
    preset = '';
    return update(false);
  }
  set(k, t.value as never);
});
$('groups').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if ((t.type === 'text' || t.type === 'range') && !t.dataset.find) renderControls();
});

$('presets').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]');
  if (!b) return;
  const p = PRESETS.find((x) => x.id === b.dataset.preset)!;
  state = { ...DEFAULTS, ...p.values, demo: sample, key: state.key };
  preset = p.id;
  ground = p.ground;
  update();
});
$('reset').addEventListener('click', () => {
  state = { ...DEFAULTS, demo: sample };
  preset = 'default';
  update();
});

// --- Preview ---------------------------------------------------------------------------------------

$('widths').innerHTML = WIDTHS.map((w) => `<button type="button" data-w="${w.id}">${w.label}</button>`).join('');
$('grounds').innerHTML = GROUNDS.map((g) => `<button type="button" data-ground="${g.id}">${g.label}</button>`).join('');
$('widths').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-w]');
  if (b) {
    width = b.dataset.w!;
    update(false);
  }
});
$('grounds').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ground]');
  if (b) {
    ground = b.dataset.ground!;
    update(false);
  }
});

function applyToElement() {
  for (const f of FIELDS) el.removeAttribute(kebab(f.key));
  for (const [k, v] of changedAttributes(state)) el.setAttribute(k, v);
}

function snippet(): string {
  const attrs = changedAttributes(state).filter(([k]) => k !== 'demo');
  if (!state.key) attrs.unshift(['key', 'YOUR-SITE-KEY']);
  const lines = attrs.map(([k, v]) => (v === '' ? `  ${k}` : `  ${k}="${v.replace(/"/g, '&quot;')}"`));
  return `<script type="module" src="${scriptUrl()}"></script>\n\n<paths-planner${lines.length ? `\n${lines.join('\n')}\n` : ''}></paths-planner>`;
}

function highlight(code: string) {
  return esc(code)
    .replace(/(&lt;\/?)([a-z-]+)/g, '$1<span class="t">$2</span>')
    .replace(/^ {2}([a-z-]+)/gm, '  <span class="a">$1</span>')
    .replace(/(=)(&quot;.*?&quot;)/g, '$1<span class="s">$2</span>');
}

function update(controls = true) {
  if (controls) renderControls();
  applyToElement();
  for (const b of $('widths').querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String(b.dataset.w === width));
  for (const b of $('grounds').querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String(b.dataset.ground === ground));
  const w = WIDTHS.find((x) => x.id === width)!;
  $('frame').style.setProperty('--fw', `${w.w}px`);
  $('frame').dataset.w = width;
  $('host').dataset.ground = ground;
  $('size').textContent = `${w.w} px wide`;
  $('snippet').innerHTML = highlight(snippet());
  $('weight').textContent = state.map !== 'off' || state.layout === 'split' ? 'about 21 KB gzipped, and the map library (about 210 KB) when the map shows' : 'about 21 KB gzipped, no other file';
  save();
}

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(snippet());
    $('copy').textContent = 'Copied';
  } catch {
    const r = document.createRange();
    r.selectNodeContents($('snippet'));
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
    $('copy').textContent = 'Selected: press Ctrl+C';
  }
  setTimeout(() => ($('copy').textContent = 'Copy'), 1800);
});

// --- Events ----------------------------------------------------------------------------------------

const log = $('log');
const say = (name: string, text: string) => {
  log.querySelector('.empty')?.remove();
  const li = document.createElement('li');
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  li.innerHTML = `<code>${esc(name)}</code><span>${esc(text)}</span><time>${time}</time>`;
  log.prepend(li);
  while (log.children.length > 8) log.lastElementChild?.remove();
};
$('clear').addEventListener('click', () => (log.innerHTML = '<li class="empty">Search, open a trip or press Book in the preview.</li>'));

type Detail = { from?: Place; to?: Place; at?: string; arrive?: boolean; count?: number; trip?: { departure: string; arrival: string; legs: { mode: string; line?: { name: string } }[] }; url?: string };
const legsOf = (t: NonNullable<Detail['trip']>) => t.legs.filter((l) => l.mode !== 'walk').map((l) => l.line?.name ?? l.mode).join(' + ');
el.addEventListener('paths-search', (e) => {
  const d = (e as CustomEvent<Detail>).detail;
  say('paths-search', `${d.from?.name} → ${d.to?.name}${d.at ? `, ${d.arrive ? 'arrive' : 'leave'} ${d.at.replace('T', ' ')}` : ', now'}`);
});
el.addEventListener('paths-results', (e) => say('paths-results', `${(e as CustomEvent<Detail>).detail.count} trips`));
el.addEventListener('paths-select', (e) => {
  const t = (e as CustomEvent<Detail>).detail.trip!;
  say('paths-select', `${hm(t.departure)}–${hm(t.arrival)} by ${legsOf(t)}`);
});
el.addEventListener('paths-book', (e) => {
  e.preventDefault();
  const d = (e as CustomEvent<Detail>).detail;
  say('paths-book', `${legsOf(d.trip!)} → ${d.url ? `${d.url.slice(0, 60)}…` : 'no shop set'} (held by the configurator; a real page opens the shop)`);
});
el.addEventListener('paths-travellers', (e) => say('paths-travellers', (e as CustomEvent<{ text: string }>).detail.text));
el.addEventListener('paths-open', (e) => {
  e.preventDefault();
  say('paths-open', `${(e as CustomEvent<Detail>).detail.url?.slice(0, 80)}… (held by the configurator)`);
});

el.addEventListener('paths-error', (e) => {
  const st = (e as CustomEvent<{ status: number }>).detail.status;
  say('paths-error', st === 403 ? '403: the server does not know this site and key' : st === 429 ? '429: over the request budget' : `${st || 'network'}: the server did not answer`);
});

// --- Live or sample ---------------------------------------------------------------------------------

function renderSource() {
  $('source').innerHTML = live
    ? `<button type="button" data-src="live" aria-pressed="${!sample}">Live timetable</button><button type="button" data-src="sample" aria-pressed="${sample}">Sample</button>`
    : '<span class="size">Sample timetable: open this page on a Paths server for the live one</span>';
}
$('source').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-src]');
  if (!b) return;
  useSample = b.dataset.src === 'sample';
  sample = useSample;
  state = { ...state, demo: sample };
  renderSource();
  update();
});

update();
renderSource();
fetch('/api/paths/places', { method: 'POST', body: new URLSearchParams({ q: 'Bern' }) })
  .then((r) => {
    if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) return;
    live = true;
    sample = useSample;
    state = { ...state, demo: sample };
    renderSource();
    update();
  })
  .catch(() => {});
