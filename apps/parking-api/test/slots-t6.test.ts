/**
 * T6: company slots in the API and mock mode. The Book screen lists the person's own shift slot
 * first and spaces left per slot (the same in both), a slot not sold at a car park is refused,
 * a booking and a release carry their slot, and a night and an afternoon booking share a space.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { companyConfigOf, visibleTo, withPlaceSlots } from '@pareto/parking';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

function realApi(): Call {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    try {
      const r = await api.handle({ method, url: path, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
      return { status: r.status, body: r.body };
    } catch (e) {
      return { status: (e as { status?: number }).status ?? 500, body: { error: String(e) } };
    }
  };
}

// Renens: a night-shift worker and an office worker (from the demo staff).
const night = fx.employees.employees.find((e) => e.siteId === 'renens' && e.workPattern.shiftId === 'night')!;
const office = fx.employees.employees.find((e) => e.siteId === 'renens' && !e.workPattern.shiftId)!;

describe('company slots (T6)', () => {
  it('each car park sells its own slots; shift slots follow the site shifts; release rules sit on the release offer', () => {
    // Cyprien 10 Dec: slots belong to the car park, release rules to the release offer.
    const cfg = withPlaceSlots(companyConfigOf(fx.company.company), fx.company);
    expect(cfg.slotTypes.map((s) => s.id)).toEqual(['full', 'am', 'pm', 'early', 'late', 'night']);
    expect(cfg.slotTypes.find((s) => s.id === 'night')!.carParkIds).toEqual(['renens-lot', 'prail-renens']);
    for (const s of cfg.slotTypes.filter((x) => x.shiftId)) {
      const shift = fx.company.sites.flatMap((x) => x.shifts).find((x) => x.id === s.shiftId)!;
      expect([s.from, s.to]).toEqual([shift.start, shift.end]);
    }
    expect(cfg.release).toEqual({ partial: true, splitOnRebook: true });
    expect(fx.company.offers.find((o) => o.type === 'release')!.releaseRules).toEqual({ partial: true, splitOnRebook: true });
  });

  it('a shift slot opened to everyone on one car park shows to office staff there only', () => {
    const cps = fx.company.carParks.map((cp) => (cp.id === 'renens-lot' ? { ...cp, slots: cp.slots!.map((s) => (s.id === 'night' ? { ...s, openToAll: true } : s)) } : cp));
    const cfg = withPlaceSlots(companyConfigOf(fx.company.company), { ...fx.company, carParks: cps });
    const office = { workPattern: { shiftId: undefined } } as never;
    expect(visibleTo(cfg.slotTypes.find((s) => s.id === 'night')!, cfg, office)).toBe(true);
    expect(visibleTo(cfg.slotTypes.find((s) => s.id === 'late')!, cfg, office)).toBe(false);
    // Park and Rail keeps its own night slot, for night workers only.
    const prail = cfg.slotTypes.find((s) => s.id === 'night@prail-renens')!;
    expect(prail.carParkIds).toEqual(['prail-renens']);
    expect(visibleTo(prail, cfg, office)).toBe(false);
  });

  it('Book shows the night-shift worker their slot first; an office worker sees no shift slots; mock mode agrees', async () => {
    const api = realApi();
    const mock = mockApi();
    for (const e of [night, office]) {
      const path = `/api/me/calendar?month=2026-12&carParkId=renens-lot`;
      const [a, m] = await Promise.all([api(path, e.id), mock(path, e.id)]);
      expect(a.status).toBe(200);
      expect(m.body.slots).toEqual(a.body.slots);
      expect(m.body.release).toEqual(a.body.release);
      const open = (c: any) => c.days.filter((d: any) => d.book.state === 'free' || d.book.state === 'waitlist').map((d: any) => [d.date, d.book.leftBySlot]);
      expect(open(m.body).slice(0, 5)).toEqual(open(a.body).slice(0, 5));
    }
    const ids = async (e: typeof night) => (await api(`/api/me/calendar?month=2026-12&carParkId=renens-lot`, e.id)).body.slots.map((s: any) => s.id);
    expect(await ids(night)).toEqual(['night', 'full', 'am', 'pm']);
    expect(await ids(office)).toEqual(['full', 'am', 'pm']);
    const cal = (await api(`/api/me/calendar?month=2026-12&carParkId=renens-lot`, night.id)).body;
    expect(cal.slots.find((s: any) => s.id === 'am')).toMatchObject({ weight: 0.5, chf: 4 });
    expect(cal.slots.find((s: any) => s.id === 'night')).toMatchObject({ weight: 1, chf: 8, shiftId: 'night' });
  });

  it('refuses a slot the car park or the person cannot book; books and releases by slot', async () => {
    const api = realApi();
    // The night shift is not sold at the HQ garage (Renens only, and outside its hours); a Renens person may book a day there (11 Dec), not that slot.
    expect((await api('/api/me/bookings', night.id, 'POST', { carParkId: 'lhq-garage', dates: ['2026-12-11'], slotId: 'night' })).status).toBe(400);
    expect((await api('/api/me/bookings', office.id, 'POST', { carParkId: 'renens-lot', dates: ['2026-12-11'], slotId: 'night' })).status).toBe(400);
    const b = await api('/api/me/bookings', night.id, 'POST', { carParkId: 'renens-lot', dates: ['2026-12-11'], slotId: 'night' });
    expect(b.status).toBe(200);
    expect(b.body[0]).toMatchObject({ slotId: 'night', part: 'shift' });
    // Older clients still send a day part.
    const old = await api('/api/me/bookings', office.id, 'POST', { carParkId: 'renens-lot', dates: ['2026-12-11'], part: 'pm' });
    expect(old.body[0]).toMatchObject({ slotId: 'pm', part: 'pm' });
    // A holder releases one slot (partial releases on in the demo).
    const holder = fx.seed.grants.find((g) => g.kind === 'permit' && g.from <= '2026-12-14' && g.to >= '2026-12-14' && g.carParkId === 'lhq-garage')!;
    const rel = await api('/api/me/releases', holder.employeeId, 'POST', { dates: ['2026-12-14'], slotId: 'am' });
    expect(rel.status).toBe(200);
    expect(rel.body[0]).toMatchObject({ slotId: 'am', part: 'am' });
  });

  it('the demo has night, late, morning and afternoon bookings at Renens (one space fits two of them)', () => {
    const today = fx.company.demoToday;
    // Named spaces are a todo (Cyprien, 10 Dec): the bookings carry no space name; capacity is counted per segment.
    const slots = fx.seed.bookings.filter((b) => b.date === today && b.carParkId === 'renens-lot' && ['night', 'late'].includes(b.slotId ?? '')).map((b) => b.slotId);
    expect(slots.sort()).toEqual(['late', 'night']);
    expect(fx.seed.bookings.some((b) => b.space)).toBe(false);
    expect(fx.seed.bookings.every((b) => b.slotId) && fx.seed.releases.every((r) => r.slotId)).toBe(true);
  });

  it('a car park slot list without a full slot or outside its hours is refused; a good one is kept (API and mock)', async () => {
    for (const call of [realApi(), mockApi()]) {
      const co = (await call('/api/company')).body;
      const cp = co.carParks.find((x: { id: string }) => x.id === 'lhq-garage');
      const pools = co.pools.filter((p: { carParkId: string }) => p.carParkId === cp.id).map(({ id: _i, carParkId: _c, ...p }: Record<string, unknown>) => p);
      const { id: _id, ...rest } = cp;
      const put = (slots: unknown) => call('/api/carparks/lhq-garage', 'desk-mobility', 'PUT', { ...rest, pools, slots });
      expect((await put(cp.slots.filter((s: { id: string }) => s.id !== 'full'))).status).toBe(400);
      expect((await put([...cp.slots, { id: 'late', label: { fr: 'Tard' }, from: '22:00', to: '23:30', weight: 1 }])).status).toBe(400);
      const ok = await put(cp.slots.filter((s: { id: string }) => s.id !== 'pm'));
      expect(ok.status).toBe(200);
      expect(ok.body.slots.map((s: { id: string }) => s.id)).not.toContain('pm');
    }
  });
});
