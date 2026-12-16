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
| Weight | about 21 KB gzipped, no framework. MapLibre (about 210 KB) is fetched only when the map is on. |
| Isolation | Shadow DOM: the host page's CSS does not reach in, the widget's does not leak out. |
| Settings | HTML attributes, also element properties (`el.layout = 'split'`). The whole list, with defaults, is `FIELDS` in `src/config.ts`. |
| Restyling | attributes (`theme`, `palette`, `accent`, `radius`, `font`, `density`), custom properties on the element (`--paths-accent`, `--paths-radius`, `--paths-font`, `--paths-surface`, `--paths-text`…), and `::part(form | field | button | results | trip | map | credit)`. |
| Events | `paths-search`, `paths-results`, `paths-select`, `paths-book` (cancelable: run the booking in your own basket), `paths-open` (cancelable), `paths-error`. All bubble out of the shadow root. |
| Times | Always on the Swiss clock (Europe/Zurich), whatever the visitor's time zone; `at="15:00"` is the next 15:00 in Switzerland. |
| Width | Container queries: the widget follows the width it is given, not the window's. |

Layouts: `bar` (one line, for a header or a hero), `card` (the search box), `panel` (search and
trips), `split` (trips beside a map). Map: `off`, `top`, `side`, `background`.

## Run it

```sh
pnpm --filter @pareto/paths-embed dev     # http://127.0.0.1:5178/ the configurator, /examples/*.html
pnpm --filter @pareto/paths-embed build   # dist/paths-embed.js (ES module), dist/paths-embed.iife.js, dist/site/
```

The dev server and the artifact copy of the configurator run on a sample timetable (`demo`
attribute, `src/demo.ts`): a few lines around Andermatt with invented times and prices, so they
need no server. Served by a Paths server (`/embed/`), the configurator and the examples find the
live API and use it; the configurator's "Live timetable / Sample" switch goes back and forth.

## On a Paths server

The API image builds this package and serves it (see `deploy/README.md`, "Paths on other sites"):

| Path | What |
| --- | --- |
| `/embed/paths-embed.js`, `/embed/paths-embed.iife.js` | the element, ES module or classic script; `Access-Control-Allow-Origin: *`, 5 min cache. Chunks (`demo`, `map`) have hashed names and a one-year cache. |
| `/embed/vendor/maplibre-gl.js` | MapLibre, from the same server, so a host page needs no third CDN (unpkg is the fallback). |
| `/embed/`, `/embed/examples/*.html` | the configurator and the three example sites. |
| `/api/paths/places`, `/trips`, `/fares` | the planner's own API. From another site it answers only a known key from its listed addresses (`key` attribute, sent as `x-paths-key`), within a budget a minute per key. |
| `/map/pwt-light.json` | the Paths map style (OpenFreeMap tiles); the widget darkens it itself for `theme="dark"`. |

## Several travellers

`travellers` lists who travels, one entry per person: `adult`, `child` (6 to 15), `infant`
(under 6), each with a card: `half` (half-fare travelcard), `ga`, `junior` (Junior or
Grandchild card, children only). A family: `travellers="adult:half,adult,child:junior,child,infant"`.
With `edit-travellers` (the default) the visitor changes the list in the widget. The price shown is
the whole group's: adults pay the full or half fare by their card, children the half fare,
nothing with a Junior card, a GA or under 6. The widget asks the fare service only for the fares the
group needs, and a change of travellers reprices without a new search.

The booking link gets the list as `{travellers}` (same form as the attribute) and in `{payload}`
(`travellers: [{ kind, card }]`), and so does the `paths-book` event; the shop asks for names and
birth dates itself. `paths-travellers` tells the page when the visitor changes the list.

Prices are those of the fare service (second class, full and half fare, from `apps/otd-gateway`
with an `OJP_FARE_TOKEN`). Without it, or for a trip it cannot price, the widget shows none and
says nothing. A refused key shows "Trips cannot be shown on this site yet" and a console warning
naming the cause.

The widget needs no `'unsafe-inline'`: its styles are one constructed style sheet in the shadow
root and style values are set through the CSSOM. A host page with a strict
Content-Security-Policy adds the Paths host to `script-src`, `connect-src` and `style-src` (the
MapLibre sheet), and `https://tiles.openfreemap.org` to `connect-src` and `img-src`, with
`worker-src blob:` for the map. Checked in Chromium with exactly that policy and nothing more.

Fonts: `font="inter"` uses Inter when the visitor's system has it, else the system font; the
widget loads no web font.
