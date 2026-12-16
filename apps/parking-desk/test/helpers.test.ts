import { describe, expect, it } from 'vitest';
import type { Employee, Site } from '@pareto/parking';
import { arriveBy, pathsLink } from '../src/lib/paths.js';
import { guessColumn } from '../src/lib/upload.js';

const site = { id: 'lausanne-hq', name: 'Lausanne HQ', location: { lat: 46.5186, lon: 6.6297 }, arrivalWindow: { from: '07:30', to: '08:00' } } as Site;
const camille = {
  id: 'E-0004',
  workPattern: { weekdays: ['mon'], start: '06:00', end: '14:30', shiftId: 'early' },
  home: { address: 'Chemin des Vergers 4', postcode: '1063', town: 'Chapelle-sur-Moudon', location: { lat: 46.6697, lon: 6.7341 }, quality: 'exact' },
} as unknown as Employee;

describe('Paths check', () => {
  it('arrives 15 min before a shift, else by their own start, else by the end of the site window', () => {
    expect(arriveBy(camille, site)).toBe('05:45');
    expect(arriveBy({ ...camille, workPattern: { ...camille.workPattern, shiftId: undefined, start: '09:00' } } as unknown as Employee, site)).toBe('09:00');
    expect(arriveBy({ ...camille, workPattern: { ...camille.workPattern, shiftId: undefined, start: '' } } as unknown as Employee, site)).toBe('08:00');
  });
  it('links to the live Paths with from, to and the arrival time', () => {
    const url = new URL(pathsLink(camille, site, '2026-12-10', '05:45')!);
    expect(url.origin).toBe('https://paths.pathworkstech.ch');
    // Paths keeps its address in the hash, after the language (/fr/#from=…).
    expect(url.pathname).toBe('/fr/');
    const q = new URLSearchParams(url.hash.slice(1));
    expect(q.get('from')).toBe('46.66970,6.73410~Chapelle-sur-Moudon~a');
    expect(q.get('to')).toBe('46.51860,6.62970~Lausanne HQ~p');
    expect(q.get('t')).toBe('2026-12-10T05:45');
    expect(q.get('arr')).toBe('1');
  });
  it('gives no link without a home location', () => {
    expect(pathsLink({ ...camille, home: { ...camille.home, location: undefined } } as unknown as Employee, site, '2026-12-10', '05:45')).toBeNull();
  });
});

describe('CSV column guess', () => {
  it('reads French, German and English headers', () => {
    expect(['Matricule', 'Prénom', 'Nom', 'E-mail', 'Site', 'Département', 'Adresse', 'NPA', 'Localité', 'Taux'].map(guessColumn)).toEqual([
      'id', 'firstName', 'lastName', 'email', 'site', 'department', 'address', 'postcode', 'town', 'contractPct',
    ]);
    expect(['Vorname', 'Nachname', 'PLZ', 'Ort', 'Abteilung', 'Kostenstelle'].map(guessColumn)).toEqual(['firstName', 'lastName', 'postcode', 'town', 'department', 'costCentre']);
    expect(['Nome', 'Cognome'].map(guessColumn)).toEqual(['firstName', 'lastName']);
    expect(guessColumn('Favourite colour')).toBe('ignore');
  });
});
