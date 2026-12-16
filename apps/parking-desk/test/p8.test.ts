/** P8: the desk menu per role and the reception list filter. */
import { describe, expect, it } from 'vitest';
import { ROLE_ACCESS, type ReceptionRow } from '@pareto/parking/contract';
import { canSeePath } from '../src/lib/roles.js';
import { menuFor, flatMenu, groupOf } from '../src/lib/menu.js';
import { filterRows, gateIncidents, listView } from '../src/screens/Reception.js';
import type { Incident } from '@pareto/parking/types';

describe('menu per role', () => {
  const sees = (role: keyof typeof ROLE_ACCESS, path: string) => canSeePath(ROLE_ACCESS[role].see, path, role);
  it('reception sees only Reception', () => {
    for (const p of ['inbox', 'requests', 'rounds', 'occupancy', 'insights', 'climate', 'offers', 'setup', 'employees', 'crews', 'finance', 'company', 'onboarding', 'users', 'people']) expect(sees('reception', p), p).toBe(false);
    expect(sees('reception', 'reception')).toBe(true);
  });
  it('HR and finance see their screens; the mobility manager sees all', () => {
    expect(sees('hr', 'employees')).toBe(true);
    // Dashboard (10 Dec): HR lands on its dashboard (claims, payroll), still not on requests.
    expect(sees('hr', 'inbox')).toBe(true);
    expect(sees('hr', 'requests')).toBe(false);
    expect(sees('finance', 'inbox')).toBe(false);
    expect(sees('finance', 'climate')).toBe(true);
    expect(sees('finance', 'employees')).toBe(false);
    for (const p of ['inbox', 'reception', 'users', 'company']) expect(sees('mobilityManager', p)).toBe(true);
  });
  it('the fleet manager lands on Fleet (no Dashboard, Cyprien 11 Dec) and sees the fleet, not parking', () => {
    const m = flatMenu(menuFor(ROLE_ACCESS.fleetManager.see, 'fleetManager')).map((i) => i.path);
    expect(m[0]).toBe('fleet');
    expect(m).not.toContain('inbox');
    for (const p of ['fleet', 'fleet-vehicles', 'people']) expect(sees('fleetManager', p), p).toBe(true);
    // Cyprien 10 Dec (later): no trips and claims, no finance. Y10 (run 4): the fleet report is in the
    // fleet manager's menu; the API answers it without claims, costs per cost centre or employee ids.
    for (const p of ['requests', 'rounds', 'offers', 'employees', 'payroll', 'users', 'travel', 'finance', 'grants']) expect(sees('fleetManager', p), p).toBe(false);
    expect(sees('fleetManager', 'fleet-licences')).toBe(true);
    expect(m).toContain('fleet-report');
    expect(m).not.toContain('travel');
    // HR and the mobility manager land on it too; finance, the viewer and reception do not.
    expect(flatMenu(menuFor(ROLE_ACCESS.hr.see, 'hr'))[0]?.path).toBe('inbox');
    expect(flatMenu(menuFor(ROLE_ACCESS.finance.see, 'finance'))[0]?.path).not.toBe('inbox');
  });
  it('Martin (HR, run 3): Payroll is in HR\'s menu, not only behind the Dashboard link', () => {
    const hr = flatMenu(menuFor(ROLE_ACCESS.hr.see, 'hr')).map((i) => i.path);
    expect(hr).toContain('payroll');
    expect(flatMenu(menuFor(ROLE_ACCESS.fleetManager.see, 'fleetManager')).map((i) => i.path)).not.toContain('payroll');
  });
  it('car parks sit under Settings (Cyprien 10 Dec); commute offers in the Commute group (JM task 2, 15 Dec)', () => {
    expect(groupOf('offers')).toBe('parking');
    expect(groupOf('setup')).toBe('settings');
    const settings = menuFor(ROLE_ACCESS.mobilityManager.see, 'mobilityManager').groups.find((g) => g.id === 'settings');
    expect(settings?.items.map((i) => i.path)).toEqual(['onboarding', 'processes', 'setup', 'users']);
  });
  it('the viewer reads the four reports and nothing else (Q4)', () => {
    for (const p of ['insights', 'climate', 'finance', 'fleet-report']) expect(sees('viewer', p), p).toBe(true);
    for (const p of ['inbox', 'employees', 'people', 'payroll', 'fleet', 'fleet-vehicles', 'travel', 'crews', 'company']) expect(sees('viewer', p), p).toBe(false);
    expect(flatMenu(menuFor(ROLE_ACCESS.viewer.see, 'viewer')).map((i) => i.path).sort()).toEqual(['climate', 'finance', 'fleet-report', 'insights', 'survey']);
    // Fleet report stays where it was for the others.
    expect(sees('finance', 'fleet-report')).toBe(true);
    expect(sees('reception', 'fleet-report')).toBe(false);
  });
});

describe('reception list filter', () => {
  const rows: ReceptionRow[] = [
    { plate: 'VD 482 117', name: 'Ines Bovet', why: 'permit', space: '105' },
    { plate: null, name: 'J. Weber', why: 'visitor', hostName: 'Léa Favre', from: '10:00', to: '12:00' },
    { plate: 'VD 467 139', name: 'Daniel Morel', why: 'booking' },
  ];
  it('filters by kind and by plate or name, spaces ignored', () => {
    expect(filterRows(rows, 'visitor', '').map((r) => r.name)).toEqual(['J. Weber']);
    expect(filterRows(rows, 'all', 'vd482').map((r) => r.name)).toEqual(['Ines Bovet']);
    expect(filterRows(rows, 'all', 'favre').map((r) => r.name)).toEqual(['J. Weber']);
    expect(filterRows(rows, 'booking', 'ines')).toEqual([]);
  });

  it('run 5 W1: a plate lookup that found someone off the list shows the full list with no "Nobody matches" line', () => {
    const others = rows.filter((r) => r.name !== 'Ines Bovet');
    // Ines released today: not on the list, but the lookup found her (her card is shown above).
    expect(listView(others, 'all', 'VD 482 117', true)).toEqual({ rows: others, kept: false });
    // A search that finds nobody at all keeps the line.
    expect(listView(others, 'all', 'ZH 1', false)).toEqual({ rows: others, kept: true });
    // A match on the list narrows it, with no line.
    expect(listView(rows, 'all', 'vd482', true)).toEqual({ rows: [rows[0]], kept: false });
    expect(listView(rows, 'all', '', false)).toEqual({ rows, kept: false });
  });
});

describe('gate incidents', () => {
  const inc = (id: string, at: string, closedAt?: string): Incident => ({ id, at, by: 'desk-reception', carParkId: 'lhq-garage', plate: 'VD 512 330', kind: 'noRight', text: 'x', ...(closedAt ? { closedAt } : {}) });
  it('T-004: an incident still open from Friday stays on Monday; closed ones from earlier days leave', () => {
    const list = [inc('INC-3', '2026-12-14T07:10:00+01:00', '2026-12-14T07:20:00+01:00'), inc('INC-2', '2026-12-11T09:00:00+01:00', '2026-12-11T10:00:00+01:00'), inc('INC-1', '2026-12-11T08:00:00+01:00')];
    expect(gateIncidents(list, '2026-12-14').map((i) => i.id)).toEqual(['INC-3', 'INC-1']);
    expect(gateIncidents(list, undefined).map((i) => i.id)).toEqual(['INC-1']);
  });
});
