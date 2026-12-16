# Paths in another site: `<paths-planner>`

One custom element that puts Paths on a hotel's, a tourism office's or an operator's page:

```html
<script type="module" src="https://paths.example.ch/embed/paths-embed.js"></script>

<paths-planner
  to="46.63570,8.59210~Hotel Gletschblick, Andermatt~a"
  to-locked
  time="arrive"
  at="15:00"
  accent="#1f3b2f"
></paths-planner>
```

| | |
| --- | --- |
| Weight | about 16 KB gzipped, no framework. MapLibre (about 210 KB) is fetched only when the map is on. |
| Isolation | Shadow DOM: the host page's CSS does not reach in, the widget's does not leak out. |
| Settings | HTML attributes, also element properties (`el.layout = 'split'`). The whole list, with defaults, is `FIELDS` in `src/config.ts`. |
| Restyling | attributes (`theme`, `palette`, `accent`, `radius`, `font`, `density`), custom properties on the element (`--paths-accent`, `--paths-radius`, `--paths-font`, `--paths-surface`, `--paths-text`…), and `::part(form | field | button | results | trip | map | credit)`. |
| Events | `paths-search`, `paths-results`, `paths-select`, `paths-book` (cancelable: run the booking in your own basket), `paths-open`. All bubble out of the shadow root. |
| Width | Container queries: the widget follows the width it is given, not the window's. |

Layouts: `bar` (one line, for a header or a hero), `card` (the search box), `panel` (search and
trips), `split` (trips beside a map). Map: `off`, `top`, `side`, `background`.

## Run it

```sh
pnpm --filter @pareto/paths-embed dev     # http://127.0.0.1:5177/ the configurator, /examples/*.html
pnpm --filter @pareto/paths-embed build   # dist/paths-embed.js (ES module), dist/paths-embed.iife.js, dist/site/
```

The configurator and the examples run on a sample timetable (`demo` attribute, `src/demo.ts`):
a few lines around Andermatt with invented times and the myBuxi Gotthard zone, so they need no
server. Without `demo`, the widget asks the Paths server it was loaded from (or `api`) with the
planner's own requests (`/api/paths/places`, `/api/paths/trips`).

## What the server still needs

- **Cross-site requests.** `/api/paths/*` answers only its own pages today. It needs CORS for the
  sites of the installation, tied to a site key (`key` attribute, `x-paths-key` header) that the
  server checks against the `Origin` of the page, and a request budget per key.
- **On-demand legs.** The planner has no on-demand leg yet. The widget reads `mode: 'ondemand'`
  with a `demand` block (operator, zone, notice, pick-up window): the MOTIS FLEX leg, filtered by
  service days and hours, joined with the booking rules of the GTFS-Flex feed (see the project's
  GTFS-Flex findings).
- **Zones.** `GET /api/paths/zones`: the GTFS-Flex areas as simplified polygons, for the map.
- **Serving the script.** `dist/paths-embed.js` and its chunks under `/embed/`, with a long cache
  and versioned names, and `Access-Control-Allow-Origin: *` on the script itself.
