/**
 * The colours of the map and the charts, in one place: the page sets them as CSS variables
 * (--t1 …) and the map layer reads them as numbers. Checked for colour-blind readers with the
 * proposal (docs/prisme-proposal).
 */
export const PALETTE = {
  // Hectares outside the count.
  'cell-base': '#d9dce0',
  'cell-dim': '#a3abb5',
  // In the selection, where the layer shown counts nothing.
  'cell-sel': '#59616c',
  // Time bands, nearer is stronger: public transport and car (six bands, as far as two hours), bike.
  t1: '#0e3d7e', t2: '#185cb1', t3: '#297cda', t4: '#569ef0', t5: '#8ebff4', t6: '#b6d5f8',
  c1: '#7a3410', c2: '#ac4c1a', c3: '#dc6528', c4: '#f68750', c5: '#f9ae84', c6: '#fbd0b5',
  // Public transport against the car.
  r1: '#1757ac', r2: '#84b9f3', r3: '#f2a7a0', r4: '#d9433f', r5: '#6b7280',
  b1: '#5c4300', b2: '#8f6a00', b3: '#c79400', b4: '#e9c452', b5: '#f5e3a8',
  // On foot, and the fare zones: fewer is stronger.
  v1: '#3f1d7a', v2: '#6a3fb5', v3: '#946fd6', v4: '#bda6ea', v5: '#ded2f6',
  // Fare zones, one colour per number of zones as a fare map does: green near, then yellow,
  // orange, red, and purple for nine or more. Each step is a price: they are told apart by hue.
  z1: '#0b6e4f', z2: '#2fa35a', z3: '#a2c93a', z4: '#f2c12e', z5: '#f0892b', z6: '#d8482f', z7: '#a52a5a', z8: '#5b2370',
  // Ways of travelling, in the line chart, the headline and the map of the best way: one hue
  // each (on foot violet, bike ochre, e-bike cyan, public transport blue, P+Rail green, P+Ride
  // magenta, car orange), apart two by two for colour-blind readers too (dataviz validator, all
  // pairs).
  'm-walk': '#a274f8', 'm-bike': '#8c6300', 'm-ebike': '#08bdde', 'm-pt': '#0052c3', 'm-pr': '#00ad72', 'm-pk': '#b72978', 'm-car': '#f86d17',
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
