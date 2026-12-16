/**
 * A3: what a read showed, for its audit line: how many people a list held, whose data a page was,
 * whether it was health data, and the hash of a file's bytes. Generic over the answers' shapes;
 * a route that knows better can be added to `PEOPLE_KEYS` or pass its own facts.
 */
import { AUDIT_PEOPLE, isHealthOffer, type AuditSensitive } from '@pareto/parking/contract';
import type { EmployeeId } from '@pareto/parking/types';

const LIST_KEYS = ['rows', 'items', 'people', 'requests', 'employees', 'grants', 'claims', 'trips', 'bookings', 'contacts', 'events', 'list', 'results', 'crews'] as const;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Uint8Array);

/** People shown and their ids when the answer says (a page about one person, a request, a grant). */
export function readFacts(out: unknown): { count?: number; people: EmployeeId[]; sensitive: AuditSensitive[] } {
  const people = new Set<EmployeeId>();
  const sensitive = new Set<AuditSensitive>();
  let count: number | undefined;
  if (Array.isArray(out)) count = out.length;
  else if (isObj(out)) {
    for (const k of LIST_KEYS) {
      const v = out[k];
      if (Array.isArray(v)) {
        count = v.length;
        break;
      }
    }
    const one = (x: unknown) => {
      if (!isObj(x)) return;
      if (typeof x.employeeId === 'string') people.add(x.employeeId);
      if (isHealthOffer(x.offerId) || x.reducedMobility === true) sensitive.add('health');
    };
    one(out);
    // R2 (A-03): a reply that hides ids (reception's plate and name look-ups) still says whose data it showed.
    const hidden = (out as Record<symbol, unknown>)[AUDIT_PEOPLE];
    if (Array.isArray(hidden)) for (const p of hidden) if (typeof p === 'string') people.add(p);
    for (const k of ['request', 'grant', 'claim', 'trip', 'booking'] as const) one(out[k]);
    for (const k of ['employee', 'person'] as const) {
      const e = out[k];
      if (isObj(e) && typeof e.id === 'string' && /^E-/.test(e.id)) people.add(e.id);
    }
  }
  return { ...(count !== undefined ? { count } : {}), people: [...people], sensitive: [...sensitive] };
}

/** SHA-256 of what a file export sent, hex. */
export async function bytesHash(bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
