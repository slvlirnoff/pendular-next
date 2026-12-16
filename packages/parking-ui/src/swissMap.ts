/**
 * swisstopo base maps (Q7, 11 Dec): free geodata (OGD), commercial use allowed, no key; the credit
 * "© swisstopo" must show. Vector styles from vectortiles.geo.admin.ch: the light base map has
 * building outlines from zoom 14 and house numbers from zoom 17; the aerial one is SWISSIMAGE.
 * Used where an address is checked: the desk address panel and the employee's home pin. Other maps
 * keep the PathWorks style. When geo.admin.ch cannot be reached, the maps fall back to that style.
 */
/** The full base map: building outlines from zoom 14, house numbers from zoom 17 (where an address is checked). */
export const SWISS_HOUSE_STYLE = 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.basemap.vt/style.json';
export const SWISS_LIGHT_STYLE = 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json';
export const SWISS_AERIAL_STYLE = 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.imagerybasemap.vt/style.json';
export const SWISS_CREDIT = '© swisstopo';

/** The smallest map the fallback needs (a MapLibre map). */
interface StyledMap {
  on(type: 'error', fn: (e: { error?: unknown }) => void): unknown;
  once(type: 'load', fn: () => void): unknown;
  setStyle(style: string): unknown;
}

/** Until the swisstopo style has loaded, an error swaps in the local style (offline, blocked host). */
export function fallBackTo(m: StyledMap, local: string, onFallback?: () => void): void {
  let loaded = false;
  let swapped = false;
  m.once('load', () => (loaded = true));
  m.on('error', () => {
    if (loaded || swapped) return;
    swapped = true;
    m.setStyle(local);
    onFallback?.();
  });
}
