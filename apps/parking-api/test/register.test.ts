import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileRegister, loadRegister, lookUp, lv95ToWgs84, registerSummary, registerAnswer, registerGeocoder, splitAddress, textDoubts, type RegisterSource } from '../src/register.js';
import type { Geocoder } from '../src/sources.js';

// A few rows in the directory's CSV layout (columns by name; extra columns ignored).
const CSV = [
  'ADR_EGAID;STR_ESID;BDG_EGID;ADR_EDID;STN_LABEL;ADR_NUMBER;BDG_CATEGORY;BDG_NAME;ZIP_LABEL;COM_FOSNR;COM_NAME;COM_CANTON;ADR_STATUS;ADR_OFFICIAL;ADR_MODIFIED;ADR_EASTING;ADR_NORTHING',
  '1;10;100;0;Rue du Lac;12a;;;1530 Payerne;5822;Payerne;VD;real;true;01.01.2024;2561700;1185500',
  '2;10;101;0;Rue du Lac;14;;;1530 Payerne;5822;Payerne;VD;real;true;01.01.2024;2561720;1185510',
  '3;11;102;0;Grand-Rue;3;;;1530 Payerne;5822;Payerne;VD;outdated;true;01.01.2024;2561800;1185600',
  '4;12;103;0;Avenue de la Gare;5;;;1003 Lausanne;5586;Lausanne;VD;real;true;01.01.2024;2538000;1152000',
  '5;13;104;0;Chemin des Fleurs;2;;;1004 Lausanne;5586;Lausanne;VD;real;true;01.01.2024;2537000;1153000',
].join('\n');

function file() {
  const dir = mkdtempSync(join(tmpdir(), 'reg-'));
  const f = join(dir, 'r.csv');
  writeFileSync(f, `﻿${CSV}\n`);
  return f;
}
const index = () => loadRegister(file());

const next = (quality: 'exact' | 'street' | 'locality' = 'street'): Geocoder => ({ kind: 'live', geocode: async () => ({ location: { lat: 46.8, lon: 6.9 }, quality, matched: 'next', geocoder: 'motis' }) });

describe('building address directory (Q6)', () => {
  it('turns LV95 into WGS84 to about a metre', () => {
    const p = lv95ToWgs84(2_600_000, 1_200_000);
    expect(p.lat).toBeCloseTo(46.95108, 4);
    expect(p.lon).toBeCloseTo(7.43863, 4);
  });

  it('reads street and number in either order', () => {
    expect(splitAddress('Rue du Lac 12a')).toEqual({ street: 'Rue du Lac', number: '12a' });
    expect(splitAddress('12, rue du Lac')).toEqual({ street: 'rue du Lac', number: '12' });
    expect(splitAddress('Chemin des Fleurs')).toEqual({ street: 'Chemin des Fleurs', number: null });
  });

  it('finds a house, and says what is wrong when it does not', async () => {
    const ix = await index();
    expect(ix.size).toBe(4); // the outdated row is left out, and the log says why
    expect(ix.skipped).toEqual({ status: 1, street: 0, postcode: 0, coordinates: 0 });
    expect(registerSummary(ix, 'r.csv', 1)).toBe('building address directory: 4 addresses from r.csv in 1 s; 1 left out (status 1: outdated 1)');
    expect(lookUp(ix, { address: 'rue du lac 12A', postcode: '1530', town: 'Payerne' }).kind).toBe('house');
    expect(lookUp(ix, { address: 'Av. de la Gare 5', postcode: '1003', town: 'Lausanne' }).kind).toBe('house');
    expect(lookUp(ix, { address: 'Rue du Lac 99', postcode: '1530', town: 'Payerne' }).kind).toBe('noHouse');
    expect(lookUp(ix, { address: 'Rue du Lac', postcode: '1530', town: 'Payerne' }).kind).toBe('noNumber');
    expect(lookUp(ix, { address: 'Chemin des Fleurs 2', postcode: '1003', town: 'Lausanne' })).toEqual({ kind: 'otherPostcode', postcodes: ['1004'] });
    expect(lookUp(ix, { address: 'Rue du Lacc 12', postcode: '1530', town: 'Payerne' }).kind).toBe('noStreet');
    expect(lookUp(ix, { address: 'Grand-Rue 3', postcode: '1530', town: 'Payerne' }).kind).toBe('noStreet');
  });

  it('answers a house itself, and adds its doubts to the next geocoder otherwise', async () => {
    const ix = await index();
    const reg: RegisterSource = { index: () => ix };
    const hit = await registerAnswer(reg, next(), { address: 'Rue du Lac 14', postcode: '1530', town: 'Payerne' }, []);
    expect(hit).toMatchObject({ quality: 'exact', geocoder: 'swisstopo', matched: 'Rue du Lac 14, 1530 Payerne' });
    expect(hit.doubts).toBeUndefined();
    // The next geocoder's "exact" is not a house the directory knows.
    const miss = await registerAnswer(reg, next('exact'), { address: 'Rue du Lac 99', postcode: '1530', town: 'Payerne' }, []);
    expect(miss).toMatchObject({ quality: 'street', geocoder: 'motis', doubts: ['houseNumber'] });
    const typo = await registerAnswer(reg, next(), { address: 'Rue du Lacc 12', postcode: '1530', town: 'Payerne' }, []);
    expect(typo.doubts).toEqual(['street']);
  });

  it('flags a PO box, an address abroad and a home on a company site, with or without the file', async () => {
    expect(textDoubts({ address: 'Case postale 12', postcode: '1530', town: 'Payerne' })).toEqual(['poBox']);
    expect(textDoubts({ address: 'Rue de la Paix 1', postcode: '74100', town: 'Annemasse' })).toEqual(['abroad']);
    expect(textDoubts({ address: 'Rue du Lac 14', postcode: '1530', town: 'Payerne' })).toEqual([]);
    const onSite = await registerAnswer(null, next(), { address: 'Rue X 1', postcode: '1530', town: 'Payerne' }, [{ lat: 46.8003, lon: 6.9002 }]);
    expect(onSite.doubts).toEqual(['nearSite']);
  });

  it('sends only the houses the directory lacks to the next geocoder in a batch', async () => {
    const ix = await index();
    const asked: string[] = [];
    const n: Geocoder = { ...next(), geocodeMany: async (qs) => (asked.push(...qs.map((q) => q.address)), qs.map(() => ({ location: { lat: 46.8, lon: 6.9 }, quality: 'street' as const, matched: 'next', geocoder: 'motis' as const }))) };
    const g = registerGeocoder(n, { register: { index: () => ix }, sites: [] });
    const out = await g.geocodeMany!([
      { address: 'Rue du Lac 14', postcode: '1530', town: 'Payerne' },
      { address: 'Rue du Lac 99', postcode: '1530', town: 'Payerne' },
      { address: 'Avenue de la Gare 5', postcode: '1003', town: 'Lausanne' },
    ]);
    expect(asked).toEqual(['Rue du Lac 99']);
    expect(out.map((o) => o.quality)).toEqual(['exact', 'street', 'exact']);
    expect(out[1]!.doubts).toEqual(['houseNumber']);
  });

  it('reads the file on first use, and the first geocode waits for it', async () => {
    const logs: string[] = [];
    const reg = fileRegister(file(), (m) => logs.push(m));
    expect(logs).toEqual([]);
    const g = registerGeocoder(next(), { register: reg, sites: [] });
    expect(await g.geocode({ address: 'Rue du Lac 14', postcode: '1530', town: 'Payerne' })).toMatchObject({ quality: 'exact', geocoder: 'swisstopo' });
    expect(logs[0]).toMatch(/^building address directory: 4 addresses/);
  });
});
