import { describe, expect, it } from 'vitest';
import { STATION, driveMinutes, snap, stopNear, STOPS } from '../src/ondemand/dispatcher.js';

describe('mybuxi drive times', () => {
  it('drives between the stations in the minutes Paths plans (MOTIS × 1.4 + 2)', () => {
    const { andermatt, goeschenen, realp, naetschen, andermattDorf } = STATION;
    expect(driveMinutes(andermatt, goeschenen)).toBe(9);
    expect(driveMinutes(goeschenen, andermatt)).toBe(9);
    expect(driveMinutes(realp, goeschenen)).toBe(19);
    expect(driveMinutes(realp, andermatt)).toBe(15);
    expect(driveMinutes(andermatt, naetschen)).toBe(8);
    expect(driveMinutes(andermattDorf, realp)).toBe(13);
    // Elsewhere: the straight line, the Schöllenen a minute slower.
    expect(driveMinutes(andermatt, andermattDorf)).toBe(3);
  });

  it('takes the ends Paths sends as the stops (up to ~200 m off)', () => {
    // Paths' Göschenen end and Andermatt's stop of the timetable (PR 274 review 2).
    const goeschenen = { lat: 46.66632, lon: 8.58874 };
    const andermatt = { lat: 46.6368722, lon: 8.5939573 };
    expect(stopNear(goeschenen)?.id).toBe('goeschenen-bahnhof');
    // Andermatt's station has two of mybuxi's stops beside it: either drives as the station.
    expect(['andermatt-bahnhofstrasse', 'andermatt-bahnhofplatz-gleis-0-sportgeschaeft']).toContain(stopNear(andermatt)?.id);
    expect(driveMinutes(andermatt, goeschenen)).toBe(9);
  });
});

describe('mybuxi virtual stops', () => {
  const winter = new Date('2026-12-19T10:00:00Z');
  const summer = new Date('2027-07-10T10:00:00Z');

  it('has the published stops, the staff-only one left out', () => {
    expect(STOPS.length).toBe(105);
    expect(STOPS.some((s) => /mitarbeiter/i.test(s.name))).toBe(false);
    expect(STOPS.some((s) => /MITARBEITER - Abfrutt/i.test(s.name))).toBe(false);
  });

  it('takes a place to the nearest stop served that day, with the walk', () => {
    // The Chedi's door, some 150 m from its stop: at the stop, no walk.
    const chedi = snap({ name: 'The Chedi', lat: 46.6357, lon: 8.5953 }, winter);
    expect('refused' in chedi ? null : chedi.stopId).toBe('andermatt-hotel-the-chedi');
    expect('refused' in chedi ? null : chedi.asked).toBeUndefined();
    // A chalet up the road from Hospental, 600 m from the stop.
    const chalet = snap({ name: 'Chalet', lat: 46.6215, lon: 8.5790 }, winter);
    if ('refused' in chalet) throw new Error(chalet.refused);
    expect(chalet.zone).toBe('andermatt-hospental');
    expect(chalet.asked?.metres).toBeGreaterThan(300);
    expect(chalet.asked?.minutes).toBeGreaterThan(3);
  });

  it('serves the summer zones in their season only', () => {
    const pass = { name: 'Oberalppass', lat: 46.6599, lon: 8.6712 };
    const s = snap(pass, summer);
    expect('refused' in s ? s.refused : s.zone).toBe('oberalppass');
    // In winter the nearest stop served is far away: refused.
    expect('refused' in snap(pass, winter)).toBe(true);
    // A summer stop asked by its id in winter: refused with the season.
    const r = snap({ name: 'x', lat: 0, lon: 0, stopId: 'oberalppass-passhoehe' }, winter);
    expect('refused' in r ? r.refused : '').toMatch(/summer zone Oberalppass, served from 01\.06\. to 18\.10\./);
  });

  it('refuses a place far from every stop', () => {
    expect('refused' in snap({ name: 'Zürich', lat: 47.37, lon: 8.54 }, winter)).toBe(true);
  });
});
