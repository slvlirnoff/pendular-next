/**
 * B8 (run 4 Y9, Y12 and review follow-ups), pure parts: a yearly subsidy pays its whole amount,
 * an extension checks the space after the old end, claim titles in the reader's language, the
 * desk's reason in the decision news, open day asks per date, and the demo seed dated up to today.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { subsidyMonthChf } from '../src/engine/subsidyPay.js';
import { extensionClash } from '../src/engine/temporary.js';
import { claimTitle } from '../src/contract/claims.js';
import { decisionNews } from '../src/contract/notify.js';
import { dayAsksOf } from '../src/contract/occupancyAsks.js';
import type { Grant, ParkingRequest } from '../src/types.js';

const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => `2027-${m}`);

describe('B8 follow-ups', () => {
  it('a CHF 365 yearly subsidy pays 30.45 a month (M1: rounded up, CHF 365.40 a year), each month to 5 rappen', () => {
    const g = { from: '2027-01-01', to: '2027-12-31', subsidyChf: 365 } as Grant;
    const paid = months.map((m) => subsidyMonthChf(g, 'year', m));
    expect(Math.round(paid.reduce((a, b) => a + b, 0) * 100) / 100).toBe(365.4);
    for (const x of paid) expect(Math.round(x * 20)).toBeCloseTo(x * 20, 6);
  });

  it('an extension is refused from the first day the pool is full after the old Until', () => {
    const g = { id: 'G1', poolId: 'P', to: '2027-01-22', kind: 'permit' } as Grant;
    const pools = [{ id: 'P', spaces: 2 }];
    const other = (id: string, from: string, to: string) => ({ id, poolId: 'P', kind: 'permit', from, to }) as Grant;
    expect(extensionClash(g, '2027-02-15', [g, other('G2', '2027-01-01', '2027-12-31')], pools)).toBeNull();
    expect(extensionClash(g, '2027-02-15', [g, other('G2', '2027-01-01', '2027-12-31'), other('G3', '2027-02-01', '2027-12-31')], pools)).toBe('2027-02-01');
  });

  it('a claim title reads in the reader’s language; an old claim keeps its description', () => {
    const c = { description: 'Train Lausanne – Fribourg', title: { kind: 'train' as const, from: 'Lausanne', to: 'Fribourg', back: true } };
    expect(claimTitle(c, 'en')).toMatch(/Fribourg/);
    expect(claimTitle(c, 'fr')).not.toBe(claimTitle(c, 'de'));
    expect(claimTitle({ description: 'Parking Bern' }, 'it')).toBe('Parking Bern');
  });

  it('the decision news carries the desk’s own reason once', () => {
    const r = { id: 'R1', employeeId: 'E-0004', offerId: 'o', status: 'granted', createdAt: '2026-10-01T09:00:00+01:00', declared: {}, proofs: [], inbox: [], history: [], decision: { at: '2026-12-09T10:00:00+01:00', by: 'desk-mobility', outcome: 'granted', reason: 'Shift plan checked: first train too late.', sentence: { en: 'Attributed on appeal.', fr: 'Accordé sur recours.' } } } as unknown as ParkingRequest;
    const n = decisionNews(r, undefined, { firstName: 'Camille' })!;
    expect(n.body.en).toContain('Attributed on appeal.');
    expect(n.body.en).toContain('The desk wrote: “Shift plan checked: first train too late.”');
    expect(n.body.fr).toContain('Le bureau a écrit');
    const same = { ...r, decision: { ...r.decision!, reason: 'Attributed on appeal.' } } as ParkingRequest;
    expect(decisionNews(same, undefined, { firstName: 'Camille' })!.body.en).toBe('Attributed on appeal.');
  });

  it('open day asks per date and car park, decided ones left out', () => {
    const q = (id: string, cp: string, dates: string[], status: ParkingRequest['status']) => ({ id, carParkId: cp, dates, status }) as ParkingRequest;
    const asks = dayAsksOf([q('a', 'X', ['2026-12-10'], 'submitted'), q('b', 'X', ['2026-12-10', '2026-12-11'], 'submitted'), q('c', 'X', ['2026-12-10'], 'granted'), q('d', 'Y', ['2026-12-10'], 'submitted')], 'X', '2026-12-10', '2026-12-10');
    expect(asks).toEqual([{ date: '2026-12-10', n: 2 }]);
  });
});

describe('B8 demo seed (Y12, AG7)', () => {
  const seed = JSON.parse(readFileSync(new URL('../../../data/demo/seed.json', import.meta.url), 'utf8'));
  const TODAY_END = '2026-12-09T23:59:59+01:00';
  const before = (x: string | undefined) => !x || new Date(x).getTime() <= new Date(TODAY_END).getTime();

  it('nothing was made or decided after today', () => {
    for (const r of seed.requests) {
      expect(before(r.createdAt), r.id).toBe(true);
      expect(before(r.decision?.at), r.id).toBe(true);
      expect(before(r.appeal?.at), r.id).toBe(true);
    }
    for (const b of seed.bookings) expect(before(b.createdAt), b.id).toBe(true);
    for (const x of seed.releases) expect(before(x.createdAt), x.id).toBe(true);
    for (const n of seed.notifications ?? []) expect(before(n.at ?? n.createdAt), n.id).toBe(true);
  });

  it('visitors have a name, plates are made up, most have an arrival time', () => {
    const v = seed.bookings.filter((b: { visitor?: string }) => b.visitor);
    expect(v.length).toBeGreaterThan(5);
    for (const b of v) expect(b.visitor).not.toMatch(/^Visitor\b|^Visiteur\b/);
    expect(v.filter((b: { arrival?: string }) => b.arrival).length).toBeGreaterThan(v.length / 2);
    for (const b of v.filter((x: { arrival?: string }) => x.arrival)) expect(b.arrival).toMatch(/^\d\d:\d\d$/);
  });

  it('tool texts have all four languages', () => {
    const offers = JSON.parse(readFileSync(new URL('../../../data/demo/company.json', import.meta.url), 'utf8')).offers;
    for (const o of offers) for (const l of ['fr', 'en', 'de', 'it']) expect(o.name[l], `${o.id} ${l}`).toBeTruthy();
  });

  it('address stories: a wrong Payerne pin waiting, an open ask, a corrected typo', () => {
    expect(seed.homes['E-0408'].farFromTownKm).toBeGreaterThan(8);
    expect(seed.addressChanges.find((a: { id: string }) => a.id === 'AC-B8-PIN')).toMatchObject({ employeeId: 'E-0408', kind: 'correction', status: 'pending' });
    expect(seed.addressAsks.find((a: { employeeId: string }) => a.employeeId === 'E-0059')).toMatchObject({ status: 'open' });
    const typo = seed.addressChanges.find((a: { id: string }) => a.id === 'AC-B8-TYPO');
    expect(typo.current.address).toContain('Lacc');
    expect(typo.requested.address).not.toContain('Lacc');
    expect(seed.homes['E-0312'].address).toBe(typo.requested.address);
  });
});
