/**
 * Paths asks the mybuxi mock for seats at the pick-ups it plans (packages/paths/src/seats.ts): the
 * real mock, in-process, with Paths' own client.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OsdmSeats } from '../../../packages/paths/src/seats.js';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(19300); });
afterAll(async () => { await p.close(); });

// Andermatt station → Göschenen, two days ahead at 09:30 Zurich: in service hours, within 14 days.
const andermatt = { lat: 46.6366, lon: 8.5947 };
const goeschenen = { lat: 46.6676, lon: 8.5873 };
const at = () => { const d = new Date(Date.now() + 2 * 86400_000); d.setUTCHours(8, 30, 0, 0); return d.toISOString(); };
const seats = () => new OsdmSeats({ zones: { odv_31: p.url(4) }, clientId: 'paths', clientSecret: 'paths-demo-secret' });

describe('seats in the mybuxi vans, as Paths asks them', () => {
  it('a van with room at the planned pick-up: free, with the seats left after the group', async () => {
    const a = await seats().seats({ zone: 'odv_31', from: andermatt, to: goeschenen, departure: at(), people: 3 });
    expect(a?.status).toBe('free');
    expect(a && a.status === 'free' && a.left).toBeGreaterThanOrEqual(0);
    expect(a && a.status === 'free' && a.left).toBeLessThanOrEqual(4);
  });

  it('full at the planned pick-up: full, with the next free run', async () => {
    await fetch(`${p.url(4)}/console/faults`, { method: 'POST', body: JSON.stringify({ shuttle_full: true }) });
    try {
      const a = await seats().seats({ zone: 'odv_31', from: andermatt, to: goeschenen, departure: at(), people: 2 });
      expect(a?.status).toBe('full');
      if (a?.status !== 'full') return;
      expect(Date.parse(a.next!) - Date.parse(at())).toBe(12 * 60_000);
    } finally {
      await fetch(`${p.url(4)}/console/faults`, { method: 'POST', body: JSON.stringify({ shuttle_full: false }) });
    }
  });

  it('a group larger than a van, or a wrong client: no answer, Paths plans as before', async () => {
    expect(await seats().seats({ zone: 'odv_31', from: andermatt, to: goeschenen, departure: at(), people: 9 })).toBeNull();
    const wrong = new OsdmSeats({ zones: { odv_31: p.url(4) }, clientId: 'paths', clientSecret: 'nope' });
    expect(await wrong.seats({ zone: 'odv_31', from: andermatt, to: goeschenen, departure: at(), people: 1 })).toBeNull();
    expect(await seats().seats({ zone: 'odv_99', from: andermatt, to: goeschenen, departure: at(), people: 1 })).toBeNull();
  });
});
