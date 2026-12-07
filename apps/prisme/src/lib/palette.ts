/**
 * The colours of the map and the charts, in one place: the page sets them as CSS variables
 * (--t1 …) and the map layer reads them as numbers. Checked for colour-blind readers with the
 * proposal (docs/prisme-proposal).
 */
export const PALETTE = {
  // Hectares outside the count.
  'cell-base': '#d9dce0',
  'cell-dim': '#a3abb5',
  // Time bands, nearer is stronger: public transport, car, bike.
  t1: '#0e3d7e', t2: '#1b64be', t3: '#338ced', t4: '#84b9f3', t5: '#b6d5f8',
  c1: '#7a3410', c2: '#b9521c', c3: '#f47230', c4: '#f8a577', c5: '#fbd0b5',
  // Public transport against the car.
  r1: '#1757ac', r2: '#84b9f3', r3: '#f2a7a0', r4: '#d9433f', r5: '#6b7280',
  b1: '#5c4300', b2: '#8f6a00', b3: '#c79400', b4: '#e9c452', b5: '#f5e3a8',
  // On foot, and the fare zones: fewer is stronger.
  v1: '#3f1d7a', v2: '#6a3fb5', v3: '#946fd6', v4: '#bda6ea', v5: '#ded2f6',
  // Ways of travelling, in the line chart, the headline and the map of the best way: seven
  // colours that stay apart two by two for colour-blind readers (dataviz validator, all pairs).
  'm-walk': '#a585fb', 'm-bike': '#ee9418', 'm-ebike': '#13c9df', 'm-pt': '#424ac6', 'm-pr': '#0380a8', 'm-pk': '#a10647', 'm-car': '#c14f10',
  // Car parks: one hue each, stronger where the car is beaten too.
  a1: '#00705a', a2: '#58cdb2', k1: '#a51f58', k2: '#f0a0c0',
  grid: '#e7e9ec', axis: '#c2c7ce',
} as const;

export type Swatch = keyof typeof PALETTE;

export function applyPalette(root: HTMLElement = document.documentElement): void {
  for (const [k, v] of Object.entries(PALETTE)) root.style.setProperty(`--${k}`, v);
}

/** "#rrggbb" as premultiplied [r, g, b, a] between 0 and 1. */
export function rgba(name: Swatch, alpha = 1): [number, number, number, number] {
  const h = PALETTE[name];
  return [(parseInt(h.slice(1, 3), 16) / 255) * alpha, (parseInt(h.slice(3, 5), 16) / 255) * alpha, (parseInt(h.slice(5, 7), 16) / 255) * alpha, alpha];
}
