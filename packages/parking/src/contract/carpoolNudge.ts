/**
 * POST /api/desk/carpool/nudge (K4), one implementation for the parking API and the fixture API.
 * The desk asks the people of an insights carpool corridor who have not opted in yet to do so.
 * Each person gets `Employee.carpoolNudge` (the employee app shows it as an invitation); nobody
 * is told who else was asked, and opted-in people are not asked again.
 */
import type { DeskUserId, Employee, EmployeeId, IsoDateTime } from '../types.js';
import type { CarpoolCorridor, CarpoolNudgeBody, CarpoolNudgeResult } from './dto.js';
import { carpoolNudgeNews } from './deskNews.js';
import type { News } from './notify.js';

export interface NudgeStore {
  now: IsoDateTime;
  /** Corridors of the site as the desk sees them (with member ids). */
  corridors(siteId: string): CarpoolCorridor[];
  employee(id: EmployeeId): Employee | undefined;
  putEmployee(e: Employee): void;
  /** U5: tell each person asked (a news card and the e-mail in the outbox), so the desk sees what was sent. */
  tell?(news: News): void;
  fail(status: number, code: string, message: string): never;
}

/** The people of a corridor: every member of its possible crews, once each. */
export function corridorPeople(c: CarpoolCorridor): EmployeeId[] {
  return [...new Set(c.crews.flat())];
}

export function nudgeCorridor(st: NudgeStore, body: Partial<CarpoolNudgeBody> | undefined, by: DeskUserId): CarpoolNudgeResult {
  if (!body || typeof body.siteId !== 'string' || typeof body.corridorId !== 'string') return st.fail(400, 'badRequest', 'siteId and corridorId are required');
  if (body.text !== undefined && (typeof body.text !== 'object' || body.text === null || typeof body.text.fr !== 'string')) return st.fail(400, 'badRequest', 'text is a localized text with at least fr');
  const corridor = st.corridors(body.siteId).find((c) => c.id === body.corridorId);
  if (!corridor) return st.fail(404, 'notFound', `corridor ${body.corridorId} not found`);
  let sent = 0;
  let alreadyIn = 0;
  for (const id of corridorPeople(corridor)) {
    const e = st.employee(id);
    if (!e) continue;
    if (e.carpool?.optedIn) {
      alreadyIn++;
      continue;
    }
    st.putEmployee({ ...e, carpoolNudge: { at: st.now, by, siteId: body.siteId, corridorId: corridor.id, ...(body.text ? { text: body.text } : {}) } });
    st.tell?.(carpoolNudgeNews(e.id, body.text));
    sent++;
  }
  return { sent, alreadyIn };
}
