import { describe, expect, it } from 'vitest';
import { ticketPayload, ticketUrl } from '../src/ticket.js';
import type { Trip, TripLeg } from '../src/types.js';

const stop = (name: string, stopId?: string) => ({ name, lat: 46.8, lon: 7.15, ...(stopId ? { stopId } : {}) });
const leg = (l: Partial<TripLeg> & Pick<TripLeg, 'mode' | 'from' | 'to' | 'departure' | 'arrival'>): TripLeg => ({
  scheduledDeparture: l.departure,
  scheduledArrival: l.arrival,
  realTime: false,
  durationMin: 1,
  distanceM: 0,
  ...l,
});

const trip: Trip = {
  id: 't',
  departure: '2026-12-15T07:20:00Z',
  arrival: '2026-12-15T08:25:00Z',
  durationMin: 65,
  changes: 1,
  legs: [
    leg({ mode: 'walk', from: stop('Rue de Romont 1'), to: stop('Fribourg/Freiburg', '8504100'), departure: '2026-12-15T07:20:00Z', arrival: '2026-12-15T07:27:00Z' }),
    leg({ mode: 'rail', line: { name: 'IR 15', category: 'IR', operator: 'SBB', mode: 'rail' }, tripId: 'run-1', from: stop('Fribourg/Freiburg', '8504100'), to: stop('Lausanne', '8501120'), departure: '2026-12-15T07:27:00Z', arrival: '2026-12-15T08:20:00Z' }),
    leg({ mode: 'walk', from: stop('Lausanne', '8501120'), to: stop('Lausanne, gare', '8592050'), departure: '2026-12-15T08:20:00Z', arrival: '2026-12-15T08:24:00Z' }),
    leg({ mode: 'metro', line: { name: 'M2', mode: 'metro' }, from: stop('Lausanne, gare', '8592050'), to: stop('Lausanne, Flon', '8591181'), departure: '2026-12-15T08:24:00Z', arrival: '2026-12-15T08:25:00Z' }),
  ],
};
const onFoot: Trip = { ...trip, changes: 0, legs: [trip.legs[0]!] };

describe('the link to a ticket shop', () => {
  it('describes the rides, from the first stop boarded to the last left', () => {
    const p = ticketPayload(trip)!;
    expect(p.from).toEqual({ name: 'Fribourg/Freiburg', stop: '8504100' });
    expect(p.to).toEqual({ name: 'Lausanne, Flon', stop: '8591181' });
    expect(p.departure).toBe('2026-12-15T07:27:00Z');
    expect(p.arrival).toBe('2026-12-15T08:25:00Z');
    expect(p.via).toEqual(['8501120']);
    expect(p.legs).toEqual([
      { line: 'IR 15', operator: 'SBB', from: 'Fribourg/Freiburg', to: 'Lausanne', fromStop: '8504100', toStop: '8501120', departure: '2026-12-15T07:27:00Z', arrival: '2026-12-15T08:20:00Z', tripId: 'run-1' },
      { line: 'M2', from: 'Lausanne, gare', to: 'Lausanne, Flon', fromStop: '8592050', toStop: '8591181', departure: '2026-12-15T08:24:00Z', arrival: '2026-12-15T08:25:00Z' },
    ]);
  });

  it('fills the marks of a pattern, the time as the traveller reads it', () => {
    expect(ticketUrl('https://shop.example/buy?von={from}&nach={to}&date={date}&time={time}&via={via}&l={lang}&n={fromName}', trip, 'de')).toBe(
      'https://shop.example/buy?von=8504100&nach=8591181&date=2026-12-15&time=08%3A27&via=8501120&l=de&n=Fribourg%2FFreiburg',
    );
  });

  it('carries the whole payload in one mark, safe in an address', () => {
    const url = ticketUrl('https://shop.example/?p={payload}', trip, 'fr')!;
    const word = url.split('p=')[1]!;
    expect(word).toMatch(/^[A-Za-z0-9_-]+$/);
    const json = Buffer.from(word.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    expect(JSON.parse(json)).toEqual(ticketPayload(trip));
  });

  it('leaves marks it does not know as they are', () => {
    expect(ticketUrl('https://shop.example/{nope}/{lang}', trip, 'it')).toBe('https://shop.example/{nope}/it');
  });

  it('offers nothing without a pattern, without a ride, or without the stop number the pattern needs', () => {
    expect(ticketUrl('', trip, 'fr')).toBeNull();
    expect(ticketPayload(onFoot)).toBeNull();
    expect(ticketUrl('https://shop.example/?von={from}', onFoot, 'fr')).toBeNull();
    const unnumbered: Trip = { ...trip, legs: [{ ...trip.legs[1]!, from: stop('Fribourg/Freiburg') }] };
    expect(ticketUrl('https://shop.example/?von={from}', unnumbered, 'fr')).toBeNull();
    expect(ticketUrl('https://shop.example/?von={fromName}', unnumbered, 'fr')).toBe('https://shop.example/?von=Fribourg%2FFreiburg');
  });
});
