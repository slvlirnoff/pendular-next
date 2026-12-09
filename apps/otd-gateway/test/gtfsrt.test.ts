import { describe, expect, it } from 'vitest';
import { alertTripIds, emptyFeed, fixFeed, forYear, yearOf } from '../src/gtfsrt.js';
import { readFields, readVarint, utf8, varint, writeFields, type Field } from '../src/protobuf.js';

const str = (no: number, s: string): Field => ({ no, wire: 2, value: utf8(s) });
const msg = (no: number, fields: Field[]): Field => ({ no, wire: 2, value: writeFields(fields) });
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const num = (b: Uint8Array) => readVarint(b, 0)[0];

/** An alert as opentransportdata.swiss sends it: its trip carries the SBB journey id as field 7. */
function swissAlertFeed(field7?: Field, tripId = '.ojp-91-1-N.1.TA.70.j26') {
  const trip = [str(1, tripId), str(2, '15:50:00'), str(3, '20261207'), ...(field7 ? [field7] : [])];
  const selector = [str(1, '33'), msg(4, trip)];
  const alert = [msg(5, selector), msg(5, [str(1, '11'), str(5, 'ch:1:sloid:7003')]), msg(10, [msg(1, [str(1, 'Unregelmässiger Betrieb'), str(2, 'de')])])];
  const entity = [str(1, '54c99201'), msg(5, alert)];
  return writeFields([msg(1, [str(1, '2.0')]), msg(2, entity), msg(2, [str(1, 'x'), msg(3, [msg(1, [str(1, 'trip-2')])])])]);
}

const tripOf = (feed: Uint8Array) => {
  const entity = readFields(readFields(feed).find((f) => f.no === 2)!.value as Uint8Array);
  const alert = readFields(entity.find((f) => f.no === 5)!.value as Uint8Array);
  const selector = readFields(alert.find((f) => f.no === 5)!.value as Uint8Array);
  return readFields(selector.find((f) => f.no === 4)!.value as Uint8Array);
};

describe('fixFeed', () => {
  it('takes out a field 7 that is a string, not a ModifiedTripSelector', () => {
    const { body, report } = fixFeed(swissAlertFeed(str(7, 'ch:1:sjyid:100015:4174-001')));
    expect(report).toEqual({ entities: 2, fixedTrips: 1, translatedRefs: 0, notRunningRefs: 0, pastRefs: 0, stopPlaces: 1 });
    const trip = tripOf(body);
    expect(trip.map((f) => f.no)).toEqual([1, 2, 3]);
    expect(text(trip[0]!.value as Uint8Array)).toBe('.ojp-91-1-N.1.TA.70.j26');
  });

  it('keeps everything else as it was, byte for byte', () => {
    const fixed = fixFeed(swissAlertFeed(str(7, 'ch:1:sjyid:100015:4174-001'))).body;
    expect(Buffer.from(fixed).equals(Buffer.from(fixFeed(swissAlertFeed()).body))).toBe(true);
  });

  it('turns a stop place into its parent station, and leaves platforms alone', () => {
    const feed = (stop: string) => writeFields([msg(2, [str(1, 'a'), msg(5, [msg(5, [str(1, '11'), str(5, stop)])])])]);
    expect(text(fixFeed(feed('ch:1:sloid:1037')).body)).toContain('Parentch:1:sloid:1037');
    const platform = feed('ch:1:sloid:1037:1:1');
    expect(fixFeed(platform).body).toBe(platform);
  });

  it('keeps a real ModifiedTripSelector', () => {
    const { report, body } = fixFeed(swissAlertFeed(msg(7, [str(1, 'mod-1'), str(2, 'trip-0')])));
    expect(report.fixedTrips).toBe(0);
    expect(tripOf(body).map((f) => f.no)).toEqual([1, 2, 3, 7]);
  });

  it('returns a feed that needs nothing as it came', () => {
    const feed = writeFields([msg(1, [str(1, '2.0')]), msg(2, [str(1, 'x'), msg(3, [msg(1, [str(1, 'trip-2')])])])]);
    expect(fixFeed(feed).body).toBe(feed);
  });

  it('passes on a part it cannot read as it came', () => {
    const feed = writeFields([msg(2, [str(1, 'x'), msg(5, [msg(5, [{ no: 4, wire: 2, value: utf8('ch:1:sloid:7003') }])])])]);
    expect(fixFeed(feed).body).toBe(feed);
  });
});

describe('journey ids in alerts', () => {
  const sjyid = 'ch:1:sjyid:100015:4174-001';
  const table: Record<string, string[]> = { [sjyid]: ['.ojp-91-1-N.1.TA.70.j26', '.ojp-91-1-N.1.TA.71.j27'] };

  it('are listed, from trip_id and from field 7', () => {
    expect([...alertTripIds(swissAlertFeed(str(7, sjyid), sjyid))]).toEqual([sjyid]);
    expect([...alertTripIds(swissAlertFeed(str(7, sjyid)))]).toEqual(['.ojp-91-1-N.1.TA.70.j26', sjyid]);
  });

  it("of field 7 name the trip, rather than a trip_id of another timetable version", () => {
    const { body, report } = fixFeed(swissAlertFeed(str(7, sjyid), '.ojp-91-1-N.1.TA.999.j26'), { translate: (id) => table[id]?.slice(0, 1) });
    expect(report.translatedRefs).toBe(1);
    const trip = tripOf(body);
    expect(trip.map((f) => f.no)).toEqual([1, 3]);
    expect(text(trip[0]!.value)).toBe('.ojp-91-1-N.1.TA.70.j26');
  });

  it('fall back to trip_id when field 7 is not known', () => {
    const { body } = fixFeed(swissAlertFeed(str(7, 'ch:1:sjyid:9:9-001'), sjyid), { translate: (id) => table[id] });
    expect(text(tripOf(body)[0]!.value)).toBe('.ojp-91-1-N.1.TA.70.j26');
  });

  it('become one reference per trip of the timetable, with the same date', () => {
    const asked: (string | undefined)[] = [];
    const { body, report } = fixFeed(swissAlertFeed(str(7, sjyid), sjyid), { translate: (id, date) => (asked.push(date), table[id]) });
    expect(asked).toEqual(['20261207']); // field 7, which answered
    expect(report.translatedRefs).toBe(1);
    const entity = readFields(readFields(body).find((f) => f.no === 2)!.value);
    const selectors = readFields(entity.find((f) => f.no === 5)!.value).filter((f) => f.no === 5);
    expect(selectors).toHaveLength(3); // two for the trip, then the stop
    const trips = selectors.slice(0, 2).map((s) => readFields(readFields(s.value).find((f) => f.no === 4)!.value));
    expect(trips.map((t) => text(t[0]!.value))).toEqual(table[sjyid]);
    expect(trips.map((t) => t.map((f) => f.no))).toEqual([[1, 3], [1, 3]]); // without start_time
    expect(text(trips[1]![1]!.value)).toBe('20261207');
    expect(text(readFields(selectors[0]!.value)[0]!.value)).toBe('33'); // agency_id kept
  });

  it('whose trips do not run that day are passed on, and counted', () => {
    const { body, report } = fixFeed(swissAlertFeed(undefined, sjyid), { translate: () => [] });
    expect(report).toMatchObject({ translatedRefs: 0, notRunningRefs: 1 });
    expect(text(tripOf(body)[0]!.value)).toBe(sjyid);
  });

  it('that the timetable does not know are passed on', () => {
    const { body, report } = fixFeed(swissAlertFeed(undefined, 'ch:1:sjyid:1:1-001'), { translate: () => undefined });
    expect(report.translatedRefs).toBe(0);
    expect(text(tripOf(body)[0]!.value)).toBe('ch:1:sjyid:1:1-001');
  });
});

describe('references to past days', () => {
  const selectors = (feed: Uint8Array) => {
    const entity = readFields(readFields(feed).find((f) => f.no === 2)!.value);
    return readFields(entity.find((f) => f.no === 5)!.value).filter((f) => f.no === 5);
  };

  it('are taken out, and not looked up', () => {
    const feed = swissAlertFeed(undefined, 'ch:1:sjyid:100015:4174-001'); // start_date 20261207
    expect([...alertTripIds(feed, '20261208')]).toEqual([]);
    const { body, report } = fixFeed(feed, { dropBefore: '20261208', translate: () => { throw new Error('looked up'); } });
    expect(report.pastRefs).toBe(1);
    expect(selectors(body)).toHaveLength(1); // the stop is kept
  });

  it('of the day itself are kept', () => {
    const { report } = fixFeed(swissAlertFeed(), { dropBefore: '20261207' });
    expect(report.pastRefs).toBe(0);
  });
});

describe('forYear', () => {
  it('reads the year of the Swiss ids', () => {
    expect(yearOf('.ojp-91-10-A.1.TA.1.j26')).toBe('j26');
    expect(yearOf('92-12-A-j27-1')).toBe('j27');
    expect(yearOf('ojp:9100N:Y:H:j26.85:11_2870_ch:1:sjyid:100001:2870-959_20261207')).toBe('j26');
    expect(yearOf('ch:1:sloid:7003')).toBeUndefined();
    expect(yearOf('ch:1:sjyid:100001:101-001')).toBeUndefined();
  });

  const update = (id: string, tripId: string) => msg(2, [str(1, id), msg(3, [msg(1, [str(1, tripId)])])]);
  const alert = (id: string, selectors: Field[][]) => msg(2, [str(1, id), msg(5, selectors.map((s) => msg(5, s)))]);
  const ids = (feed: Uint8Array) => readFields(feed).filter((f) => f.no === 2).map((e) => text(readFields(e.value)[0]!.value));

  it('keeps the trips of the year and those that do not say', () => {
    const feed = writeFields([msg(1, [str(1, '2.0')]), update('a', '.ojp-x.j26'), update('b', '.ojp-x.j27'), update('c', 'ojp:9100N:Y:H:j27.85:1'), update('d', 'other')]);
    expect(ids(forYear(feed, 'j26'))).toEqual(['a', 'd']);
    expect(ids(forYear(feed, 'j27'))).toEqual(['b', 'c', 'd']);
  });

  it("takes the other year's references out of alerts, and alerts left with none", () => {
    const feed = writeFields([
      alert('mixed', [[msg(4, [str(1, '.ojp-x.j26')])], [msg(4, [str(1, '.ojp-y.j27')])], [str(5, 'ch:1:sloid:7003')], [str(2, '92-12-A-j27-1')]]),
      alert('only26', [[msg(4, [str(1, '.ojp-x.j26')])]]),
    ]);
    const j27 = forYear(feed, 'j27');
    expect(ids(j27)).toEqual(['mixed']);
    const entity = readFields(readFields(j27)[0]!.value);
    expect(readFields(entity[1]!.value).filter((f) => f.no === 5)).toHaveLength(3);
    expect(ids(forYear(feed, 'j26'))).toEqual(['mixed', 'only26']);
  });
});

describe('varint', () => {
  it('reads what it writes, past 32 bits', () => {
    for (const n of [0, 1, 127, 128, 300, 2 ** 31, 1796653477, 2 ** 40 + 5]) expect(readVarint(varint(n), 0)[0]).toBe(n);
  });
});

describe('emptyFeed', () => {
  it('is a header: version 2.0, full dataset, the time', () => {
    const header = readFields(readFields(emptyFeed(new Date('2026-12-07T14:00:00Z')))[0]!.value as Uint8Array);
    expect(text(header[0]!.value as Uint8Array)).toBe('2.0');
    expect(num(header[1]!.value)).toBe(0);
    expect(num(header[2]!.value)).toBe(Date.parse('2026-12-07T14:00:00Z') / 1000);
  });
});
