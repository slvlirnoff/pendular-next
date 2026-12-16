/** P4: due this week, calls to follow up, desk threads and last contact, from stored data only. */
import { describe, expect, it } from 'vitest';
import { inboxExtras } from '../src/contract/index.js';
import type { Contact, DeskThreadMessage, Grant, ParkingRequest, RequestMessage } from '../src/types.js';

const who = (id: string) => ({ id, name: `Name ${id}`, department: 'R&D', siteId: id === 'E-9' ? 'other' : 'hq' });
const grant = (g: Partial<Grant>): Grant => ({ id: 'G-1', requestId: 'R-1', employeeId: 'E-1', offerId: 'o', kind: 'permit', from: '2026-01-01', to: '2026-12-31', ...g }) as Grant;
const base = { today: '2026-12-09', now: '2026-12-09T10:00:00+01:00', requests: [] as ParkingRequest[], messages: [] as RequestMessage[], contacts: [] as Contact[], grants: [] as Grant[], deskThread: [] as DeskThreadMessage[], items: [], who, offerName: () => ({ fr: 'o', en: 'o', de: 'o', it: 'o' }), acceptWithinDays: 7 };

describe('P4 inbox extras', () => {
  it('due this week: reviews, conditions not met, temporary attributions and leaves ending, calls to return; not year ends', () => {
    const x = inboxExtras({
      ...base,
      grants: [
        grant({ id: 'G-review', reviewOn: '2026-12-11' }),
        grant({ id: 'G-cond', condition: { document: 'other', by: '2026-12-08', ifMissing: 'remind' } }),
        grant({ id: 'G-met', condition: { document: 'other', by: '2026-12-10', ifMissing: 'remind', metAt: '2026-12-01T10:00:00Z' } }),
        grant({ id: 'G-temp', to: '2026-12-14' }),
        grant({ id: 'G-far', reviewOn: '2026-12-20' }),
        grant({ id: 'G-leave', suspensions: [{ from: '2026-11-01', to: '2026-12-12', reason: 'leave', at: '', by: 'd' }] }),
        grant({ id: 'G-other-site', employeeId: 'E-9', reviewOn: '2026-12-10' }),
      ],
      contacts: [{ id: 'C-1', employeeId: 'E-2', channel: 'phone', direction: 'in', at: '2026-12-09T09:12:00+01:00', by: 'desk-mobility', loggedAt: '', summary: 'Asks about the waitlist', followUp: { on: '2026-12-10' } }],
      siteId: 'hq',
    });
    expect(x.due.map((d) => `${d.kind}:${d.grantId ?? d.contactId}`)).toEqual(['condition:G-cond', 'followUp:C-1', 'review:G-review', 'suspensionEnds:G-leave', 'grantEnds:G-temp']);
    expect(x.tiles.dueThisWeek).toEqual({ total: 5, conditions: 1, reviews: 1, ends: 2, followUps: 1 });
    expect(x.followUps.map((c) => c.id)).toEqual(['C-1']);
    expect(x.tiles.followUps.total).toBe(1);
  });

  it('last contact is the newest of calls, request messages and the desk thread, with unread from the person', () => {
    const x = inboxExtras({
      ...base,
      requests: [{ id: 'R-1', employeeId: 'E-1' } as ParkingRequest],
      contacts: [{ id: 'C-1', employeeId: 'E-1', channel: 'phone', direction: 'out', at: '2026-12-08T09:00:00+01:00', by: 'desk-mobility', loggedAt: '', summary: 'Called back' }],
      messages: [{ id: 'M-1', requestId: 'R-1', from: 'employee', by: 'E-1', at: '2026-12-09T08:00:00+01:00', kind: 'text', body: 'why was 14 Dec refused?' }],
      deskThread: [{ id: 'T-1', employeeId: 'E-1', from: 'employee', by: 'E-1', at: '2026-12-07T08:00:00+01:00', body: 'Hello' }],
    });
    expect(x.lastContact.get('E-1')).toMatchObject({ channel: 'message', direction: 'in', unread: 2, excerpt: 'why was 14 Dec refused?' });
    expect(x.threads).toHaveLength(1);
    expect(x.threads[0]).toMatchObject({ unread: 1, excerpt: 'Hello' });
  });
});
