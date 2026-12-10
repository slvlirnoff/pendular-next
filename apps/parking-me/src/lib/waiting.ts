/**
 * What waits on the person, counted one way for every badge (10 Dec 2026, Cyprien: "any place
 * where an action of the user is needed should have a badge, reflected in the menu item / tab and
 * in the tab header of the page"). A badge counts things to do, never news:
 *
 *   carpool    invitations to answer, colleagues who ask me for a ride (I drive)
 *   requests   requests where the desk waits for my answer, or with desk messages not read
 *   claims     done work trips with a refund to claim
 *   messages   desk messages not read in my general thread (outside any request)
 *
 * The count climbs from the item to its sub-tab, then to its sidebar item or bottom tab. Today
 * lists them all ("Waiting for you") and has no badge of its own.
 */
import type { CarpoolInvitation, MyCrew, MyRequest } from '@pareto/parking/contract';
import { useRoute } from '@pareto/parking-ui';
import { toAnswer } from './carpool.js';
import { useModules } from './modules.js';

export interface Waiting {
  carpool: number;
  requests: number;
  claims: number;
  messages: number;
}

/** Requests that wait on me: the desk asked something, offered a space, or wrote and I have not read it. */
export const requestsWaiting = (rs: MyRequest[]) => rs.filter((r) => r.waitingOn === 'employee' || (r.unread ?? 0) > 0);

/** Passengers who asked to ride with me, waiting for my answer (I drive). */
export const rideAsks = (crew: MyCrew | null) => (crew?.me === 'driver' ? crew.passengers.filter((p) => p.state === 'asked') : []);

export function waitingOf(x: { invitations: CarpoolInvitation[]; crew: MyCrew | null; requests: MyRequest[]; toClaim: number; unreadDesk: number }, mods: { carpool: boolean; travelExpense: boolean }): Waiting {
  return {
    carpool: mods.carpool ? toAnswer(x.invitations).length + rideAsks(x.crew).length : 0,
    requests: requestsWaiting(x.requests).length,
    claims: mods.travelExpense ? x.toClaim : 0,
    messages: x.unreadDesk,
  };
}

export function useWaiting(): Waiting {
  const mods = useModules();
  const inv = useRoute('GET /api/me/carpool-invitations', {});
  const crew = useRoute('GET /api/me/carpool/crew', {});
  const req = useRoute('GET /api/me/requests', {});
  const home = useRoute('GET /api/me/home', { query: { days: 2 } });
  const thread = useRoute('GET /api/me/desk-thread', {});
  return waitingOf(
    {
      invitations: inv.state === 'ok' ? inv.data : [],
      crew: crew.state === 'ok' ? crew.data : null,
      requests: req.state === 'ok' ? req.data : [],
      toClaim: home.state === 'ok' ? (home.data.tripsToClaim ?? 0) : 0,
      unreadDesk: thread.state === 'ok' ? thread.data.unread : 0,
    },
    mods,
  );
}
