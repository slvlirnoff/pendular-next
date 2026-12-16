/**
 * B2 (Y16, S12): the live geocoder reads the quality Prism /locate gives (house number = exact) and
 * flags a point found far from its postcode's town ("Grand-Rue 40, 1530 Payerne" placed near Yverdon).
 */
import { describe, expect, it } from 'vitest';
import { liveGeocoder } from '../src/live.js';

const YVERDON = { lat: 46.778, lon: 6.641 };
const PAYERNE = { lat: 46.821, lon: 6.938 };

function fakePrism() {
  return async (_url: string, init?: { body?: string }) => {
    const rows = (JSON.parse(init?.body ?? '{}') as { rows: string[] }).rows;
    const places = rows.map((r) => (r === '1530 Payerne' ? PAYERNE : r === '1400 Yverdon' ? YVERDON : r.startsWith('Grand-Rue') ? YVERDON : r.startsWith('Rue des Moulins') ? { lat: 46.779, lon: 6.64 } : null));
    const quality = rows.map((r) => (r.startsWith('Rue des Moulins') ? 'exact' : r.startsWith('Grand-Rue') ? 'street' : 'locality'));
    return new Response(JSON.stringify({ places, quality }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

describe('live geocoder (B2)', () => {
  it('keeps the house number quality and flags a match far from its town', async () => {
    const geo = liveGeocoder({ apiUrl: 'http://prism.test', fetch: fakePrism() as never });
    const [moulins, payerne, nowhere] = await geo.geocodeMany!([
      { address: 'Rue des Moulins 20', postcode: '1400', town: 'Yverdon' },
      { address: 'Grand-Rue 40', postcode: '1530', town: 'Payerne' },
      { address: 'Chemin Inconnu 5', postcode: '1999', town: 'Nulle-Part' },
    ]);
    expect(moulins).toMatchObject({ quality: 'exact' });
    expect(moulins!.farFromTownKm).toBeUndefined();
    expect(payerne).toMatchObject({ quality: 'street' });
    expect(payerne!.farFromTownKm).toBeGreaterThan(20);
    expect(nowhere!.quality).toBe('failed');
  });
  it('one address at a time does the same', async () => {
    const geo = liveGeocoder({ apiUrl: 'http://prism.test', fetch: fakePrism() as never });
    const r = await geo.geocode({ address: 'Grand-Rue 40', postcode: '1530', town: 'Payerne' });
    expect(r.farFromTownKm).toBeGreaterThan(20);
  });
});
