/**
 * Browser flags kept for the session. The in-browser mock (?mock=1) was dropped on 15 Dec 2026 (MK):
 * every screen talks to the parking API.
 */
import { isProduction } from './mode.js';

/**
 * S0 (organic usage simulation): ?sim=1 (kept for the session) hides the demo's role switchers and
 * clock controls, so an agent playing one person stays that person and the director alone moves time.
 */
export function isSimMode(): boolean {
  if (typeof location === 'undefined' || isProduction()) return false;
  const hashQuery = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : '';
  const q = new URLSearchParams(location.search).get('sim') ?? new URLSearchParams(hashQuery).get('sim');
  if (q === '1') sessionStorage.setItem('pendular.sim', '1');
  if (q === '0') sessionStorage.removeItem('pendular.sim');
  return sessionStorage.getItem('pendular.sim') === '1';
}
