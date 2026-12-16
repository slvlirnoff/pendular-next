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
| partners.svg | apps/partners hub and mock consoles (grey: mocks) |

Each app inlines its SVG as a `data:` URI in its `<link rel="icon">`, so it works under any
base path (`/admin/`, `/paths/`, …) and with Vite's shared or disabled `publicDir`.
After editing an SVG here, re-encode it into the apps' `<link rel="icon">` tags.

`preview.png` shows them at 16, 32 and 96 px on light and dark tab bars.
