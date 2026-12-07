import type { PathsPlace } from '@pareto/paths/types';
import { samePlace } from './url.js';

/**
 * The places chosen lately, kept in this browser only (never sent anywhere), to choose them
 * again in one touch. Points of the map and the traveller's own position are not kept.
 */
const KEY = 'paths.recent';
const MAX = 5;

export function recents(): PathsPlace[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as PathsPlace[];
    return Array.isArray(v) ? v.filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lon)).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function remember(p: PathsPlace): void {
  if (p.kind === 'point' || !p.name) return;
  try {
    localStorage.setItem(KEY, JSON.stringify([p, ...recents().filter((r) => !samePlace(r, p))].slice(0, MAX)));
  } catch {
    // A browser that refuses storage simply has no recent places.
  }
}

export function forget(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
