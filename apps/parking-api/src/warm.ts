/**
 * ST10c (Cyprien 15 Dec): after the server starts, the months the heavy reports read are computed
 * in the background, one at a time, so the first desk user does not wait for them: the ledger
 * (finance, payroll), parking use's day figures and the insights' year copy of the current year.
 * Values the store kept (parking.kept) are only read back. Each month is its own read, with what it
 * loaded dropped after it (the cache budget holds); a request that comes meanwhile goes first.
 * PARKING_WARM=0 turns it off.
 */
import type { Service } from './service.js';
import { useParts, yearParts } from './routes/reports.js';
import { addDays, lastOfMonth } from './util.js';

const pause = () => new Promise<void>((r) => setImmediate(r));

export async function warmUp(svc: Service, log: (s: string) => void = console.log): Promise<void> {
  const t = Date.now();
  const db = svc.db;
  const today = svc.today();
  const y = today.slice(0, 4);
  const yesterday = addDays(today, -1);
  const months = Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
  for (const m of months) {
    if (svc.db !== db) return; // a reset: the new state starts cold
    await svc.withData(() => svc.ledger(m, true));
    await pause();
    // Parking use reads each month up to yesterday (the same windows as the report: kept under the same key).
    const a = `${m}-01`;
    const b = lastOfMonth(m) < yesterday ? lastOfMonth(m) : yesterday;
    if (a <= b) await svc.withData(() => useParts(svc, a, b));
    await pause();
  }
  if (svc.db !== db) return;
  await svc.withData(() => yearParts(svc, y));
  svc.dropLoaded();
  log(`warm-up: ${months.length} months of ${y} (ledger, parking use, insights) in ${Math.round((Date.now() - t) / 1000)} s`);
}
