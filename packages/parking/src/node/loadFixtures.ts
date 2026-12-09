/**
 * Loads data/demo/ from disk (Node only; the browser loads the same files through Vite).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Fixtures, HectaresFile, ParetoFile, TripFile } from '../fixtures.js';

export const DEMO_DIR = fileURLToPath(new URL('../../../../data/demo/', import.meta.url));

function read<T>(dir: string, name: string): T | null {
  const p = join(dir, name);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : null;
}

export function loadFixtures(dir: string = DEMO_DIR): Fixtures {
  const need = <T>(name: string): T => {
    const x = read<T>(dir, name);
    if (!x) throw new Error(`${join(dir, name)} is missing: run pnpm demo:synth`);
    return x;
  };
  return {
    company: need('company.json'),
    employees: need('employees.json'),
    commutes: need('commutes.json'),
    seed: need('seed.json'),
    hectares: async (siteId) => read<HectaresFile>(dir, `hectares-${siteId}.json`),
    trip: async (persona, date) => read<TripFile>(dir, `trips/${persona}-${date}.json`),
    pareto: async (persona) => read<ParetoFile>(dir, `pareto/${persona}.json`),
  };
}
