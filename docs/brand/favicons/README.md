# Product favicons

One SVG per product, drawn from the product icons on the PathWorks product-names sheet
(48-unit grid, white primary strokes, light-blue secondary strokes on a rounded square).

| File | Used by |
|---|---|
| pareto.svg | apps/web, apps/web-next, apps/analytics |
| prism.svg | apps/prisme |
| pendular.svg | apps/parking-desk, apps/parking-me |
| paths.svg | apps/paths, apps/paths-embed |
| plaza.svg | apps/plaza |
| plaza-admin.svg | apps/plaza-admin (same icon, slate background, to tell the admin tab from the shop) |
| perron.svg | apps/perron operator portal (the Perron mark from the product-names sheet: a provider plugged through its own gateway) |
| partners.svg | apps/partners hub and mock consoles (grey: mocks) |

Each app inlines its SVG as a `data:` URI in its `<link rel="icon">`, so it works under any
base path (`/admin/`, `/paths/`, …) and with Vite's shared or disabled `publicDir`.
After editing an SVG here, re-encode it into the apps' `<link rel="icon">` tags.

`preview.png` shows them at 16, 32 and 96 px on light and dark tab bars.

## Simplified on purpose (for 16 px)

- Pareto keeps one of the sheet's three off-curve points, moved to (31, 14); the other two would blur into the axes.
- Paths' two end stops are hollow rings (the sheet fills them with the light background).
- Dashed lines (Pendular's ghost rod, Paths' arc) use wider dot spacing; strokes are 3.4 instead of 2.

## Apple touch icons

iOS ignores SVG for the home screen and share sheet (and Safari before 26 shows no SVG favicon), so each
Vite app also has `src/brand/apple-touch-icon.png` (180 px, square, no corner radius: iOS rounds it),
linked relatively so Vite hashes it and applies the base (`/admin/`, `/paths/fr/`, …).
`<name>-180.png` here are the same renders. The partner mocks, the Perron portal and the Pendular user guides (`scripts/user-docs`)
use the SVG only.
