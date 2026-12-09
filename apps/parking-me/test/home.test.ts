import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import type { ModeChip } from '@pareto/parking/contract';
import { clock, dayName, delayMin, local, heldMode, pathsLinks, legRows, matchNote, onDate, orderChips, pathsHref, tripFor } from '../src/lib/home.js';

const fx = loadFixtures();

describe('E1 home', () => {
  it('shows the car on a day with a space or a booking, PT otherwise', () => {
    expect(heldMode({ kind: 'space', carParkId: 'lhq-garage', grantId: 'G' })).toBe('car');
    expect(heldMode({ kind: 'booking', carParkId: 'lhq-garage', bookingId: 'B' })).toBe('car');
    expect(heldMode({ kind: 'released', grantId: 'G', releaseId: 'L' })).toBe('pt');
    expect(heldMode({ kind: 'ptSubsidy', grantId: 'G' })).toBe('pt');
    expect(heldMode({ kind: 'none' })).toBe('pt');
  });

  it('puts the held way first and drops ways that do not apply', () => {
    const chips: ModeChip[] = [
      { mode: 'car', priceChf: 8, minutes: 26, available: false },
      { mode: 'pt', priceChf: null, minutes: 74, available: true },
      { mode: 'parkRide', priceChf: null, minutes: null, available: false },
      { mode: 'ebike', priceChf: 0, minutes: 58, available: true },
    ];
    expect(orderChips(chips, 'pt').map((c) => c.mode)).toEqual(['pt', 'ebike']);
    expect(orderChips(chips, 'car').map((c) => c.mode)).toEqual(['car', 'pt', 'ebike']);
  });

  it("takes PT and car from that day's Paths answer, the rest from Pareto moved to the day", async () => {
    const answer = (await fx.trip('badPt', '2026-12-10'))!.answer;
    const pareto = (await fx.pareto('badPt'))!.result;
    const pt = tripFor('pt', '2026-12-10', '08:00', answer, pareto)!;
    expect(pt.source).toBe('paths');
    // Paths answers in UTC: 08:00 at the site is 07:00Z in December.
    expect(Date.parse(pt.arrival) <= Date.parse('2026-12-10T08:00:00+01:00')).toBe(true);
    // The latest PT trip that still arrives in time.
    const inTime = answer.trips.filter((t) => Date.parse(t.arrival) <= Date.parse('2026-12-10T08:00:00+01:00'));
    expect(pt.arrival).toBe(inTime[inTime.length - 1]!.arrival);
    // Car: Paths' direct car trip when it has one, else Pareto's.
    const car = tripFor('car', '2026-12-10', '08:00', answer, pareto)!;
    const direct = answer.direct.some((d) => d.legs.length > 0 && d.legs.every((l) => l.mode === 'car'));
    expect(car.source).toBe(direct ? 'paths' : 'pareto');
    expect(car.legs.every((l) => l.mode === 'car')).toBe(true);
    // P+Rail comes from Pareto (recorded for 19 January 2027), moved to the day at the same clock time.
    const pr = tripFor('parkRide', '2026-12-10', '08:00', answer, pareto)!;
    expect(pr.source).toBe('pareto');
    expect(pr.departure.startsWith('2026-12-10T')).toBe(true);
    expect(pr.legs.every((l) => l.departure.startsWith('2026-12-10T'))).toBe(true);
    const opt = pareto.options.find((o) => o.kind === 'parkRail')!;
    expect(clock(pr.departure)).toBe(clock(opt.itinerary.departure));
    // badPt has no e-bike option in Pareto.
    expect(tripFor('ebike', '2026-12-10', '08:00', answer, pareto)).toBeNull();
    expect(tripFor('parkRide', '2026-12-10', '08:00', answer, null)).toBeNull();
  });

  it('shows times on the site clock whatever offset the source used', () => {
    expect(clock('2026-12-10T06:35:00Z')).toBe('07:35');
    expect(clock('2026-12-10T07:35:00+01:00')).toBe('07:35');
    expect(clock('2026-07-10T05:35:00Z')).toBe('07:35');
    expect(local('2026-12-10T06:35:00Z')).toBe('2026-12-10T07:35:00+01:00');
    // Moved from a winter day to a summer day: same clock time, summer offset.
    expect(onDate('2027-01-19T05:51:00Z', '2026-07-10')).toBe('2026-07-10T06:51:00+02:00');
  });

  it('writes one line per leg plus the arrival, with delays', () => {
    const trip = {
      departure: '2026-12-09T06:14:00+01:00',
      arrival: '2026-12-09T07:28:00+01:00',
      durationMin: 74,
      changes: 1,
      source: 'paths' as const,
      legs: [
        { mode: 'walk', from: { name: 'Home' }, to: { name: 'Villars, poste' }, departure: '2026-12-09T06:14:00+01:00', arrival: '2026-12-09T06:19:00+01:00', durationMin: 5 },
        { mode: 'bus', line: { name: '404' }, from: { name: 'Villars, poste', platform: 'A' }, to: { name: 'Echallens' }, departure: '2026-12-09T06:21:00+01:00', scheduledDeparture: '2026-12-09T06:19:00+01:00', arrival: '2026-12-09T06:32:00+01:00', durationMin: 13, occupancy: 'low' as const },
      ],
    };
    const rows = legRows(trip, '08:00');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.title.key).toBe('m.leg.walk');
    expect(rows[1]!.title).toEqual({ key: 'm.leg.ride', params: { line: '404', mode: 'bus', to: 'Echallens' } });
    expect(rows[1]!.delay).toBe(2);
    expect(rows[1]!.details.map((d) => d.key)).toEqual(['m.leg.min', 'm.leg.platform', 'm.leg.occ.low']);
    expect(rows[2]!.tone).toBe('end');
    expect(rows[2]!.details[0]).toEqual({ key: 'm.leg.neededBy', params: { time: '08:00' } });
  });

  it('counts a delay only when late', () => {
    expect(delayMin({ departure: '2026-12-09T06:19:00+01:00', scheduledDeparture: '2026-12-09T06:19:00+01:00' })).toBe(0);
    expect(delayMin({ departure: '2026-12-09T06:18:00+01:00', scheduledDeparture: '2026-12-09T06:19:00+01:00' })).toBe(0);
    expect(delayMin({ departure: '2026-12-09T06:19:00+01:00' })).toBe(0);
  });

  it('says whether the way shown matches what the person holds', () => {
    const chips: ModeChip[] = [{ mode: 'car', priceChf: 8, minutes: 26, available: true }];
    expect(matchNote('car', { holding: { kind: 'space', carParkId: 'lhq-garage', space: '-2/105', grantId: 'G' }, chips }).key).toBe('m.note.space');
    expect(matchNote('pt', { holding: { kind: 'released', grantId: 'G', releaseId: 'L' }, chips }).key).toBe('m.note.released');
    expect(matchNote('car', { holding: { kind: 'released', grantId: 'G', releaseId: 'L' }, chips })).toEqual({ key: 'm.note.carReleased', params: { chf: 8 } });
    expect(matchNote('pt', { holding: { kind: 'space', carParkId: 'x', grantId: 'G' }, chips }).key).toBe('m.note.ptWithSpace');
  });

  it('names days against the demo today, across a weekend too', () => {
    expect(dayName('2026-12-09', '2026-12-09')).toBe('today');
    expect(dayName('2026-12-10', '2026-12-09')).toBe('tomorrow');
    expect(dayName('2026-12-14', '2026-12-12')).toBe('date');
    expect(dayName('2026-12-14', '2026-12-13')).toBe('tomorrow');
    expect(pathsLinks('car')).toBe(false);
    expect(pathsLinks('parkRide')).toBe(true);
  });

  it('links Paths with the same trip, arriving by the time', () => {
    const u = pathsHref('fr', { lat: 46.6487, lon: 6.6407, name: 'Route de Bercher 12' }, { lat: 46.5186, lon: 6.6297, name: 'Lausanne HQ' }, '2026-12-10', '08:00', 'parkRide', 'https://paths.example');
    expect(u).toBe('https://paths.example/fr/#from=46.64870,6.64070~Route+de+Bercher+12~a&to=46.51860,6.62970~Lausanne+HQ~a&t=2026-12-10T08:00&arr=1&o=by-car');
    expect(onDate('2026-12-09T07:34:00+01:00', '2026-12-10')).toBe('2026-12-10T07:34:00+01:00');
  });
});
