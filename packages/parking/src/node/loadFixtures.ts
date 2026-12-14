/**
 * Loads data/demo/ from disk (Node only; the browser loads the same files through Vite).
 */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeEvent } from '@pareto/reach/wire';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withConsistentHours, withEmployment, withProfiles, type BusinessTripFile, type EmployeesFile, type FleetFile, type EmploymentFile, type Fixtures, type HectaresFile, type ParetoFile, type PrismFile, type ProfilesFile, type RoutingFile, type TripFile } from '../fixtures.js';

/** Prism fields read, by path (the recorded files do not change while the API runs). */
const prismCache = new Map<string, PrismFile | null>();

export const DEMO_DIR = fileURLToPath(new URL('../../../../data/demo/', import.meta.url));

/** Ids and dates come from request paths: only plain names reach the file system. */
const SAFE = /^[A-Za-z0-9-]+$/;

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
    // The HR staff list with what each person declared (profiles.json, K5) and joiners' and leavers' dates (employment.json, T13).
    employees: withEmployment(withProfiles(need<EmployeesFile>('employees.json'), read<ProfilesFile>(dir, 'profiles.json')), read<EmploymentFile>(dir, 'employment.json')),
    commutes: need('commutes.json'),
    seed: need('seed.json'),
    // Read once per site: a whole field is large, and every climate PDF reads it.
    prism: (siteId) => {
      const p = join(dir, `prism-${siteId}.json.gz`);
      if (!SAFE.test(siteId) || !existsSync(p)) return Promise.resolve(null);
      let file = prismCache.get(p);
      if (!file) {
        const { wire, ...head } = JSON.parse(gunzipSync(readFileSync(p)).toString('utf8')) as Omit<PrismFile, 'field'> & { wire: string };
        const ev = decodeEvent(wire);
        file = ev.t === 'field' ? { ...head, field: ev.field } : null;
        prismCache.set(p, file);
      }
      return Promise.resolve(file);
    },
    hectares: async (siteId) => (SAFE.test(siteId) ? read<HectaresFile>(dir, `hectares-${siteId}.json`) : null),
    trip: async (persona, date) => (SAFE.test(persona) && /^\d{4}-\d{2}-\d{2}$/.test(date) ? read<TripFile>(dir, `trips/${persona}-${date}.json`) : null),
    fleet: read<FleetFile>(dir, 'fleet.json'),
    routing: read<RoutingFile>(dir, 'routing.json'),
    businessTrip: async (fromId, placeId) => (SAFE.test(fromId) && SAFE.test(placeId) ? read<BusinessTripFile>(dir, `business-trips/${fromId}--${placeId}.json`) : null),
    pareto: async (persona) => {
      const f = SAFE.test(persona) ? await read<ParetoFile>(dir, `pareto/${persona}.json`) : null;
      return f ? withConsistentHours(f) : null;
    },
  };
}
