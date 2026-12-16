/**
 * R3 (run 5 desk screens): an HR upload changes only the columns it maps and tells a moved person;
 * a last working day reaches the person; reception's name search ranks people allowed today first
 * and says when it cut the list; the fleet calendar's bars carry what the booking panel shows.
 */
import { describe, expect, it } from 'vitest';
import { plateLookup, type EmployeeDetail, type NotificationList, type PlateLookup } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Employee } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const MOVER = 'E-0018';

async function app() {
  const api = await openApp(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown, as = DESK) => {
    const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return { api, call };
}

describe('R3 HR upload (C-05)', () => {
  it('keeps fields the file has no column for and tells a moved person', async () => {
    const { api, call } = await app();
    const e = api.service.db.get('employees', MOVER)!;
    api.service.db.put('employees', { ...e, internalPhone: '+41 21 555 01 18', mobilePhone: '+41 79 555 01 18' } as Employee);
    const up = await call('POST', '/api/employees/upload', { csv: `id;site;address;postcode;town\n${MOVER};${e.siteId};Rue de Bourg 27;1003;Lausanne\n` });
    expect(up.status).toBe(200);
    const after = (await call<EmployeeDetail>('GET', `/api/employees/${MOVER}`)).body.employee;
    expect(after.home.address).toBe('Rue de Bourg 27');
    expect(after).toMatchObject({ internalPhone: '+41 21 555 01 18', mobilePhone: '+41 79 555 01 18', department: e.department, contractPct: e.contractPct });
    const news = (await call<NotificationList>('GET', '/api/me/notifications', undefined, MOVER)).body.items;
    expect(news.find((n) => n.title.en === 'Address updated from the HR file')).toMatchObject({ from: 'desk' });
  });
});

describe('R3 last working day (H-03)', () => {
  it('a set last day is news for the person; a dry run is not', async () => {
    const { call } = await app();
    const id = 'E-0019';
    const before = (await call<NotificationList>('GET', '/api/me/notifications', undefined, id)).body.items.length;
    expect((await call('POST', `/api/employees/${id}/leave`, { lastDay: '2027-02-26', dryRun: true })).status).toBe(200);
    expect((await call<NotificationList>('GET', '/api/me/notifications', undefined, id)).body.items.length).toBe(before);
    expect((await call('POST', `/api/employees/${id}/leave`, { lastDay: '2027-02-26' })).status).toBe(200);
    const items = (await call<NotificationList>('GET', '/api/me/notifications', undefined, id)).body.items;
    expect(items.find((n) => n.title.en === 'Last working day set')?.body.en).toContain('26 February 2027');
  });
});

describe('R3 reception name search (R-05)', () => {
  const person = (id: string, lastName: string, plate?: string): Employee => ({ ...fx.employees.employees[0]!, id, firstName: `P${id}`, lastName, siteId: 'lausanne-hq', vehicles: plate ? [{ plate, kind: 'car' }] : [], declared: { ...fx.employees.employees[0]!.declared, plates: [] } }) as Employee;
  const staff = Array.from({ length: 11 }, (_, i) => person(`X-${i}`, 'Muster', `VD ${100 + i}`));

  it('puts people allowed today first and says how many matched when it cuts at 8', () => {
    const rows = [{ plate: 'VD 110', employeeId: 'X-10', name: 'PX-10 Muster', why: 'permit', carParkId: 'lhq-garage', part: 'full' }] as never[];
    const r = plateLookup('muster', '2026-12-09', rows, staff, { siteIds: ['lausanne-hq'] }) as PlateLookup;
    expect(r.matches).toHaveLength(8);
    expect(r.total).toBe(11);
    expect(r.matches![0]).toMatchObject({ name: 'PX-10 Muster', allowedToday: true });
  });

  it('does not show a plate valid from tomorrow as today’s plate', () => {
    const e = { ...person('Y-1', 'Solo'), vehicles: [{ plate: 'VD 1', kind: 'car' }, { plate: 'VD 2', kind: 'car' }] } as Employee;
    const r = plateLookup('solo', '2026-12-09', [], [e], { siteIds: ['lausanne-hq'], laterPlates: [{ plate: 'VD 1', employeeId: 'Y-1', from: '2026-12-10' }] });
    expect(r.found?.plate).toBe('VD 2');
    const only = plateLookup('solo', '2026-12-09', [], [{ ...e, vehicles: [{ plate: 'VD 1', kind: 'car' }] } as Employee], { siteIds: ['lausanne-hq'], laterPlates: [{ plate: 'VD 1', employeeId: 'Y-1', from: '2026-12-10' }] });
    expect(only.found).toMatchObject({ plate: 'VD 1', plateFrom: '2026-12-10' });
  });
});

describe('R3 fleet calendar (T-46)', () => {
  it('booking bars carry the surname, department and pick-up facts', async () => {
    const { call } = await app();
    const cal = (await call('GET', '/api/fleet/calendar?from=2026-12-07&to=2026-12-11', undefined, 'desk-fleet')).body;
    const bar = cal.rows.flatMap((r: any) => r.bars).find((b: any) => b.kind === 'booking');
    expect(bar).toBeTruthy();
    expect(bar.lastName).toBeTruthy();
    expect(bar.department).toBeTruthy();
    expect(bar.label).toContain(bar.lastName);
  });

  it('says who made a booking: the person from their trip, or the desk by name (run 5, T-001)', async () => {
    const { call } = await app();
    const bars = async () => (await call('GET', '/api/fleet/calendar?from=2026-12-07&to=2026-12-18', undefined, 'desk-fleet')).body.rows.flatMap((r: any) => r.bars);
    const own = (await bars()).find((b: any) => b.id === 'FB-00424');
    expect(own.booked).toEqual({ at: '2026-12-07T09:45:00+01:00', by: 'self', fromTrip: true }); // when the car was chosen on BT-00424 (T-003)
    const made = await call('POST', '/api/fleet/bookings', { employeeId: 'E-0001', categoryId: 'large-ev', from: '2026-12-15T09:00:00+01:00', to: '2026-12-15T12:00:00+01:00', channel: 'phone' }, 'desk-mobility');
    expect(made.status).toBe(200);
    const desk = (await bars()).find((b: any) => b.id === made.body.id);
    expect(desk.booked.by).toBe('desk');
    expect(desk.booked.deskName).toBe('Claire Dubois');
  });
});
