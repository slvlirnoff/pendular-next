/**
 * The widget's styles, inside its shadow root: the host page's CSS does not reach in, and the
 * widget's does not leak out. The host can still restyle it three ways:
 *   - attributes (theme, palette, accent, radius, font, density), which set the --p-… properties;
 *   - its own custom properties on the element, which win over those:
 *       paths-planner { --paths-accent: #c8102e; --paths-radius: 0; --paths-font: "Brandon", sans-serif; }
 *   - ::part() for the main pieces: form, field, button, results, trip, map, credit.
 */
export const STYLES = /* css */ `
:host {
  --a: var(--paths-accent, var(--p-accent));
  --a-ink: var(--paths-accent-ink, var(--p-accent-ink));
  --a-hover: var(--paths-accent-hover, var(--p-accent-hover));
  --a-tint: var(--paths-accent-tint, var(--p-accent-tint));
  --bg: var(--paths-bg, var(--p-bg));
  --alt: var(--p-alt);
  --surface: var(--paths-surface, var(--p-surface));
  --line: var(--paths-border, var(--p-border));
  --ink: var(--paths-text, var(--p-text));
  --muted: var(--p-muted);
  --r: var(--paths-radius, var(--p-radius));
  --gap: var(--p-gap);
  --ctl: var(--p-control);
  display: block;
  container-type: inline-size;
  color: var(--ink);
  font-family: var(--paths-font, var(--p-font));
  font-size: 15px;
  line-height: 1.4;
  font-feature-settings: 'tnum' 1;
  -webkit-font-smoothing: antialiased;
}
:host([hidden]) { display: none; }
*, *::before, *::after { box-sizing: border-box; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
:focus-visible { outline: 3px solid var(--a); outline-offset: 2px; }

.root { position: relative; display: grid; gap: var(--gap); height: var(--h, auto); min-height: 0; }
.box { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); padding: calc(var(--gap) + 4px); display: grid; gap: var(--gap); min-width: 0; }
.content { display: grid; gap: var(--gap); align-content: start; min-height: 0; min-width: 0; }
h2 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.01em; }

/* Fields */
form { display: grid; gap: var(--gap); }
.ends { position: relative; display: grid; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); }
.ends .field + .field { border-top: 1px solid var(--line); }
.field { position: relative; display: flex; align-items: center; min-height: var(--ctl); min-width: 0; }
.field label { flex: none; width: 52px; padding-left: 12px; font-size: 13px; font-weight: 600; color: var(--muted); }
.field input { flex: 1 1 0; width: 0; height: var(--ctl); padding: 0 40px 0 4px; border: 0; background: transparent; outline: 0; font-weight: 500; text-overflow: ellipsis; }
.field input::placeholder { color: var(--muted); font-weight: 400; opacity: 0.8; }
.field input[readonly] { cursor: default; }
.field:focus-within { box-shadow: inset 0 0 0 2px var(--a); border-radius: var(--r); }
.field .lock { position: absolute; right: 12px; color: var(--muted); }
.swap { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); width: 32px; height: 32px; display: grid; place-items: center; border: 1px solid var(--line); border-radius: 50%; background: var(--surface); color: var(--muted); z-index: 2; }
.swap:hover { color: var(--a); border-color: var(--a); }
.list { position: absolute; z-index: 20; left: -1px; right: -1px; top: calc(100% + 4px); margin: 0; padding: 4px 0; list-style: none; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); box-shadow: 0 8px 24px rgba(0,0,0,.14); max-height: 280px; overflow: auto; }
.list li { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 12px; cursor: pointer; }
.list li[aria-selected='true'], .list li:hover { background: var(--a-tint); }
.list small { display: block; color: var(--muted); font-size: 13px; }
.list .ic { flex: none; color: var(--muted); }
.list .empty { color: var(--muted); cursor: default; }

.when { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: var(--r); overflow: hidden; }
.seg button { min-height: 38px; padding: 0 12px; border: 0; background: var(--surface); font-size: 13px; font-weight: 500; }
.seg button + button { border-left: 1px solid var(--line); }
.seg button[aria-pressed='true'] { background: var(--a-tint); color: var(--ink); font-weight: 650; box-shadow: inset 0 -2px 0 var(--a); }
.who { display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 13px; font-weight: 500; color: var(--ink); }
.who[aria-expanded='true'] { border-color: var(--a); box-shadow: 0 0 0 1px var(--a); }
.group { border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); padding: 8px; }
.group ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.group li { display: grid; grid-template-columns: 1fr 1fr 32px; gap: 6px; align-items: center; }
.group select { min-height: 36px; padding: 0 8px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); color: var(--ink); font: inherit; font-size: 13px; min-width: 0; }
.group .x { width: 32px; height: 32px; padding: 0; font-size: 18px; line-height: 1; }
.group-foot { display: flex; justify-content: space-between; gap: 8px; margin-top: 8px; }
.when input { min-height: 38px; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 14px; color-scheme: inherit; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { min-height: 32px; padding: 0 12px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); font-size: 13px; font-weight: 500; }
.chip:hover { border-color: var(--a); color: var(--a); }

.go { min-height: var(--ctl); padding: 0 20px; border: 0; border-radius: var(--r); background: var(--a); color: var(--a-ink); font-weight: 650; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
.go:hover:not(:disabled) { background: var(--a-hover); }
.go:disabled { opacity: 0.45; cursor: default; }
.ghost { min-height: 38px; padding: 0 14px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-weight: 600; font-size: 13px; color: var(--ink); text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
.ghost:hover { border-color: var(--a); color: var(--a); }

/* Bar: everything on one line, for a site header or a hero */
.bar form { grid-template-columns: minmax(0, 2fr) auto auto; align-items: center; }
.bar .ends { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.bar .ends .field + .field { border-top: 0; border-left: 1px solid var(--line); }
.bar .ends .field + .field label { padding-left: 22px; }
.bar .swap { left: 50%; right: auto; transform: translate(-50%, -50%); }
.bar .chips, .bar h2, .bar .who, .bar .group { display: none; }
@container (max-width: 760px) {
  .bar form { grid-template-columns: minmax(0, 1fr) auto; }
  .bar .ends { grid-column: 1 / -1; grid-template-columns: minmax(0, 1fr); }
  .bar .ends .field + .field { border-left: 0; border-top: 1px solid var(--line); }
  .bar .ends .field + .field label { padding-left: 12px; }
  .bar .swap { left: auto; right: 8px; transform: translateY(-50%); }
}

/* Results */
.status { padding: 10px 2px; color: var(--muted); font-size: 14px; display: flex; gap: 10px; align-items: center; }
.status.err { color: var(--p-warn); }
.spin { width: 14px; height: 14px; border: 2px solid var(--a-tint); border-top-color: var(--a); border-radius: 50%; animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.trips { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; min-height: 0; overflow: auto; }
.trip { border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); }
.trip[data-open] { border-color: var(--a); box-shadow: 0 0 0 1px var(--a); }
.head { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; width: 100%; padding: 12px; border: 0; background: none; text-align: left; border-radius: var(--r); }
.times { font-size: 17px; font-weight: 700; letter-spacing: -0.01em; }
.dur { text-align: right; font-weight: 600; }
.meta { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--muted); font-size: 13px; }
.badge { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 6px; border-radius: 4px; font-size: 12px; font-weight: 700; background: var(--alt); color: var(--ink); border: 1px solid var(--line); white-space: nowrap; }
.badge.rail { background: #eb0000; color: #fff; border-color: #eb0000; }
.badge.bus { background: #ffde15; color: #14171a; border-color: #e5c600; }
.badge.walk { background: none; border: 0; padding: 0 2px; font-weight: 500; color: var(--muted); }
.sep { color: var(--line); }
.legs { margin: 0; padding: 4px 12px 12px; list-style: none; display: grid; gap: 0; border-top: 1px solid var(--line); }
.leg { display: grid; grid-template-columns: 48px 14px minmax(0, 1fr); gap: 0 10px; padding-top: 10px; }
.leg time { font-weight: 650; font-size: 14px; }
.rail-l { position: relative; }
.rail-l::before { content: ''; position: absolute; left: 5px; top: 6px; bottom: -16px; width: 4px; border-radius: 2px; background: var(--c, var(--a)); }
.rail-l.walk::before { background: repeating-linear-gradient(var(--muted) 0 3px, transparent 3px 7px); width: 3px; left: 5.5px; }
.rail-l::after { content: ''; position: absolute; left: 1px; top: 4px; width: 12px; height: 12px; border-radius: 50%; background: var(--surface); border: 3px solid var(--c, var(--a)); }
.rail-l.walk::after { border-color: var(--muted); }
.leg.end .rail-l::before { display: none; }
.leg b { font-weight: 650; }
.leg p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
.actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 12px 12px; }
.actions .go { min-height: 40px; font-size: 14px; }
.more { justify-self: start; font-size: 13px; font-weight: 600; color: var(--a); text-decoration: none; padding: 4px 2px; }
.more:hover { text-decoration: underline; }
.late { margin-left: 3px; color: var(--p-warn); font-size: 0.8em; font-weight: 700; }
.changed { color: var(--p-warn); font-weight: 600; }
.warn { display: inline-flex; align-items: center; gap: 3px; color: var(--p-warn); font-weight: 600; }
.soon { color: var(--ink); font-weight: 600; }
.price { grid-column: 1 / -1; justify-self: start; font-size: 13px; font-weight: 600; color: var(--ink); background: var(--alt); border-radius: 4px; padding: 1px 6px; }
.badge.gone, .leg.gone b, .trip.is-gone .times { text-decoration: line-through; }
.trip.is-gone { opacity: 0.7; }
.notice { display: flex; gap: 6px; align-items: flex-start; color: var(--p-warn) !important; }
.notice svg { flex: none; margin-top: 2px; }
.notice a { color: inherit; }
.after { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.fare-note { font-size: 12px; color: var(--muted); }
.chip[aria-pressed='true'] { border-color: var(--a); background: var(--a-tint); font-weight: 650; }
.credit { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted); }
.credit a { color: inherit; font-weight: 700; text-decoration: none; }
.credit a::first-letter { color: var(--a); }
.sample { font-size: 12px; color: var(--muted); }

/* Map */
.map { position: relative; min-height: 220px; border-radius: var(--r); overflow: hidden; border: 1px solid var(--line); background: var(--bg); }
.map .ml { position: absolute; inset: 0; }
.map .slabel { font: 600 11px/1 var(--paths-font, var(--p-font)); color: var(--ink); background: color-mix(in srgb, var(--surface) 85%, transparent); padding: 2px 4px; border-radius: 3px; white-space: nowrap; transform: translateY(-12px); }
.map .far .slabel { display: none; }
.map .pin { width: 16px; height: 16px; border-radius: 50%; border: 3px solid var(--surface); background: var(--a); box-shadow: 0 1px 4px rgba(0,0,0,.35); }
.map .pin.o { background: var(--surface); border-color: var(--a); }
.map .maplibregl-ctrl.maplibregl-ctrl-attrib, .map .maplibregl-ctrl-attrib.maplibregl-compact { font-size: 10px; background: color-mix(in srgb, var(--surface) 80%, transparent); color: var(--muted); }
.map .maplibregl-ctrl-attrib a { color: var(--muted); }
.map .maplibregl-ctrl-group { background: var(--surface); }
.map .maplibregl-ctrl-group button + button { border-top-color: var(--line); }
.map .maplibregl-ctrl-group button .maplibregl-ctrl-icon { filter: var(--p-icon-filter, none); }

.l-top { grid-template-rows: var(--maph, 240px) minmax(0, 1fr); }
.l-side { grid-template-columns: minmax(300px, 400px) minmax(0, 1fr); }
.l-side .map { min-height: 0; order: 2; }
.l-side .content { overflow: auto; }
.l-bg { min-height: var(--h, 560px); }
.l-bg .map { position: absolute; inset: 0; border: 0; }
.l-bg .content { position: relative; z-index: 2; width: min(400px, 100%); margin: 12px; align-self: start; max-height: calc(var(--h, 560px) - 24px); overflow: auto; }
.l-bg .content .box { box-shadow: 0 1px 2px rgba(0,0,0,.1), 0 8px 24px rgba(0,0,0,.12); }
.l-bg .trips { background: var(--surface); border-radius: var(--r); padding: 8px; border: 1px solid var(--line); }
@container (max-width: 640px) {
  .l-side { grid-template-columns: minmax(0, 1fr); grid-template-rows: 220px auto; }
  .l-side .map { order: 0; }
  .l-bg .content { width: auto; }
}
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
`;
