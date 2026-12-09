/**
 * Mock mode in the browser: the demo fixtures loaded through Vite, answered by the fixture API,
 * behind the same typed client. Turned on with ?mock=1 (kept for the session).
 */
import { createFixtureApi, fixtureFetch, type FetchLike } from '@pareto/parking/contract';
import type { CompanyFile, CommutesFile, EmployeesFile, Fixtures, HectaresFile, ParetoFile, SeedFile, TripFile } from '@pareto/parking/fixtures';

export function isMockMode(): boolean {
  const q = new URLSearchParams(location.search).get('mock');
  if (q === '1') sessionStorage.setItem('pendular.mock', '1');
  if (q === '0') sessionStorage.removeItem('pendular.mock');
  return sessionStorage.getItem('pendular.mock') === '1';
}

const json = async <T>(p: Promise<{ default: unknown }>): Promise<T | null> => {
  try {
    return (await p).default as T;
  } catch {
    return null;
  }
};

export async function loadBrowserFixtures(): Promise<Fixtures> {
  const [company, employees, commutes, seed] = await Promise.all([
    import('../../../data/demo/company.json'),
    import('../../../data/demo/employees.json'),
    import('../../../data/demo/commutes.json'),
    import('../../../data/demo/seed.json'),
  ]);
  return {
    company: company.default as unknown as CompanyFile,
    employees: employees.default as unknown as EmployeesFile,
    commutes: commutes.default as unknown as CommutesFile,
    seed: seed.default as unknown as SeedFile,
    hectares: (siteId) => json<HectaresFile>(import(`../../../data/demo/hectares-${siteId}.json`)),
    trip: (persona, date) => json<TripFile>(import(`../../../data/demo/trips/${persona}-${date}.json`)),
    pareto: (persona) => json<ParetoFile>(import(`../../../data/demo/pareto/${persona}.json`)),
  };
}

/** A fetch that answers from the fixtures; the fixtures load on first use. */
export function mockFetch(): FetchLike {
  let api: Promise<ReturnType<typeof createFixtureApi>> | null = null;
  return async (url, init) => {
    api ??= loadBrowserFixtures().then((fx) => createFixtureApi(fx));
    return fixtureFetch(await api)(url, init);
  };
}
