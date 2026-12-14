/**
 * Mock mode in the browser: the demo fixtures loaded through Vite, answered by the fixture API,
 * behind the same typed client. Turned on with ?mock=1 (kept for the session).
 */
import { createFixtureApi, fixtureFetch, type FetchLike } from '@pareto/parking/contract';
import { isProduction, MOCK_BUILT } from './mode.js';
import { withConsistentHours, type CompanyFile, type CommutesFile, type EmployeesFile, type Fixtures, type HectaresFile, type ParetoFile, type ProfilesFile, type SeedFile, type TripFile, withProfiles, withEmployment, type EmploymentFile, type FleetFile, type BusinessTripFile } from '@pareto/parking/fixtures';

export function isMockMode(): boolean {
  if (!MOCK_BUILT || isProduction()) return false;
  // B8 (Y12): ?mock=1 also counts after the hash ("#today?mock=1"), so the employee app shows the
  // offline banner however the link was written.
  const hashQuery = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : '';
  const q = new URLSearchParams(location.search).get('mock') ?? new URLSearchParams(hashQuery).get('mock');
  if (q === '1') sessionStorage.setItem('pendular.mock', '1');
  if (q === '0') sessionStorage.removeItem('pendular.mock');
  return sessionStorage.getItem('pendular.mock') === '1';
}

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

const json = async <T>(p: Promise<{ default: unknown }>): Promise<T | null> => {
  try {
    return (await p).default as T;
  } catch {
    return null;
  }
};

export async function loadBrowserFixtures(): Promise<Fixtures> {
  const [company, employees, commutes, seed, profiles, employment, fleet] = await Promise.all([
    import('../../../data/demo/company.json'),
    import('../../../data/demo/employees.json'),
    import('../../../data/demo/commutes.json'),
    import('../../../data/demo/seed.json'),
    json<ProfilesFile>(import('../../../data/demo/profiles.json')),
    json<EmploymentFile>(import('../../../data/demo/employment.json')),
    // F0: pool vehicles, places, fleet and trip history.
    json<FleetFile>(import('../../../data/demo/fleet.json')),
  ]);
  return {
    company: company.default as unknown as CompanyFile,
    employees: withEmployment(withProfiles(employees.default as unknown as EmployeesFile, profiles), employment),
    commutes: commutes.default as unknown as CommutesFile,
    seed: seed.default as unknown as SeedFile,
    hectares: (siteId) => json<HectaresFile>(import(`../../../data/demo/hectares-${siteId}.json`)),
    trip: (persona, date) => json<TripFile>(import(`../../../data/demo/trips/${persona}-${date}.json`)),
    fleet,
    // F0: recorded business trips (F3); every file of the folder, found at build time.
    businessTrip: async (fromId, placeId) => {
      const files = import.meta.glob<{ default: unknown }>('../../../data/demo/business-trips/*.json');
      const load = files[`../../../data/demo/business-trips/${fromId}--${placeId}.json`];
      return load ? json<BusinessTripFile>(load()) : null;
    },
    pareto: async (persona) => {
      const f = await json<ParetoFile>(import(`../../../data/demo/pareto/${persona}.json`));
      return f ? withConsistentHours(f) : null;
    },
  };
}

/** A fetch that answers from the fixtures; the fixtures load on first use. Absent from VITE_PARKING_MOCK=0 builds. */
export const mockFetch: () => FetchLike = MOCK_BUILT
  ? fixturesFetch
  : () => async () => {
      throw new Error('Mock mode is not in this build');
    };

function fixturesFetch(): FetchLike {
  let api: Promise<ReturnType<typeof createFixtureApi>> | null = null;
  return async (url, init) => {
    // The API's own starting state (seed.json and its year of history), so mock mode shows the
    // API's numbers (R4); lazy, it only loads in mock mode.
    api ??= loadBrowserFixtures().then(async (fx) => {
      const { seedFileOf } = await import('../../../apps/parking-api/src/seed.js');
      return createFixtureApi(fx, { seed: seedFileOf(fx) });
    });
    return fixtureFetch(await api)(url, init);
  };
}
