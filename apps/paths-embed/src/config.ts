/**
 * Every setting of <paths-planner>, in one table: the element reads its attributes with it, and
 * the configurator builds its controls from it. A setting is an HTML attribute (kebab-case) and
 * a property of the element (camelCase) at the same time.
 */

export type Theme = 'light' | 'dark' | 'auto';
export type Layout = 'bar' | 'card' | 'panel' | 'split';
export type MapMode = 'off' | 'top' | 'side' | 'background';
export type Results = 'inline' | 'planner';
export type TimeMode = 'now' | 'depart' | 'arrive';

export interface Settings {
  // Look
  theme: Theme;
  palette: string;
  accent: string;
  radius: 'sharp' | 'soft' | 'round';
  font: 'inter' | 'system' | 'inherit';
  density: 'compact' | 'comfortable';
  // Layout
  layout: Layout;
  height: string;
  heading: string;
  branding: boolean;
  // Map
  map: MapMode;
  center: string;
  zoom: number;
  // The search
  from: string;
  to: string;
  toLocked: boolean;
  suggest: string;
  time: TimeMode;
  at: string;
  modes: string;
  maxChanges: string;
  stepFree: boolean;
  // Results and booking
  results: Results;
  maxResults: number;
  prices: 'on' | 'off';
  travellers: string;
  editTravellers: boolean;
  autoSearch: boolean;
  bookUrl: string;
  target: '_blank' | '_top';
  // Installation
  lang: 'auto' | 'de' | 'fr' | 'it' | 'en';
  api: string;
  key: string;
  demo: boolean;
}

type Kind = 'enum' | 'text' | 'color' | 'bool' | 'number';
export interface Field<K extends keyof Settings = keyof Settings> {
  key: K;
  group: 'Look' | 'Layout' | 'Map' | 'Search' | 'Results' | 'Installation';
  kind: Kind;
  label: string;
  help?: string;
  choices?: readonly string[];
  min?: number;
  max?: number;
  /** Shown only when another setting has one of these values. */
  when?: { key: keyof Settings; not?: readonly unknown[]; is?: readonly unknown[] };
}

export const DEFAULTS: Settings = {
  theme: 'light',
  palette: 'pathworks',
  accent: '',
  radius: 'soft',
  font: 'inter',
  density: 'comfortable',
  layout: 'card',
  height: '',
  heading: '',
  branding: true,
  map: 'off',
  center: '',
  zoom: 12,
  from: '',
  to: '',
  toLocked: false,
  suggest: '',
  time: 'now',
  at: '',
  modes: 'rail,bus,tram,boat,cable',
  maxChanges: '',
  stepFree: false,
  results: 'inline',
  maxResults: 3,
  prices: 'on',
  travellers: 'adult:half',
  editTravellers: true,
  autoSearch: false,
  bookUrl: '',
  target: '_blank',
  lang: 'auto',
  api: '',
  key: '',
  demo: false,
};

export const FIELDS: readonly Field[] = [
  { key: 'theme', group: 'Look', kind: 'enum', label: 'Style', choices: ['light', 'dark', 'auto'], help: 'auto follows the visitor’s system setting' },
  { key: 'palette', group: 'Look', kind: 'enum', label: 'Palette', choices: ['pathworks', 'glacier', 'forest', 'lakeside', 'graphite'] },
  { key: 'accent', group: 'Look', kind: 'color', label: 'Brand colour', help: 'Buttons, the selected trip, the route on the map. Empty: the palette’s own.' },
  { key: 'radius', group: 'Look', kind: 'enum', label: 'Corners', choices: ['sharp', 'soft', 'round'] },
  { key: 'font', group: 'Look', kind: 'enum', label: 'Font', choices: ['inter', 'system', 'inherit'], help: 'inherit takes the host page’s font' },
  { key: 'density', group: 'Look', kind: 'enum', label: 'Density', choices: ['comfortable', 'compact'] },

  { key: 'layout', group: 'Layout', kind: 'enum', label: 'Layout', choices: ['bar', 'card', 'panel', 'split'], help: 'bar: one line for a header. card: a search box. panel: search and trips. split: trips beside a map.' },
  { key: 'height', group: 'Layout', kind: 'text', label: 'Height', help: 'CSS length, e.g. 560px. Empty: as tall as its content (split: 560px).' },
  { key: 'heading', group: 'Layout', kind: 'text', label: 'Heading', help: 'Empty: “Plan your trip” in the visitor’s language' },
  { key: 'branding', group: 'Layout', kind: 'bool', label: 'Show “with Paths”' },

  { key: 'map', group: 'Map', kind: 'enum', label: 'Map', choices: ['off', 'top', 'side', 'background'], help: 'The map library (about 200 KB) loads only when the map is on.' },
  { key: 'center', group: 'Map', kind: 'text', label: 'Centre', help: 'lat,lon. Empty: the destination, else Switzerland.', when: { key: 'map', not: ['off'] } },
  { key: 'zoom', group: 'Map', kind: 'number', label: 'Zoom', min: 6, max: 17, when: { key: 'map', not: ['off'] } },

  { key: 'from', group: 'Search', kind: 'text', label: 'From', help: 'A place as Paths writes it: “lat,lon~Name~sStopId”. Empty: the visitor types it.' },
  { key: 'to', group: 'Search', kind: 'text', label: 'To' },
  { key: 'toLocked', group: 'Search', kind: 'bool', label: 'Fixed destination', help: 'For a hotel or a venue: “To” cannot be changed.' },
  { key: 'suggest', group: 'Search', kind: 'text', label: 'Suggested places', help: 'Places separated by “;”, offered as chips under the fields.', when: { key: 'toLocked', is: [false] } },
  { key: 'time', group: 'Search', kind: 'enum', label: 'When', choices: ['now', 'depart', 'arrive'] },
  { key: 'at', group: 'Search', kind: 'text', label: 'Time', help: 'HH:MM (next one) or YYYY-MM-DDTHH:MM, e.g. 15:00 for a check-in', when: { key: 'time', not: ['now'] } },
  { key: 'modes', group: 'Search', kind: 'text', label: 'Transport used', help: 'rail, bus, tram, boat, cable' },
  { key: 'maxChanges', group: 'Search', kind: 'enum', label: 'Fewest changes', choices: ['', '0', '1', '2'] },
  { key: 'travellers', group: 'Search', kind: 'text', label: 'Travellers', help: 'Who travels, one per person: adult, child (6–15), infant (under 6), with a card: adult:half, adult:ga, child:junior. E.g. adult:half,adult,child:junior,infant' },
  { key: 'editTravellers', group: 'Search', kind: 'bool', label: 'Visitor can change travellers', help: 'A family or a group sets who comes; prices and the booking follow.' },
  { key: 'stepFree', group: 'Search', kind: 'bool', label: 'Without steps' },

  { key: 'results', group: 'Results', kind: 'enum', label: 'Results', choices: ['inline', 'planner'], help: 'inline: trips in the widget. planner: “Search” opens Paths.' },
  { key: 'maxResults', group: 'Results', kind: 'number', label: 'Trips shown', min: 1, max: 6, when: { key: 'results', is: ['inline'] } },
  { key: 'prices', group: 'Results', kind: 'enum', label: 'Prices', choices: ['on', 'off'], help: 'Second class for the whole group, from the fare service (NOVA).', when: { key: 'results', is: ['inline'] } },
  { key: 'autoSearch', group: 'Results', kind: 'bool', label: 'Search at once', help: 'When both ends are set, show trips without a click', when: { key: 'results', is: ['inline'] } },
  { key: 'bookUrl', group: 'Results', kind: 'text', label: 'Booking address', help: 'Pattern of the shop, with {payload} {from} {to} {date} {time} {lang} {travellers}. Empty: no Book button.' },
  { key: 'target', group: 'Results', kind: 'enum', label: 'Open links', choices: ['_blank', '_top'] },

  { key: 'lang', group: 'Installation', kind: 'enum', label: 'Language', choices: ['auto', 'de', 'fr', 'it', 'en'], help: 'auto: the host page’s <html lang>, else the browser’s' },
  { key: 'api', group: 'Installation', kind: 'text', label: 'Paths server', help: 'Where the trips come from. Empty: the server the script was loaded from.' },
  { key: 'key', group: 'Installation', kind: 'text', label: 'Site key', help: 'Given with the installation; ties the widget to the site’s address.' },
  { key: 'demo', group: 'Installation', kind: 'bool', label: 'Sample timetable', help: 'No server: a built-in sample around Andermatt with invented times and prices, for trying the widget.' },
];

export const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
export const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
export const ATTRIBUTES = FIELDS.map((f) => kebab(f.key));

const fieldOf = new Map(FIELDS.map((f) => [f.key, f]));

/** The value of one setting from its attribute: unknown or malformed values fall back to the default. */
export function parseSetting<K extends keyof Settings>(key: K, raw: string | null): Settings[K] {
  const f = fieldOf.get(key)!;
  const d = DEFAULTS[key];
  if (raw === null) return d;
  switch (f.kind) {
    case 'bool':
      return (raw === '' || raw === 'true' || raw === 'on' || raw === '1') as Settings[K];
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return d;
      return Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n)) as Settings[K];
    }
    case 'enum':
      return (f.choices!.includes(raw) ? raw : d) as Settings[K];
    case 'color':
      return (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim()) ? raw.trim() : d) as Settings[K];
    default:
      return raw.trim() as Settings[K];
  }
}

export function readSettings(el: Element): Settings {
  const s = { ...DEFAULTS };
  for (const f of FIELDS) (s as Record<string, unknown>)[f.key] = parseSetting(f.key, el.getAttribute(kebab(f.key)));
  return s;
}

/**
 * The attributes that differ from the defaults, in the table's order: what the configurator
 * writes into the snippet. A boolean that is true by default is written as "false" to turn it off.
 */
export function changedAttributes(s: Settings): [string, string][] {
  const out: [string, string][] = [];
  for (const f of FIELDS) {
    const v = s[f.key];
    if (v === DEFAULTS[f.key]) continue;
    if (f.kind === 'bool') out.push([kebab(f.key), v ? '' : 'false']);
    else out.push([kebab(f.key), String(v)]);
  }
  return out;
}

// --- Palettes ------------------------------------------------------------------------------------
// The PathWorks Tech tokens, and four variations a host site can start from. Each has a light and
// a dark side; the brand colour (accent) replaces the palette's own when set.

export interface Palette {
  accent: string;
  light: Record<string, string>;
  dark: Record<string, string>;
}

const light = (bg: string, alt: string, border: string, text: string, muted: string) => ({ bg, alt, surface: '#ffffff', border, text, muted });
const dark = (bg: string, alt: string, surface: string, border: string, text: string, muted: string) => ({ bg, alt, surface, border, text, muted });

export const PALETTES: Record<string, Palette> = {
  pathworks: { accent: '#1d4ed8', light: light('#fafafa', '#f3f5f8', '#cbd5e1', '#14171a', '#4b5563'), dark: dark('#0f1216', '#171b21', '#1b2027', '#2f3742', '#eef1f5', '#a3acb9') },
  glacier: { accent: '#0e6ba8', light: light('#f4f8fb', '#e8f0f6', '#c3d4e2', '#0d1b26', '#40586b'), dark: dark('#0b141b', '#122029', '#16262f', '#28404f', '#e6f0f6', '#9db4c4') },
  forest: { accent: '#2f6b3f', light: light('#f7f7f2', '#eef0e6', '#cdd3c2', '#171c15', '#4c5646'), dark: dark('#10140f', '#181d16', '#1c221a', '#334030', '#edf1e8', '#a7b39f') },
  lakeside: { accent: '#b4462b', light: light('#fbf8f5', '#f3eee8', '#dccfc3', '#1d1612', '#5d5047'), dark: dark('#151110', '#1e1917', '#241e1b', '#41362f', '#f5eee8', '#b8a99d') },
  graphite: { accent: '#111827', light: light('#ffffff', '#f4f4f5', '#d4d4d8', '#09090b', '#52525b'), dark: dark('#09090b', '#141417', '#18181b', '#33333a', '#fafafa', '#a1a1aa') },
};

/** Ink on the accent: white, or near-black when the accent is light (WCAG relative luminance). */
export function inkOn(hex: string): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return lum > 0.3 ? '#14171a' : '#ffffff';
}

/** Mixes the accent with white or black, for its tint and its hover shade. */
export function mix(hex: string, other: string, share: number): string {
  const p = (x: string) => {
    const h = x.replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
  };
  const a = p(hex);
  const b = p(other);
  return `#${a.map((v, i) => Math.round(v * (1 - share) + b[i]! * share).toString(16).padStart(2, '0')).join('')}`;
}

/** The CSS custom properties of a look: what the shadow root's styles are written with. */
export function themeVars(s: Settings, dark: boolean): Record<string, string> {
  const pal = PALETTES[s.palette] ?? PALETTES.pathworks!;
  const side = dark ? pal.dark : pal.light;
  let accent = s.accent || pal.accent;
  // A dark brand colour disappears on a dark ground: lighten it there.
  if (dark && inkOn(accent) === '#ffffff') accent = mix(accent, '#ffffff', 0.35);
  const radius = { sharp: '2px', soft: '8px', round: '16px' }[s.radius];
  const font = { inter: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', system: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', inherit: 'inherit' }[s.font];
  return {
    '--p-accent': accent,
    '--p-accent-ink': inkOn(accent),
    '--p-accent-hover': mix(accent, dark ? '#ffffff' : '#000000', 0.15),
    '--p-accent-tint': mix(accent, side.surface!, dark ? 0.8 : 0.9),
    '--p-bg': side.bg!,
    '--p-alt': side.alt!,
    '--p-surface': side.surface!,
    '--p-border': side.border!,
    '--p-text': side.text!,
    '--p-muted': side.muted!,
    '--p-warn': dark ? '#e3906f' : '#a84c2b',
    '--p-icon-filter': dark ? 'invert(1)' : 'none',
    '--p-radius': radius,
    '--p-font': font,
    '--p-gap': s.density === 'compact' ? '8px' : '12px',
    '--p-control': s.density === 'compact' ? '40px' : '46px',
  };
}
