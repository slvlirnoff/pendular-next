/**
 * The entry of the embed script: defines <paths-planner> once, and remembers which server the
 * script came from (the default Paths server of every widget on the page).
 */
import { PathsPlanner } from './element.js';

export { PathsPlanner };
export { FIELDS, DEFAULTS, PALETTES, changedAttributes, type Settings } from './config.js';

try {
  PathsPlanner.scriptOrigin = new URL(import.meta.url).origin;
} catch {
  /* an inline copy: the page's own server */
}
if (!customElements.get('paths-planner')) customElements.define('paths-planner', PathsPlanner);

declare global {
  interface HTMLElementTagNameMap {
    'paths-planner': PathsPlanner;
  }
}
