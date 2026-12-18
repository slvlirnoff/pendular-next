import { describe, expect, it } from 'vitest';
import { pathsTripHref } from '../src/pathsLink';
import { fromQuery, stopOnly } from '../../paths/src/lib/url';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');

// Luzern 15:18 → IR 26 → Göschenen → mybuxi → Realp, Hotel Post 17:14 (order P-2026-000223).
const payload = b64({
  from: { name: 'Luzern', stop: '8505000' },
  to: { name: 'Realp, Hotel Post' },
  departure: '2026-12-18T14:18:00Z',
  arrival: '2026-12-18T16:14:00Z',
  via: ['8505116'],
  legs: [
    { line: 'IR26', from: 'Luzern', to: 'Göschenen', fromStop: '8505000', toStop: '8505116', departure: '2026-12-18T14:18:00Z', arrival: '2026-12-18T15:35:00Z' },
    { mode: 'ondemand', line: 'mybuxi on demand', from: 'Göschenen', to: 'Realp, Hotel Post', fromStop: '8505116', toStop: 'mybuxi:realp-post', departure: '2026-12-18T15:45:00Z', arrival: '2026-12-18T16:14:00Z', fromCoord: [8.58789, 46.66813], toCoord: [8.50352, 46.59826], zone: 'odv_31' },
  ],
});

describe('pathsTripHref (Open in Paths on the order page)', () => {
  it('opens the planner in the shop language with both ends and the local departure time', () => {
    const href = pathsTripHref('/paths/', 'fr', payload);
    expect(href).toBe('/paths/fr/#from=~Luzern~s8505000&to=46.59826,8.50352~Realp,+Hotel+Post~smybuxi:realp-post&t=2026-12-18T15:18');
  });

  it('writes what Paths reads: the shuttle end as a place, the train end as a stop to look up', () => {
    const q = pathsTripHref('/paths/', 'de', payload).split('#')[1]!;
    const v = fromQuery(q);
    expect(v.plan).toBe(true);
    expect(v.to).toMatchObject({ name: 'Realp, Hotel Post', kind: 'stop', lat: 46.59826, lon: 8.50352 });
    expect(v.time).toEqual({ mode: 'depart', at: '2026-12-18T15:18' });
    expect(v.from).toBeNull();
    expect(stopOnly(new URLSearchParams(q).get('from'))).toEqual({ name: 'Luzern', stopId: '8505000' });
  });

  it('falls back to the planner home without a usable payload', () => {
    expect(pathsTripHref('http://localhost:5175/', 'en', undefined)).toBe('http://localhost:5175/en/');
    expect(pathsTripHref('/paths', 'it', 'not-json')).toBe('/paths/it/');
  });
});
