import { describe, expect, it, vi } from 'vitest';
import { parseHit, searchAddress } from '../src/lib/geosearch.js';

const answer = {
  results: [
    { attrs: { origin: 'address', label: 'Rue de Bourg 27 <b>1003 Lausanne</b>', lat: 46.5203456789, lon: 6.6334 } },
    { attrs: { origin: 'address', label: 'Rue de Bourg 27 <b>1003 Lausanne</b>', lat: 46.52, lon: 6.63 } },
    { attrs: { origin: 'gg25', label: '<b>Lausanne (VD)</b>', lat: 46.52, lon: 6.63 } },
    { attrs: { origin: 'zipcode', label: '<b>1020 - Renens VD</b>', lat: 46.54, lon: 6.59 } },
    { attrs: { label: 'no point' } },
  ],
};

describe('address search', () => {
  it('reads labels, kinds and points, without duplicates or pointless rows', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(answer)));
    const hits = await searchAddress(' Rue de Bourg 27 ', undefined, f as unknown as typeof fetch);
    expect(hits).toEqual([
      { label: 'Rue de Bourg 27, 1003 Lausanne', kind: 'address', lat: 46.520346, lon: 6.6334 },
      { label: 'Lausanne (VD)', kind: 'town', lat: 46.52, lon: 6.63 },
      { label: '1020 - Renens VD', kind: 'postcode', lat: 46.54, lon: 6.59 },
    ]);
    const url = String((f.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('searchText=Rue%20de%20Bourg%2027');
    expect(url).toContain('sr=4326');
  });
  it('does not ask for fewer than 3 characters', async () => {
    const f = vi.fn();
    expect(await searchAddress('ru', undefined, f as unknown as typeof fetch)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
  it('fails loudly on a refused answer, so the field can say search is unreachable', async () => {
    const f = async () => new Response('no', { status: 503 });
    await expect(searchAddress('Lausanne', undefined, f as unknown as typeof fetch)).rejects.toThrow('503');
  });
  it('skips rows with no point', () => expect(parseHit({ attrs: { label: 'x' } })).toBeNull());
});
