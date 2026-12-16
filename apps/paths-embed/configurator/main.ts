/**
 * The configurator: every setting of <paths-planner> as a control (built from FIELDS), the
 * widget itself in a host page at three widths, the code to paste, and the events the host page
 * would receive. The preview runs on the sample timetable, so it needs no Paths server.
 */
import '../src/index.js';
import { changedAttributes, DEFAULTS, FIELDS, kebab, PALETTES, type Field, type Settings } from '../src/config.js';
import { DEMO_PLACES, DEMO_STOPS } from '../src/demo.js';
import { encodePlace } from '../src/places.js';
import type { Place } from '../src/types.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const SCRIPT = 'https://paths.example.ch/embed/paths-embed.js';
const PLAZA = 'https://plaza.example.ch/basket?trip={payload}&lang={lang}';
const enc = (p: Place) => encodePlace(p);
const place = (name: string) => [...Object.values(DEMO_STOPS), ...DEMO_PLACES].find((p) => p.name === name)!;
const HOTEL = enc(place('Hotel Gletschblick'));

/** Places offered in the From and To menus (the sample timetable's). */
const PLACES: Place[] = [...Object.values(DEMO_STOPS), ...DEMO_PLACES].sort((a, b) => a.name.localeCompare(b.name));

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
    values: { palette: 'lakeside', accent: '#7c4a2d', radius: 'round', layout: 'panel', heading: 'Getting to Hotel Gletschblick', to: HOTEL, toLocked: true, time: 'arrive', at: '15:00', bookUrl: PLAZA, from: enc(place('Zürich HB')), autoSearch: true },
  },
  {
    id: 'tourism',
    name: 'Tourism office',
    note: 'Map with the on-demand zone, suggested places',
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
    values: { palette: 'forest', layout: 'panel', map: 'top', zoom: 11, to: enc(place('Oberalp ski area')), from: enc(place('Luzern')), time: 'depart', at: '07:00', heading: 'Ski day at Oberalp', maxResults: 2, bookUrl: PLAZA },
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
let width = 'desktop';
let ground = 'plain';
let preset = 'default';
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { state: Settings; width: string; ground: string; preset: string } | null;
  if (saved) ({ state, width, ground, preset } = { ...saved, state: { ...DEFAULTS, ...saved.state, demo: true } });
} catch {
  /* no storage: start fresh */
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ state, width, ground, preset }));
  } catch {
    /* ignore */
  }
};

const el = document.createElement('paths-planner');
$('slot').appendChild(el);

// --- Controls --------------------------------------------------------------------------------------

const HIDDEN = new Set<keyof Settings>(['demo', 'api', 'key']);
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
    const opts = PLACES.map((p) => `<option value="${esc(enc(p))}" ${enc(p) === v ? 'selected' : ''}>${esc(p.name)}${p.detail ? `, ${esc(p.detail)}` : ''}</option>`).join('');
    const custom = v && !PLACES.some((p) => enc(p) === v);
    return `<label class="row" for="${id}"><span>${esc(f.label)}</span>
      <select id="${id}" data-k="${f.key}"><option value="">The visitor types it</option>${opts}${custom ? `<option value="${esc(String(v))}" selected>${esc(String(v))}</option>` : ''}</select>
      ${f.key === 'from' ? '<small>Any place as Paths writes it in its address; here, the places of the sample.</small>' : ''}</label>`;
  }
  if (f.key === 'suggest') {
    const on = new Set(String(v).split(';').filter(Boolean));
    return `<fieldset class="row"><legend>${esc(f.label)}</legend><div class="checks">${DEMO_PLACES.concat(Object.values(DEMO_STOPS).filter((s) => ['Andermatt', 'Realp', 'Airolo', 'Göschenen'].includes(s.name)))
      .map((p) => `<label><input type="checkbox" data-suggest="${esc(enc(p))}" ${on.has(enc(p)) ? 'checked' : ''}> ${esc(p.name)}</label>`)
      .join('')}</div>${help}</fieldset>`;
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
  Map: 'The sample map has no base map; on a Paths server the widget draws Paths’ own map.',
  Search: '',
  Results: '',
};
let openGroups = new Set(['Look', 'Layout', 'Map', 'Search']);

function renderControls() {
  const groups = [...new Set(FIELDS.map((f) => f.group))].filter((g) => g !== 'Installation');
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

$('groups').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-k]');
  if (!b) return;
  set(b.dataset.k as keyof Settings, b.dataset.v as never);
});
$('groups').addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.suggest !== undefined || t.dataset.mode !== undefined) {
    const attr = t.dataset.suggest !== undefined ? 'suggest' : 'modes';
    const sel = [...$('groups').querySelectorAll<HTMLInputElement>(`input[data-${attr === 'suggest' ? 'suggest' : 'mode'}]:checked`)].map((i) => i.dataset.suggest ?? i.dataset.mode!);
    return set(attr, sel.join(attr === 'suggest' ? ';' : ','));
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
  if (t.type === 'text' || t.type === 'range') renderControls();
});

$('presets').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]');
  if (!b) return;
  const p = PRESETS.find((x) => x.id === b.dataset.preset)!;
  state = { ...DEFAULTS, demo: true, ...p.values };
  preset = p.id;
  ground = p.ground;
  update();
});
$('reset').addEventListener('click', () => {
  state = { ...DEFAULTS, demo: true };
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
  const lines = attrs.map(([k, v]) => (v === '' ? `  ${k}` : `  ${k}="${v.replace(/"/g, '&quot;')}"`));
  return `<script type="module" src="${SCRIPT}"></script>\n\n<paths-planner${lines.length ? `\n${lines.join('\n')}\n` : ''}></paths-planner>`;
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
  $('weight').textContent = state.map !== 'off' || state.layout === 'split' ? 'about 16 KB gzipped, and the map library (about 210 KB) when the map shows' : 'about 16 KB gzipped, no other file';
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
  say('paths-select', `${t.departure.slice(11, 16)}–${t.arrival.slice(11, 16)} by ${legsOf(t)}`);
});
el.addEventListener('paths-book', (e) => {
  e.preventDefault();
  const d = (e as CustomEvent<Detail>).detail;
  say('paths-book', `${legsOf(d.trip!)} → ${d.url ? `${d.url.slice(0, 60)}…` : 'no shop set'} (held by the configurator; a real page opens the shop)`);
});
el.addEventListener('paths-open', (e) => {
  e.preventDefault();
  say('paths-open', `${(e as CustomEvent<Detail>).detail.url?.slice(0, 80)}… (held by the configurator)`);
});

update();
