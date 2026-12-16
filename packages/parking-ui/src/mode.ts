/**
 * Demo or production (split of 14 Dec 2026). The API says which in GET /api/health; each app reads it
 * once before it renders (`loadServerMode`). Production: a real company, the session cookie decides who
 * is signed in, no ?as=, no ?sim=, no role switcher, demo box, clock control or reset.
 */
import type { Health } from '@pareto/parking/contract';

export interface ServerMode {
  mode: 'demo' | 'production';
  signIn?: Health['signIn'];
}

let current: ServerMode = { mode: 'demo' };
let health: Health | null = null;

/** Asks the API once; an API that cannot be reached (offline) counts as the demo. */
export async function loadServerMode(): Promise<ServerMode> {
  try {
    const r = await fetch('/api/health', { headers: { accept: 'application/json' } });
    if (r.ok) {
      const h = (await r.json()) as Health;
      health = h;
      current = { mode: h.mode === 'production' ? 'production' : 'demo', ...(h.signIn ? { signIn: h.signIn } : {}) };
    }
  } catch {
    /* demo */
  }
  return current;
}

/** The API's whole health answer (null: not reached), e.g. for the usage statistics (`stats`). */
export function serverHealth(): Health | null {
  return health;
}

export function serverMode(): ServerMode {
  return current;
}

export function isProduction(): boolean {
  return current.mode === 'production';
}
