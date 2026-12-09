import { readFields, text, utf8, varint, writeFields, type Field } from './protobuf.js';

/**
 * GTFS-RT field numbers walked here (gtfs-realtime.proto):
 * FeedMessage: 1 header, 2 entity. FeedEntity: 3 trip_update, 4 vehicle, 5 alert.
 * TripUpdate and VehiclePosition: 1 trip. Alert: 5 informed_entity. EntitySelector: 4 trip.
 * TripDescriptor: 1 trip_id, 2 start_time, 3 start_date, 7 modified_trip (a ModifiedTripSelector: fields 1 to 4, all strings).
 */
const ENTITY = 2;
const TRIP_UPDATE = 3;
const VEHICLE = 4;
const ALERT = 5;
const INFORMED_ENTITY = 5;
const SELECTOR_TRIP = 4;
const SELECTOR_STOP_ID = 5;
const TRIP_ID = 1;
const START_TIME = 2;
const START_DATE = 3;
const MODIFIED_TRIP = 7;

/**
 * The trip_ids of the timetable a trip_id of the feed stands for, on its start date (YYYYMMDD):
 * undefined when it is not a journey id the timetable knows, empty when none of its trips runs that day.
 */
export type Translate = (tripId: string, startDate?: string) => readonly string[] | undefined;

export type FixReport = {
  entities: number;
  /** Trip descriptors whose field 7 was taken out. */
  fixedTrips: number;
  /** Alert references to a trip by its journey id, turned into references by trip_id. */
  translatedRefs: number;
  /** References by journey id left as they came: none of its trips runs on the date given. */
  notRunningRefs: number;
  /** Alert references to a trip on a day already over, taken out. */
  pastRefs: number;
  /** Alert references to a stop place ("ch:1:sloid:1037"), turned into its parent station. */
  stopPlaces: number;
};

export type FixOptions = {
  translate?: Translate;
  /**
   * Alert references to a trip with a start_date before this day (YYYYMMDD) are taken out. The
   * Swiss alerts name every trip of every day they cover, months back: nine in ten references.
   */
  dropBefore?: string;
};

/** Field 7 of a TripDescriptor is kept only when it is what the standard says: a ModifiedTripSelector. */
function isModifiedTripSelector(bytes: Uint8Array): boolean {
  try {
    return readFields(bytes).every((f) => f.no >= 1 && f.no <= 4 && f.wire === 2);
  } catch {
    return false;
  }
}

/**
 * Rewrites the fields of a message, each through `fix`: undefined keeps the field, null drops it,
 * a list replaces it. Null when nothing changed, or when the message cannot be read (it is then
 * passed on as it came, for MOTIS to judge).
 */
function rewrite(bytes: Uint8Array, fix: (f: Field) => Field[] | null | undefined): Uint8Array | null {
  let fields: Field[];
  try {
    fields = readFields(bytes);
  } catch {
    return null;
  }
  let changed = false;
  const out: Field[] = [];
  for (const f of fields) {
    const r = fix(f);
    if (r === undefined) out.push(f);
    else {
      changed = true;
      if (r !== null) out.push(...r);
    }
  }
  return changed ? writeFields(out) : null;
}

/** Applies `fix` to the length-delimited fields numbered `no` of a message. */
const within = (no: number, fix: (b: Uint8Array) => Uint8Array[] | null) => (msg: Uint8Array) =>
  rewrite(msg, (f) => {
    if (f.no !== no || f.wire !== 2) return undefined;
    const r = fix(f.value);
    return r ? r.map((value) => ({ ...f, value })) : undefined;
  });

const startDate = (trip: Field[]) => {
  const d = trip.find((f) => f.no === START_DATE && f.wire === 2);
  return d && text(d.value);
};
const isPast = (trip: Field[], dropBefore?: string) => {
  const d = dropBefore && startDate(trip);
  return Boolean(d && /^\d{8}$/.test(d) && d < dropBefore!);
};

/** Walks the alerts of a feed down to the trip descriptors of their informed entities. */
function eachAlertTrip(feed: Uint8Array, visit: (trip: Field[]) => void): void {
  const fields = (b: Uint8Array) => {
    try {
      return readFields(b);
    } catch {
      return [];
    }
  };
  for (const e of fields(feed)) {
    if (e.no !== ENTITY || e.wire !== 2) continue;
    for (const a of fields(e.value)) {
      if (a.no !== ALERT || a.wire !== 2) continue;
      for (const s of fields(a.value)) {
        if (s.no !== INFORMED_ENTITY || s.wire !== 2) continue;
        for (const t of fields(s.value)) if (t.no === SELECTOR_TRIP && t.wire === 2) visit(fields(t.value));
      }
    }
  }
}

/** The SBB journey id a Swiss trip descriptor carries in field 7, where the standard has a message. */
const journeyField = (trip: Field[]) => {
  const f = trip.find((x) => x.no === MODIFIED_TRIP && x.wire === 2 && !isModifiedTripSelector(x.value));
  return f && text(f.value);
};

/** The ids the alerts of a feed name their trips by (on dropBefore or later): trip_ids and journey ids. */
export function alertTripIds(feed: Uint8Array, dropBefore?: string): Set<string> {
  const ids = new Set<string>();
  eachAlertTrip(feed, (trip) => {
    if (isPast(trip, dropBefore)) return;
    const id = trip.find((f) => f.no === TRIP_ID && f.wire === 2);
    if (id) ids.add(text(id.value));
    const journey = journeyField(trip);
    if (journey) ids.add(journey);
  });
  return ids;
}

/**
 * Makes a feed of opentransportdata.swiss readable by MOTIS, and its alerts attachable:
 *
 * - The service alerts (GTFS-SA) put a string, the SBB journey id ("ch:1:sjyid:100015:4174-001"),
 *   in field 7 of the trip descriptors of their informed entities. In GTFS-RT field 7 is
 *   modified_trip, a message: a parser that knows it (MOTIS's does) rejects the whole feed. The
 *   field is taken out (the trip is named by its trip_id already). Trip updates and vehicles are
 *   treated the same way, in case.
 * - That journey id is what names the trip reliably. The trip_ids of the alerts are those of the
 *   timetable version the alert was written against; the "TA.<n>" in them is renumbered from one
 *   weekly version to the next: on 7.12.2026, 97% of them named another trip, or one not running
 *   that day, in the current timetable. Some alerts put the journey id in trip_id itself, which the
 *   timetable knows only as original_trip_id. With `translate`, a reference becomes one per trip
 *   of the timetable that this journey (field 7, else trip_id) stands for and that runs on its
 *   start_date (normally one), without start_time: MOTIS takes a trip only if its first
 *   departure is at start_time, and that time too can be the other version's. Without a match,
 *   the reference is passed on as it came.
 * - With `dropBefore`, alert references to trips of days already over are taken out.
 * - Alerts name a station by its stop place ("ch:1:sloid:1037"). The Swiss GTFS has a station as
 *   its platforms ("ch:1:sloid:1037:1:1") under a parent station ("Parentch:1:sloid:1037"), and
 *   only sometimes as a stop of that very id: the reference is turned into the parent station,
 *   which MOTIS applies to all its platforms (an alert at a stop counts for its children).
 */
export function fixFeed(feed: Uint8Array, { translate, dropBefore }: FixOptions = {}): { body: Uint8Array; report: FixReport } {
  const report: FixReport = { entities: 0, fixedTrips: 0, translatedRefs: 0, notRunningRefs: 0, pastRefs: 0, stopPlaces: 0 };
  const dropBadField7 = (trip: Field[]) =>
    trip.filter((f) => {
      const bad = f.no === MODIFIED_TRIP && f.wire === 2 && !isModifiedTripSelector(f.value);
      if (bad) report.fixedTrips++;
      return !bad;
    });

  /** A trip descriptor of a trip update or a vehicle: repaired only. */
  const fixTrip = (bytes: Uint8Array): Uint8Array[] | null => {
    const r = rewrite(bytes, (f) => (f.no === MODIFIED_TRIP && dropBadField7([f]).length === 0 ? null : undefined));
    return r ? [r] : null;
  };

  /** An informed entity: a trip repaired and translated (one entity per trip), a stop place made its station. */
  const fixSelector = (bytes: Uint8Array): Uint8Array[] | null => {
    let fields: Field[];
    try {
      fields = readFields(bytes);
    } catch {
      return null;
    }
    const at = fields.findIndex((f) => f.no === SELECTOR_TRIP && f.wire === 2);
    if (at < 0) {
      const stop = fields.find((f) => f.no === SELECTOR_STOP_ID && f.wire === 2);
      if (!stop || !/^ch:1:sloid:\d+$/.test(text(stop.value))) return null;
      report.stopPlaces++;
      return [writeFields(fields.map((f) => (f === stop ? { ...f, value: utf8('Parent' + text(f.value)) } : f)))];
    }
    let trip: Field[];
    try {
      trip = readFields(fields[at]!.value);
    } catch {
      return null;
    }
    if (isPast(trip, dropBefore)) {
      report.pastRefs++;
      return [];
    }
    const journey = journeyField(trip);
    const repaired = dropBadField7(trip);
    const idField = repaired.find((f) => f.no === TRIP_ID && f.wire === 2);
    const date = startDate(repaired);
    const byJourney = journey ? translate?.(journey, date) : undefined;
    const ids = byJourney?.length ? byJourney : idField ? (translate?.(text(idField.value), date) ?? byJourney) : byJourney;
    if (ids?.length === 0) report.notRunningRefs++;
    if (!ids?.length && repaired.length === trip.length) return null;
    if (ids?.length) report.translatedRefs++;
    const trips = ids?.length
      ? ids.map((id) => [
          { no: TRIP_ID, wire: 2, value: utf8(id) },
          ...repaired.filter((f) => !(f.wire === 2 && (f.no === TRIP_ID || f.no === START_TIME))),
        ])
      : [repaired];
    return trips.map((t) => writeFields(fields.map((f, i) => (i === at ? { ...f, value: writeFields(t) } : f))));
  };

  const fixAlert = within(INFORMED_ENTITY, fixSelector);
  const fixTripIn = within(1, fixTrip);
  const fixEntity = (entity: Uint8Array) =>
    rewrite(entity, (f) => {
      if (f.wire !== 2) return undefined;
      const v = f.no === ALERT ? fixAlert(f.value) : f.no === TRIP_UPDATE || f.no === VEHICLE ? fixTripIn(f.value) : null;
      return v ? [{ ...f, value: v }] : undefined;
    });
  const body =
    rewrite(feed, (f) => {
      if (f.no !== ENTITY || f.wire !== 2) return undefined;
      report.entities++;
      const e = fixEntity(f.value);
      return e ? [{ ...f, value: e }] : undefined;
    }) ?? feed;
  return { body, report };
}

/**
 * The timetable year an id of the Swiss feeds belongs to: "j26" in ".ojp-91-10-A.1.TA.1.j26",
 * "92-12-A-j27-1" or "ojp:9100N:Y:H:j26.85:…". Undefined when it does not say.
 */
export function yearOf(id: string): string | undefined {
  return /(?:^|[.:_-])(j\d{2})(?=[.:_-]|$)/.exec(id)?.[1];
}

const SELECTOR_ROUTE_ID = 2;
const TRIP_ROUTE_ID = 5;

/**
 * The part of a feed for one timetable year: trip updates and vehicles of other years taken out,
 * and the alerts' references to trips and lines of other years (an alert left with none goes too).
 * Anything that does not say its year (stops, agencies) is kept. MOTIS loads each year as a
 * dataset of its own and applies a feed to the dataset it is configured for: given both years, it
 * would create an added trip twice, and report every trip of the other year as not found.
 */
export function forYear(feed: Uint8Array, year: string): Uint8Array {
  const fields = (b: Uint8Array) => {
    try {
      return readFields(b);
    } catch {
      return null;
    }
  };
  const idYear = (msg: Field[] | null, nos: number[]) => {
    for (const f of msg ?? []) if (nos.includes(f.no) && f.wire === 2) {
      const y = yearOf(text(f.value));
      if (y) return y;
    }
    return undefined;
  };
  /** The year of a trip update, vehicle or informed entity, from its trip or route. */
  const yearIn = (msg: Field[] | null, tripNo: number, routeNo?: number) => {
    const trip = msg?.find((f) => f.no === tripNo && f.wire === 2);
    return (trip && idYear(fields(trip.value), [TRIP_ID, TRIP_ROUTE_ID])) ?? (routeNo ? idYear(msg, [routeNo]) : undefined);
  };
  return (
    rewrite(feed, (e) => {
      if (e.no !== ENTITY || e.wire !== 2) return undefined;
      const entity = fields(e.value);
      if (!entity) return undefined;
      const body = entity.find((f) => (f.no === TRIP_UPDATE || f.no === VEHICLE || f.no === ALERT) && f.wire === 2);
      if (!body) return undefined;
      if (body.no !== ALERT) {
        const y = yearIn(fields(body.value), 1);
        return y && y !== year ? null : undefined;
      }
      let kept = 0;
      let dropped = 0;
      const alert = rewrite(body.value, (s) => {
        if (s.no !== INFORMED_ENTITY || s.wire !== 2) return undefined;
        const y = yearIn(fields(s.value), SELECTOR_TRIP, SELECTOR_ROUTE_ID);
        if (y && y !== year) {
          dropped++;
          return null;
        }
        kept++;
        return undefined;
      });
      if (!alert) return undefined;
      if (kept === 0 && dropped > 0) return null;
      return [{ ...e, value: writeFields(entity.map((f) => (f === body ? { ...f, value: alert } : f))) }];
    }) ?? feed
  );
}

/** A feed with a header and nothing else: what is served when a feed has no key. */
export function emptyFeed(now: Date): Uint8Array {
  const header = writeFields([
    { no: 1, wire: 2, value: utf8('2.0') },
    { no: 2, wire: 0, value: varint(0) }, // FULL_DATASET
    { no: 3, wire: 0, value: varint(Math.floor(now.getTime() / 1000)) },
  ]);
  return writeFields([{ no: 1, wire: 2, value: header }]);
}
