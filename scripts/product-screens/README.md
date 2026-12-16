# Product overview screenshots

`screens.json` lists every screen of the product overview page (project files `docs/product/`):
app (`desk` or `me`), demo user (`?as=`), hash route, viewport, and optional clicks or a field to fill.
Entries with `"map": true` show a map and need the browser to reach the map tile server.

```sh
pnpm dev:parking   # in another terminal
npx -y -p playwright@1.66.0 node scripts/product-screens/shoot.mjs --only desk-insights,emp-trip-results
```

The script finds Playwright in the npx cache by itself, and folds map credits to their (i) button before each shot.

Options: `--only a,b`, `--out dir` (default `scripts/product-screens/out`, not committed), `--scale 2`,
`--desk URL`, `--me URL`.

Optional per entry: `wait`, `settle` (ms), `click` (selectors in order), `fill` + `after`, `scrollTo` (a selector brought to the top before the shot, for details under a list).

The demo clock, the user switcher and the persona picker are hidden in every shot; `--keep-demo` shows them.
