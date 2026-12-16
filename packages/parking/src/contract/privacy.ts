/**
 * What one employee may see of other people (T14). The parking API and the fixture API (mock
 * mode) run every answer to an employee through `forEmployee`, so both answer the same.
 *
 * - Desk users: the employee never learns which desk user did something. Any desk user id
 *   (history `by`, `decision.by`, a proof's `checkedBy`, a message author) reads `DESK_AUTHOR`,
 *   shown as "Mobility desk".
 * - The desk-side task card (`RequestDetail.task`: why it is in the inbox, what to check, what was
 *   asked, partner names) is not sent to the employee.
 * - Other employees: the routes themselves only send the caller's own data. Carpool is the one
 *   place people opted in: who invited you, or whom you invited, shows as first name and initial;
 *   full names once both accepted (`myCrewView`, `invitation`). `apps/parking-api/test/privacy-t14.test.ts`
 *   walks every employee route as each persona and fails on any other name, id, e-mail, plate or home address.
 * - Not covered: what the desk writes in free text (a reason, a message). The desk is told so on
 *   its compose box; nothing here rewrites it.
 */
import { DESK_AUTHOR } from './messages.js';

export { DESK_AUTHOR };

/** One employee's view of an answer: desk user ids read "desk", the desk task card is left out. */
export function forEmployee<T>(body: T, deskUserIds: ReadonlySet<string>): T {
  return scrub(body, deskUserIds) as T;
}

function scrub(v: unknown, desk: ReadonlySet<string>): unknown {
  if (typeof v === 'string') return desk.has(v) ? DESK_AUTHOR : v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, desk));
  if (!v || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'task' && x && typeof x === 'object' && 'reasons' in x) continue; // RequestDetail.task, desk only
    out[k] = scrub(x, desk);
  }
  return out;
}
