/** The colours live in @pareto/reach (shared with the parking report); the page sets them as CSS variables. */
import { PALETTE } from '@pareto/reach/palette';

export { PALETTE, rgba, type Swatch } from '@pareto/reach/palette';

export function applyPalette(root: HTMLElement = document.documentElement): void {
  for (const [k, v] of Object.entries(PALETTE)) root.style.setProperty(`--${k}`, v);
}
