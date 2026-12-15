/** Dashboard (A1, Cyprien 10 Dec): one list for every kind of work; badges and chips count the same rows. */
import { describe, expect, it } from 'vitest';
import { ROLE_ACCESS, type FleetCalendar, type Inbox, type TravelInbox } from '@pareto/parking/contract';
import type { AddressChangeRequest } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import { apiHandler } from '../../parking-api/test/support/handler.js';
import { chipCounts, menuCounts, ofSite, todoRows, todoSources } from '../src/lib/todo.js';

const fx = loadFixtures();
const api = apiHandler(fx);
const get = async <T,>(url: string, user = 'desk-mobility') => (await api.handle({ method: 'GET', url, headers: { 'X-Demo-User': user } })).body as T;

describe('to-do rows', () => {
  it('the role decides the kinds: parking for the desk, fleet for the fleet manager, trips and claims for HR', () => {
    expect(todoSources(ROLE_ACCESS.mobilityManager)).toEqual({ parking: true, fleet: true, travel: false });
    expect(todoSources(ROLE_ACCESS.hr)).toEqual({ parking: false, fleet: false, travel: true });
    expect(todoSources(ROLE_ACCESS.fleetManager)).toEqual({ parking: false, fleet: true, travel: false });
    expect(todoSources(ROLE_ACCESS.finance)).toEqual({ parking: false, fleet: false, travel: false });
  });

  it('puts requests, address changes, calls, fleet work and claims in one list, each counted once', async () => {
    const inbox = await get<Inbox>('/api/desk/inbox');
    const changes = await get<AddressChangeRequest[]>('/api/desk/address-changes?status=pending');
    const fleet = await get<FleetCalendar>('/api/fleet/calendar');
    const travel = await get<TravelInbox>('/api/travel/inbox');
    const rows = todoRows({ inbox, addressChanges: changes, fleet, travel, damage: travel.damage });
    const kinds = new Set(rows.map((r) => r.kind));
    expect(kinds.has('request')).toBe(true);
    expect(kinds.has('fleet')).toBe(true);
    expect(kinds.has('claim')).toBe(true);
    // No row twice; a follow-up call is a call row, not also a date row.
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(rows.filter((r) => r.kind === 'date' && r.due_.kind === 'followUp')).toHaveLength(0);
    expect(rows.filter((r) => r.kind === 'call')).toHaveLength(inbox.followUps?.length ?? 0);
    // Requests waiting on the employee stay out of To do.
    expect(rows.some((r) => r.kind === 'request' && r.item.waitingOn === 'employee')).toBe(false);
    // Address changes and "address to fix" share one chip.
    const c = chipCounts(rows);
    expect(c.address).toBe(rows.filter((r) => r.chips.includes('address')).length);
    // The menu's numbers are the list's.
    const n = menuCounts(rows);
    expect(n.dashboard).toBe(rows.length);
    expect(n.fleet).toBe(fleet.tiles.needsYou.items?.length ?? 0);
    // Sorted by due date, undated rows last.
    const dated = rows.filter((r) => r.due).map((r) => r.due!);
    expect(dated).toEqual([...dated].sort());
    // A site keeps its own rows and the rows with no site.
    const site = fx.company.sites[1]!.id;
    expect(ofSite(rows, site).every((r) => !r.siteId || r.siteId === site)).toBe(true);
  });
});
