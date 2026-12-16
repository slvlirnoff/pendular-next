/**
 * A6 employees: list, detail, CSV upload with geocoding, the address fix queue, moving a pin.
 * T8 address changes: the employee asks (E2), the desk approves or refuses (A1, A6); approving
 * saves the new home and goes through `moveHome` (commute again, saved trips forgotten, requests
 * re-checked).
 */
import { modulesOf } from '@pareto/parking';
import { addressDecisionNews, awaitingMove, homeLine, sameAddressText, contactOf, hrFieldsFromUpload, lastDayNews, uploadMoveNews, mappingProblems, mergeConfig, plateKey, staffRecordProblems, uploadWarnings, welcomeNews, withStaffRecord } from '@pareto/parking/contract';
import { notifyEmployee } from '../notify.js';
import { approveMove, moveHome } from '../domain/address.js';
import { answerAsk, applyCorrection, recordPinFix } from '../domain/correction.js';
import { affectedOf, holdsCount, checkAddressBody, correctionNews, homeToCheck, isCorrection, openAsk, type FixQueueItem, type AddressText, type EmployeeDetail, type EmployeeRow, type LeaveResult, type UploadColumn, type UploadPerson, type UploadResult } from '@pareto/parking/contract';
import type { AddressChangeRequest, Employee, Grant, GeocodeQuality, HomeAddress, HrFieldKey, HrFieldMapping, LatLon, Segment, Weekday } from '@pareto/parking/types';
import { type Service, HttpError, badRequest, notFound } from '../service.js';
import { activeOn, engine } from '../domain/engine.js';
import { companyConfigOf, ptCarRatioOf, workCalendar } from '@pareto/parking';
import { parseCsv } from '../util.js';
import { commuteFor, forgetSaved, inBatches, refresh } from '../saved.js';

/** A list refresh: one page of the staff table at most, a few people at a time (Pareto takes ~3 s). */
const REFRESH_MAX = 100;
const REFRESH_PARALLEL = 4;
import type { Handlers } from './router.js';
import { parseSort, ratioBand, RATIO_BANDS, sortRows, type EmployeeList, type RatioBand } from '@pareto/parking/contract';

const detail = (svc: Service, e: Employee): EmployeeDetail => ({
  employee: e,
  commutes: svc.db.all('commutes').filter((r) => r.employeeId === e.id),
  grants: svc.grantsOf(e.id),
  requests: svc.requestsOf(e.id),
  addressChanges: changesOf(svc, e.id),
});

const changesOf = (svc: Service, employeeId: string): AddressChangeRequest[] =>
  (svc.db.by('addressChanges', 'employee', (a) => a.employeeId).get(employeeId) ?? []).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));

const QUALITY_ORDER: Record<GeocodeQuality, number> = { failed: 0, locality: 1, street: 2, exact: 3 };

const inSwitzerland = (l: LatLon | undefined): boolean => !!l && l.lat >= 45.7 && l.lat <= 47.9 && l.lon >= 5.9 && l.lon <= 10.6;

/** Street, postcode and town from a body, trimmed; null when absent or incomplete. */
function addressTextOf(x: Partial<AddressText> | undefined): AddressText | null {
  if (!x?.address?.trim() || !x.town?.trim()) return null;
  return { address: x.address.trim(), postcode: (x.postcode ?? '').trim(), town: x.town.trim() };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

/** Header names an HR export usually has, in the company's languages. */
const GUESS: Record<string, UploadColumn> = {
  id: 'id', employeeid: 'id', matricule: 'id', personalnummer: 'id', hrid: 'id',
  firstname: 'firstName', prenom: 'firstName', vorname: 'firstName',
  lastname: 'lastName', nom: 'lastName', name: 'lastName', nachname: 'lastName',
  email: 'email', mail: 'email', courriel: 'email',
  site: 'site', lieudetravail: 'site', standort: 'site', worksite: 'site',
  department: 'department', departement: 'department', abteilung: 'department', service: 'department',
  costcentre: 'costCentre', costcenter: 'costCentre', centredecouts: 'costCentre', kostenstelle: 'costCentre', cc: 'costCentre',
  address: 'address', adresse: 'address', street: 'address', rue: 'address', strasse: 'address',
  postcode: 'postcode', npa: 'postcode', zip: 'postcode', plz: 'postcode', postalcode: 'postcode',
  town: 'town', city: 'town', localite: 'town', ville: 'town', ort: 'town',
  contractpct: 'contractPct', taux: 'contractPct', tauxdactivite: 'contractPct', pensum: 'contractPct', fte: 'contractPct',
  grade: 'grade', classe: 'grade', stufe: 'grade',
  hiredon: 'hiredOn', entree: 'hiredOn', dateentree: 'hiredOn', eintritt: 'hiredOn', startdate: 'hiredOn',
  shift: 'shift', horaire: 'shift', schicht: 'shift',
  leaveson: 'leavesOn', enddate: 'leavesOn', lastday: 'leavesOn', leavingdate: 'leavesOn', sortie: 'leavesOn', datesortie: 'leavesOn', datedesortie: 'leavesOn', austritt: 'leavesOn', austrittsdatum: 'leavesOn',
  // T16: more HR columns
  language: 'language', langue: 'language', sprache: 'language', lingua: 'language',
  workdays: 'workdays', jours: 'workdays', arbeitstage: 'workdays',
  start: 'start', debut: 'start', arrivee: 'start', beginn: 'start',
  end: 'end', fin: 'end', depart: 'end', ende: 'end',
  // B2 (R11): the usual working hours ("Usual start" went to Hired on, "Usual end" was left out).
  usualstart: 'start', starttime: 'start', heurearrivee: 'start', heuredebut: 'start', arbeitsbeginn: 'start', orainizio: 'start', usualarrival: 'start',
  usualend: 'end', endtime: 'end', heuredepart: 'end', heurefin: 'end', arbeitsende: 'end', orafine: 'end', usualdeparture: 'end',
  plate: 'plate', plaque: 'plate', immatriculation: 'plate', kennzeichen: 'plate', nummernschild: 'plate', targa: 'plate', carplate: 'plate', numberplate: 'plate',
  oncall: 'onCall', piquet: 'onCall', pikett: 'onCall',
  shiftwork: 'shiftWork', travailenequipe: 'shiftWork', schichtarbeit: 'shiftWork',
  companycar: 'companyCar', voituredeservice: 'companyCar', geschaftswagen: 'companyCar', firmenwagen: 'companyCar',
  reducedmobility: 'reducedMobility', mobilitereduite: 'reducedMobility',
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * T13: what a last day changes. A dry run works on a copy of the person (nothing stored); else the
 * last day is stored and settled (grants end, requests close, freed spaces go down the waitlist).
 */
function leave(svc: Service, id: string, lastDay: string, dryRun: boolean, by: string): LeaveResult {
  const e = svc.employee(id);
  if (!DATE.test(lastDay)) badRequest('lastDay is a date, YYYY-MM-DD');
  if (e.employment?.from && lastDay < e.employment.from) badRequest(`The last day is before the first day (${e.employment.from})`);
  const next: Employee = { ...e, employment: { ...e.employment, to: lastDay } };
  const before = new Set(svc.db.all('requests').filter((r) => r.status === 'waitlisted').map((r) => r.id));
  const fx = dryRun ? engine.leaverEffects(next, svc.leaverState(e.id), svc.now, svc.today(), by, svc.config.carpool) : (svc.db.put('employees', next), svc.settleLeaver(e.id, by));
  const promoted = dryRun
    ? []
    : [...before]
        .map((rid) => svc.db.get('requests', rid)!)
        .filter((r) => r.status === 'granted')
        .map((r) => {
          const g = svc.grantsOf(r.employeeId).find((x) => x.requestId === r.id);
          const b = svc.bookingsOf(r.employeeId).find((x) => x.requestId === r.id && x.status === 'granted');
          return { requestId: r.id, employeeId: r.employeeId, name: svc.nameOf(svc.employee(r.employeeId)), ...(g ? { from: g.from } : b ? { date: b.date } : {}) };
        });
  return {
    employeeId: e.id,
    lastDay,
    dryRun,
    grantsEnded: fx.grants.map((g) => ({ grantId: g.id, offerId: g.offerId, kind: g.kind, endedOn: g.endedOn! })),
    requestsClosed: fx.closed,
    requestsShortened: fx.shortened,
    bookingsCancelled: fx.bookings.length,
    freed: fx.freed.map((f) => ({ carParkId: f.carParkId, ...(f.from ? { from: f.from } : {}), ...(f.date ? { date: f.date } : {}) })),
    promoted,
    named: namedEffects(svc, fx),
    ...notWorkingDayOf(svc.config, e.siteId, lastDay),
  };
}

/** B6 (Y8): a last day on a weekend or a holiday is most likely a typo: say so, with the working day before. */
function notWorkingDayOf(config: Service['config'], siteId: string, lastDay: string): Pick<LeaveResult, 'notWorkingDay'> {
  const cal = workCalendar(config, siteId);
  if (cal.isWorkingDay(lastDay)) return {};
  return { notWorkingDay: { why: cal.isHoliday(lastDay) ? 'holiday' : 'weekend', workingDayBefore: cal.previous(lastDay) } };
}

/** U2: the grants and requests a last day touches, each with its offer name and dates. */
function namedEffects(svc: Service, fx: ReturnType<typeof engine.leaverEffects>): NonNullable<LeaveResult['named']> {
  const name = (x: { offerId: string; offerVersion?: number }) => svc.offerOf(x).name;
  const grants = fx.grants
    .filter((g) => g.employeeId === fx.employeeId)
    .map((g) => {
      const neverRuns = g.endedOn! < g.from;
      // B6 (Y8): a yearly or monthly amount says what it still pays, prorated by day.
      const pay = neverRuns ? undefined : engine.subsidyPayOf(g, svc.offerOf(g), svc.today());
      return { kind: 'grant' as const, id: g.id, offerName: name(g), from: g.from, to: g.to, change: neverRuns ? ('neverRuns' as const) : ('ends' as const), ...(neverRuns ? {} : { on: g.endedOn! }), ...(pay ? { pay: { rateChf: pay.rateChf, per: pay.per, heldChf: pay.heldChf } } : {}) };
    });
  const reqs = [...fx.closed.map((id) => [id, 'closed'] as const), ...fx.shortened.map((id) => [id, 'shortened'] as const)].flatMap(([id, change]) => {
    const r = svc.db.get('requests', id);
    if (!r) return [];
    return [{ kind: 'request' as const, id, offerName: name(r), ...(r.period ? { from: r.period.from, to: r.period.to } : r.dates?.length ? { from: r.dates[0]!, to: r.dates.at(-1)! } : {}), change, ...(change === 'shortened' ? { on: fx.lastDay } : {}) }];
  });
  return [...grants, ...reqs];
}

/** Upload columns the HR mapping names, by normalised column name (C1). */
const HR_TO_UPLOAD: Partial<Record<HrFieldKey, UploadColumn>> = { department: 'department', costCentre: 'costCentre', contractPct: 'contractPct', grade: 'grade', hiredOn: 'hiredOn', workPattern: 'shift', seniorityYears: 'hiredOn', onCall: 'onCall', shiftWork: 'shiftWork', companyCar: 'companyCar', reducedMobility: 'reducedMobility' };
/**
 * Upload columns the HR mapping names, by normalised column name (C1). T16: an HR export or LDAP
 * attribute that reaches the tool as a column of the same file counts too.
 */
export function hrColumns(map: Partial<Record<HrFieldKey, HrFieldMapping>>): Record<string, UploadColumn> {
  const out: Record<string, UploadColumn> = {};
  for (const [k, m] of Object.entries(map) as [HrFieldKey, HrFieldMapping][]) {
    const col = HR_TO_UPLOAD[k];
    if (col && m && m.source !== 'none' && m.column && !out[norm(m.column)]) out[norm(m.column)] = col;
  }
  return out;
}

/** What a person holds today or later (permit, subsidy...): what moves when they leave. */
function holdsOf(svc: Service, id: string, today: string) {
  return [...new Set(svc.grantsOf(id).filter((g) => g.employeeId === id && (g.endedOn ?? g.to) >= today && !(g.endedOn && g.endedOn < g.from)).map((g) => g.kind))];
}

const WEEK: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const employeeRoutes: Handlers = {
  'GET /api/employees': ({ svc, who, query: q }) => {
    svc.deskRead(who);
    return employeeList(svc, q);
  },
  'GET /api/employees/:id': async ({ svc, who, params, save }) => {
    svc.selfOrDesk(who, params.id);
    const e = svc.employee(params.id);
    await commuteFor(svc, e, save);
    return detail(svc, e);
  },

  // T9: fetch the commute, Pareto and Paths again (live), for one person or a list. These run
  // outside the write queue (app.ts FETCH_ROUTES); each answer is saved in a short step of its own.
  'POST /api/employees/:id/refresh': async ({ svc, who, params, body, save }) => {
    svc.selfOrDesk(who, params.id);
    return refresh(svc, params.id, body ?? {}, save);
  },
  'POST /api/employees/refresh': async ({ svc, who, body, save }) => {
    svc.deskRead(who);
    const ids = Array.isArray(body?.employeeIds) ? body.employeeIds : badRequest('employeeIds is required');
    if (ids.length > REFRESH_MAX) badRequest(`At most ${REFRESH_MAX} employees at once`);
    for (const id of ids) svc.employee(id);
    return inBatches(ids, REFRESH_PARALLEL, (id) => refresh(svc, id, { ...(body.what ? { what: body.what } : {}), ...(body.dates ? { dates: body.dates } : {}) }, save));
  },

  'POST /api/employees/upload': async ({ svc, who, body }) => {
    const dry = !!body?.dryRun;
    if (dry) svc.deskRead(who);
    else svc.deskWrite(who);
    if (typeof body?.csv !== 'string' || !body.csv.trim()) badRequest('csv is required');
    const table = parseCsv(body.csv);
    const head = table[0] ?? [];
    const mapping: Record<string, UploadColumn> = {};
    // C1: the company's HR mapping (CompanyConfig.hrFields, source "upload") names its columns.
    const fromConfig = hrColumns(svc.config.hrFields);
    for (const h of head) mapping[h] = body.mapping?.[h] ?? svc.db.meta.uploadMapping[h] ?? fromConfig[norm(h)] ?? GUESS[norm(h)] ?? 'ignore';
    const col = (row: string[], c: UploadColumn) => {
      const i = head.findIndex((h) => mapping[h] === c);
      return i < 0 ? '' : (row[i] ?? '').trim();
    };
    const out: UploadResult = { rows: Math.max(0, table.length - 1), added: 0, updated: 0, geocoded: { exact: 0, street: 0, locality: 0, failed: 0 }, errors: [], mapping };
    // T13: who joins and who leaves with this file.
    const today = svc.today();
    const seen = new Set<string>();
    const joining: UploadPerson[] = [];
    const leaving: UploadPerson[] = [];
    const leaversToSettle: string[] = [];
    if (body.missingLeaveOn !== undefined && (typeof body.missingLeaveOn !== 'string' || !DATE.test(body.missingLeaveOn))) badRequest('missingLeaveOn is a date, YYYY-MM-DD');
    const sites = svc.db.meta.sites;
    // Cyprien 10 Dec: a company with one site needs no site column (everyone works there).
    const onlySite = sites.length === 1 ? sites[0]! : undefined;
    const needed: UploadColumn[] = onlySite ? ['id', 'address', 'town'] : ['id', 'site', 'address', 'town'];
    for (const need of needed) if (!Object.values(mapping).includes(need)) out.errors.push({ line: 1, message: `No column is mapped to ${need}` });
    // B2 (Y16, R11): one column, one field; two headers on one field lose one of them.
    for (const d of mappingProblems(mapping)) out.errors.push({ line: 1, message: `${d.headers.join(' and ')} are both mapped to ${d.column}: map one of them to another field or Ignore` });
    if (out.errors.length) return out;
    // B2 (Y16, S11): the same e-mail, id or plate twice, odd e-mails: reported, the lines still go in.
    const warnings = uploadWarnings(
      table.slice(1).map((row, i) => ({ line: i + 2, id: col(row, 'id'), email: col(row, 'email'), plate: col(row, 'plate') })),
      svc.db.all('employees').map((e) => ({ id: e.id, email: e.email, plates: (e.vehicles ?? []).map((v) => v.plate) })),
    );
    if (warnings.length) out.warnings = warnings;
    for (let i = 1; i < table.length; i++) {
      const row = table[i]!;
      const line = i + 1;
      const id = col(row, 'id');
      const siteText = col(row, 'site');
      const site = siteText ? sites.find((s) => s.id === siteText || norm(s.name) === norm(siteText)) : onlySite;
      if (!id) {
        out.errors.push({ line, message: 'No id' });
        continue;
      }
      if (!site) {
        out.errors.push({ line, message: `Unknown site "${siteText}" (known: ${sites.map((s) => s.name).join(', ')})` });
        continue;
      }
      const pctText = col(row, 'contractPct').replace('%', '');
      // Run 5 C-05: a field whose column the file does not map keeps the value on record.
      const contractPct = pctText ? Number(pctText) : (svc.db.get('employees', id)?.contractPct ?? 100);
      if (!(contractPct >= 10 && contractPct <= 100)) {
        out.errors.push({ line, message: `Work rate "${pctText}" is not between 10 and 100` });
        continue;
      }
      const old = svc.db.get('employees', id);
      seen.add(id);
      const hiredOn = col(row, 'hiredOn');
      const leavesOn = col(row, 'leavesOn');
      if ((hiredOn && !DATE.test(hiredOn)) || (leavesOn && !DATE.test(leavesOn))) {
        out.errors.push({ line, message: `Dates are YYYY-MM-DD: "${hiredOn || leavesOn}"` });
        continue;
      }
      if (hiredOn && leavesOn && leavesOn < hiredOn) {
        out.errors.push({ line, message: `Leaves on ${leavesOn}, before the first day ${hiredOn}` });
        continue;
      }
      const address = col(row, 'address');
      const postcode = col(row, 'postcode');
      const town = col(row, 'town');
      const differs = !old || old.home.address !== address || old.home.postcode !== postcode || old.home.town !== town;
      // AG6 (Q5): a spelling of the same place never undoes the record; an approved move waiting for its date is kept.
      const fileText = { address, postcode, town };
      const waiting = old && differs ? svc.db.all('addressChanges').find((a) => a.employeeId === id && awaitingMove(a)) : undefined;
      // The file still says what a correction in the tool replaced (the record is right, HR's file is not yet).
      const corrected = old && differs ? svc.db.all('addressChanges').some((a) => a.employeeId === id && isCorrection(a) && a.status === 'approved' && sameAddressText(a.requested, old.home) && sameAddressText(fileText, a.current)) : false;
      const keptWhy = !old || !differs ? null : waiting && (sameAddressText(fileText, waiting.current) || sameAddressText(fileText, waiting.requested)) ? 'move' : sameAddressText(fileText, old.home) ? 'spelling' : corrected ? 'corrected' : null;
      if (keptWhy) (out.addressesKept ??= []).push({ line, employeeId: id, file: homeLine(fileText), record: homeLine(keptWhy === 'move' ? waiting!.requested : old!.home), why: keptWhy });
      const moved = differs && !keptWhy;
      if (moved && old) out.addressesMoved = (out.addressesMoved ?? 0) + 1;
      // Cyprien 10 Dec: the upload saves people at once; a background job finds new addresses
      // (dataJobs.ts). Until then the home has no location ('failed' quality, queued).
      const home: Employee['home'] = moved ? { address, postcode, town, quality: 'failed' } : old!.home;
      if (moved) out.toLocate = (out.toLocate ?? 0) + 1;
      else out.geocoded[home.quality]++;
      const shiftId = col(row, 'shift') || old?.workPattern.shiftId;
      const shift = shiftId ? site.shifts.find((s) => s.id === shiftId || norm(s.name.fr) === norm(shiftId)) : undefined;
      // T16: a shift the site does not have is reported; the person is kept with their hours.
      if (shiftId && !shift && col(row, 'shift')) out.errors.push({ line, message: `Shift "${shiftId}" is not a shift of ${site.name} (known: ${site.shifts.map((x) => x.id).join(', ') || 'none'}); kept without a shift` });
      const yes = (c: UploadColumn, was: boolean | undefined): boolean | undefined => {
        const v = norm(col(row, c));
        if (!v) return was;
        return ['1', 'yes', 'oui', 'ja', 'si', 'true', 'x', 'y', 'o'].includes(v);
      };
      const days = col(row, 'workdays')
        .toLowerCase()
        .split(/[\s,;/|]+/)
        .map((d) => d.slice(0, 3))
        .filter((d): d is Weekday => (WEEKDAYS as string[]).includes(d));
      const lang = col(row, 'language').toLowerCase().slice(0, 2);
      const time = (c: UploadColumn) => (/^\d{1,2}:\d{2}$/.test(col(row, c)) ? col(row, c).padStart(5, '0') : '');
      const basePattern = shift ? { weekdays: shift.weekdays, start: shift.start, end: shift.end, shiftId: shift.id } : (old?.workPattern ?? { weekdays: WEEK, start: site.arrivalWindow.to, end: '17:00' });
      const workPattern = shift ? basePattern : { ...basePattern, ...(days.length ? { weekdays: days } : {}), ...(time('start') ? { start: time('start') } : {}), ...(time('end') ? { end: time('end') } : {}) };
      const onCall = yes('onCall', old?.hr.onCall);
      const shiftWork = yes('shiftWork', old?.hr.shiftWork);
      const companyCar = yes('companyCar', old?.hr.companyCar);
      const reducedMobility = yes('reducedMobility', (old?.hr as { reducedMobility?: boolean } | undefined)?.reducedMobility);
      // Run 5 C-05: start from the record, so fields the file has no column for (internal phone,
      // mobile, licence, PT pass, e-mail choice…) keep their value; only mapped columns change.
      const e: Employee = {
        ...(old ?? {}),
        id,
        firstName: col(row, 'firstName') || old?.firstName || '',
        lastName: col(row, 'lastName') || old?.lastName || '',
        email: col(row, 'email') || old?.email || '',
        language: (['fr', 'de', 'it', 'en'] as const).find((l) => l === lang) ?? old?.language ?? 'fr',
        siteId: site.id,
        department: col(row, 'department') || old?.department || '',
        costCentre: col(row, 'costCentre') || old?.costCentre || '',
        contractPct,
        workPattern,
        home,
        hr: { ...(old?.hr ?? { grade: '', seniorityYears: 0, hiredOn: '', onCall: false, shiftWork: false, companyCar: false }), ...(col(row, 'grade') ? { grade: col(row, 'grade') } : {}), ...(col(row, 'hiredOn') ? { hiredOn: col(row, 'hiredOn'), seniorityYears: Math.max(0, Number(svc.today().slice(0, 4)) - Number(col(row, 'hiredOn').slice(0, 4))) } : {}), ...(shift ? { shiftWork: true } : {}), ...(onCall !== undefined ? { onCall } : {}), ...(shiftWork !== undefined ? { shiftWork: shiftWork || !!shift } : {}), ...(companyCar !== undefined ? { companyCar } : {}), ...(reducedMobility !== undefined ? { reducedMobility } : {}) },
        declared: old?.declared ?? {},
        ...(old?.persona ? { persona: old.persona } : {}),
        ...(old?.vehicles ? { vehicles: old.vehicles } : {}),
        ...(old?.carpool ? { carpool: old.carpool } : {}),
      };
      // B2: a plate column adds the car when the person has no vehicle with that plate.
      const plate = col(row, 'plate');
      if (plate && !(e.vehicles ?? []).some((v) => plateKey(v.plate) === plateKey(plate))) e.vehicles = [...(e.vehicles ?? []), { plate: plate.toUpperCase(), kind: 'car' }];
      // T13: a first day still to come makes a joiner; a last day makes a leaver. Kept when the file says nothing.
      const employment = { ...old?.employment, ...(hiredOn && (!old || hiredOn > today) ? { from: hiredOn } : {}), ...(leavesOn ? { to: leavesOn } : {}) };
      if (employment.from || employment.to) e.employment = employment;
      const name = `${e.firstName} ${e.lastName}`.trim();
      if (!old) joining.push({ employeeId: id, name, ...(employment.from ? { on: employment.from } : {}) });
      if (leavesOn && leavesOn !== old?.employment?.to) {
        leaving.push({ employeeId: id, name, on: leavesOn, ...(old ? { holds: holdsOf(svc, id, today) } : {}) });
        leaversToSettle.push(id);
      }
      if (old) out.updated++;
      else out.added++;
      (out.lines ??= []).push({ line, id, outcome: old ? 'updated' : 'added' });
      if (dry) continue;
      svc.db.put('employees', e);
      // AG6: a real change in the file is a move from today, kept on the person's address history.
      if (moved && old) {
        for (const x of svc.db.all('addressChanges').filter((y) => y.employeeId === id && awaitingMove(y))) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
        svc.db.put('addressChanges', { id: svc.db.nextId('AC'), employeeId: id, createdAt: svc.now, current: old.home, requested: home, effectiveOn: today, status: 'approved', kind: 'move', origin: 'upload', decidedAt: svc.now, decidedBy: svc.deskWrite(who), appliedOn: today });
        notifyEmployee(svc, uploadMoveNews(id, homeLine(home)));
      }
      // Q3 (Cyprien 10 Dec): a joiner hears from us on upload (e-mail), before they ever open the app.
      if (!old && employment.from && employment.from > today) notifyEmployee(svc, welcomeNews(e, employment.from, 'upload', today, modulesOf(svc.config).parking));
      if (moved || old?.siteId !== e.siteId) {
        // The old commute and saved trips were from another home or site: the jobs bring new ones.
        for (const r of svc.db.all('commutes').filter((x) => x.employeeId === e.id)) svc.db.remove('commutes', `${r.employeeId}@${r.siteId}`);
        forgetSaved(svc, e.id);
        if (moved) svc.dataJobs?.add('addresses', [e.id]);
        else if (e.home.location) {
          svc.dataJobs?.add('commutes', [e.id]);
          svc.dataJobs?.add('trips', [e.id]);
        }
      }
    }
    // T13: people not in the file. In a full staff list they leave (on missingLeaveOn, default today);
    // people who already left before today are not counted again.
    const missing = svc.db.all('employees').filter((e) => !seen.has(e.id) && !(e.employment?.to && e.employment.to < today));
    const missingOn = body.missingLeaveOn ?? today;
    if (body.fullList) {
      for (const e of missing) {
        if (e.employment?.to && e.employment.to <= missingOn) continue;
        leaving.push({ employeeId: e.id, name: svc.nameOf(e), on: missingOn, holds: holdsOf(svc, e.id, today), missing: true });
        leaversToSettle.push(e.id);
        if (!dry) svc.db.put('employees', { ...e, employment: { ...e.employment, to: missingOn } });
      }
    }
    out.diff = { joining, leaving, notInList: missing.length };
    if (!dry) {
      svc.db.meta.uploadMapping = mapping;
      // B2 (Y16, R13): the upload's columns fill the HR data mapping (fields the desk left unset).
      const c = svc.db.meta.company;
      const before = companyConfigOf(c).hrFields ?? {};
      const hr = hrFieldsFromUpload(mapping, before);
      if (hr) {
        out.hrFieldsMapped = (Object.keys(hr) as HrFieldKey[]).filter((k) => !before[k]);
        svc.db.meta.company = { ...c, config: mergeConfig(c, { hrFields: hr }) };
      }
      svc.db.touchMeta();
      for (const id of leaversToSettle) svc.settleLeaver(id, svc.deskWrite(who));
    }
    return out;
  },

  'GET /api/data-jobs': ({ svc, who }) => {
    svc.deskRead(who);
    return svc.dataJobs!.status();
  },

  'POST /api/employees/:id/leave': ({ svc, who, params, body }) => {
    const dry = !!body?.dryRun;
    const by = dry ? (svc.deskRead(who), 'system') : svc.deskWrite(who);
    if (typeof body?.lastDay !== 'string') badRequest('lastDay is required');
    const out = leave(svc, params.id, body.lastDay, dry, by);
    // Run 5 H-03: the person hears it in their news, not only on Today.
    if (!dry) notifyEmployee(svc, lastDayNews(params.id, body.lastDay, svc.today()));
    return out;
  },

  // B5 (Q2): HR's staff record, one person at a time: contract % and a joiner's first day.
  'PUT /api/employees/:id/record': ({ svc, who, params, body }) => {
    svc.deskWrite(who, 'employees');
    const problems = staffRecordProblems(body);
    if (problems.length) badRequest(problems.join('; '));
    const next = withStaffRecord(svc.employee(params.id), body);
    svc.db.put('employees', next);
    return { employeeId: next.id, contractPct: next.contractPct, ...(next.employment ? { employment: next.employment } : {}) };
  },

  'GET /api/geocode/queue': ({ svc, who }) => {
    svc.deskRead(who);
    // AG4: every home not confirmed and not a clean house match, people in an open yearly round first.
    const asks = new Map(svc.db.all('addressAsks').filter((a) => a.status === 'open').map((a) => [a.employeeId, a]));
    // Run 5 C-02: people already asked who answered say so (Anna Meier), latest answer per person.
    const answered = new Map(svc.db.all('addressAsks').filter((a) => a.status === 'answered').sort((a, b) => (a.answeredAt ?? '').localeCompare(b.answeredAt ?? '')).map((a) => [a.employeeId, a]));
    // ST10b: the open yearly rounds' requests only.
    const openRounds = svc.roundsNotDaily().filter((r) => r.kind === 'yearly' && r.status !== 'published').map((r) => r.id);
    const inRound = new Set(svc.db.sliceMany('requests', 'round', (r) => r.roundId, openRounds).filter((r) => r.status !== 'cancelled' && r.status !== 'expired').map((r) => r.employeeId));
    return svc.db
      .all('employees')
      .filter((e) => homeToCheck(e.home))
      .map((e): FixQueueItem => {
        const ask = asks.get(e.id);
        return {
          employeeId: e.id,
          name: svc.nameOf(e),
          siteId: e.siteId,
          address: [e.home.address, `${e.home.postcode} ${e.home.town}`.trim()].filter(Boolean).join(', '),
          matched: e.home.quality === 'failed' ? null : e.home.quality === 'locality' ? `${e.home.postcode} ${e.home.town}`.trim() : [e.home.address, `${e.home.postcode} ${e.home.town}`.trim()].filter(Boolean).join(', '),
          quality: e.home.quality,
          ...(e.home.location ? { location: e.home.location } : {}),
          ...(e.home.doubts?.length ? { doubts: e.home.doubts } : {}),
          ...(e.home.farFromTownKm ? { farFromTownKm: e.home.farFromTownKm } : {}),
          ...(ask ? { ask: { id: ask.id, createdAt: ask.createdAt, dueOn: ask.dueOn, ...(ask.remindedAt ? { remindedAt: ask.remindedAt } : {}) } } : {}),
          ...(() => {
            const x = ask ? undefined : answered.get(e.id);
            return x ? { answered: { id: x.id, createdAt: x.createdAt, ...(x.answeredAt ? { answeredAt: x.answeredAt } : {}), ...(x.answer ? { answer: x.answer } : {}) } } : {};
          })(),
          ...(inRound.has(e.id) ? { inOpenRound: true } : {}),
        };
      })
      .sort((a, b) => Number(!!b.inOpenRound) - Number(!!a.inOpenRound) || QUALITY_ORDER[a.quality] - QUALITY_ORDER[b.quality] || a.employeeId.localeCompare(b.employeeId));
  },
  'PUT /api/employees/:id/location': async ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const e = svc.employee(params.id);
    const loc = body?.location;
    if (!inSwitzerland(loc)) badRequest('location must be a point in Switzerland, { lat, lon }');
    // The address picked in the search goes with the pin, so the town is not left as the file's (B6-03).
    const text = addressTextOf(body?.address);
    const home: HomeAddress = { ...e.home, ...(text ?? {}), location: { lat: loc.lat, lon: loc.lon }, quality: 'exact', geocoder: 'desk', confirmed: { by: who.kind === 'desk' && who.user.role === 'hr' ? 'hr' : 'desk', at: svc.now, userId: by } };
    delete home.doubts;
    delete home.farFromTownKm;
    const moved = await moveHome(svc, e, home, by, { corrected: true });
    // AG0: kept as a correction, so the person page and the employee read who changed what.
    recordPinFix(svc, e.id, e.home, home, by, moved.affects);
    return detail(svc, svc.employee(e.id));
  },

  // T8: the employee asks for a new address; the desk approves or refuses it.
  'GET /api/me/address': ({ svc, who }) => changesOf(svc, svc.employeeOf(who).id),
  'POST /api/me/address': async ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const bad = checkAddressBody(body, svc.today());
    if (bad) badRequest(bad);
    const text = addressTextOf(body)!;
    const g = await svc.opts.geocoder.geocode(text).catch(() => null);
    // A new ask replaces one still waiting.
    for (const x of changesOf(svc, e.id).filter((y) => y.status === 'pending')) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
    const requested: HomeAddress = { ...text, quality: g?.quality ?? 'failed', ...(g?.location ? { location: g.location } : {}), ...(g?.geocoder ? { geocoder: g.geocoder } : {}) };
    const a: AddressChangeRequest = {
      id: svc.db.nextId('AC'),
      employeeId: e.id,
      createdAt: svc.now,
      current: e.home,
      requested,
      effectiveOn: body.effectiveOn,
      status: 'pending',
      kind: 'move',
      origin: 'employee',
      affects: affectedOf(svc.requestsOf(e.id), svc.grantsOf(e.id).filter((g) => g.employeeId === e.id), svc.today()),
    };
    svc.db.put('addressChanges', a);
    // AG3: a move answers an open ask to check the address.
    const ask = openAsk(svc.db.all('addressAsks'), e.id);
    if (ask) answerAsk(svc, ask, 'moving', a.id);
    return a;
  },
  'GET /api/desk/address-changes': ({ svc, who, query }) => {
    svc.deskRead(who);
    const status = query.get('status');
    return svc.db
      .all('addressChanges')
      .filter((a) => !status || a.status === status)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      // Run 5 C-01: a pending row says what the person holds now (Valérie: a 2026 permit and a 2027 request).
      .map((a) => (a.status === 'pending' ? { ...a, holds: holdsCount(svc.requestsOf(a.employeeId), svc.grantsOf(a.employeeId).filter((g) => g.employeeId === a.employeeId), svc.today()) } : a));
  },
  'POST /api/desk/address-changes/:id/decide': async ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const a = svc.db.get('addressChanges', params.id) ?? notFound(`address change ${params.id}`);
    if (a.status !== 'pending') throw new HttpError(409, 'decided', `The address change is ${a.status}`);
    // Q2: a correction that changes results is confirmed by the mobility manager, not HR.
    if (isCorrection(a) && a.needsDesk?.includes('resultsChange') && who.kind === 'desk' && who.user.role === 'hr') throw new HttpError(403, 'mobilityManager', 'The mobility manager confirms a correction that changes results');
    const approve = body?.approve === true;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!approve && !reason) badRequest('Refusing needs a reason the employee reads');
    const loc = body?.location;
    if (loc && !inSwitzerland(loc)) badRequest('location must be a point in Switzerland, { lat, lon }');
    if (approve && !loc && !a.requested.location) badRequest('The new address has no point on the map: place the pin (location) to approve');
    const decided: AddressChangeRequest = { ...a, status: approve ? 'approved' : 'refused', decidedAt: svc.now, decidedBy: by, ...(reason ? { reason } : {}), ...(loc ? { fixedLocation: { lat: loc.lat, lon: loc.lon } } : {}) };
    const line = (h: HomeAddress) => [h.address, `${h.postcode} ${h.town}`.trim()].filter(Boolean).join(', ');
    if (!approve) {
      const { needsDesk: _n, ...kept } = decided;
      svc.db.put('addressChanges', isCorrection(a) ? kept : decided);
      // U5: the employee hears the answer.
      notifyEmployee(svc, isCorrection(a) ? correctionNews(a.employeeId, 'desk', line(a.requested), { refused: reason }) : addressDecisionNews(a.employeeId, false, line(a.requested), a.effectiveOn, reason, svc.today()));
      return isCorrection(a) ? kept : decided;
    }
    const text = addressTextOf(body?.address);
    const home: HomeAddress = { ...a.requested, ...(text ?? {}), ...(loc ? { location: { lat: loc.lat, lon: loc.lon }, quality: 'exact' as const, geocoder: 'desk' as const } : {}) };
    if (isCorrection(a)) {
      // AG0: a correction applies at once (no move date); the desk's approval confirms the home.
      const confirmed: HomeAddress = { ...home, confirmed: { by: who.kind === 'desk' && who.user.role === 'hr' ? 'hr' : 'desk', at: svc.now, userId: by } };
      return applyCorrection(svc, svc.employee(a.employeeId), confirmed, by, { origin: a.origin ?? 'employee', existing: { ...a, decidedBy: by }, ...(a.askId ? { askId: a.askId } : {}), ...(a.note ? { note: a.note } : {}) });
    }
    // On the move date (Cyprien, 10 Dec): now when it has come, else when the clock reaches it.
    const out = await approveMove(svc, decided, home, by);
    notifyEmployee(svc, addressDecisionNews(a.employeeId, true, line(home), a.effectiveOn, undefined, svc.today()));
    return out;
  },
};

/** The columns the staff list sorts by (tables review, 15 Dec). */
export const EMPLOYEE_SORT_KEYS = ['id', 'name', 'site', 'department', 'town', 'quality', 'segment', 'ptMin', 'carMin', 'ratio'] as const;

/**
 * GET /api/employees: the list contract (q, sort, page, pageSize, named filters: siteId, department,
 * quality, segment, ratio, employment, ids). `all` (export) returns every matching row.
 */
export function employeeList(svc: Service, q: URLSearchParams, opts: { all?: boolean } = {}): EmployeeList {
  const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
  // Perf H: up to 2000 a page, so the desk's staff list (names, departments) takes a few calls, not 24.
  const size = Math.min(2000, Math.max(1, Number(q.get('pageSize') ?? 50) || 50));
  const text = (q.get('q') ?? '').toLowerCase();
  const ids = q.get('ids') ? new Set(q.get('ids')!.split(',')) : null;
  const ratio = (RATIO_BANDS as readonly string[]).includes(q.get('ratio') ?? '') ? (q.get('ratio') as RatioBand) : null;
  const sort = parseSort(q.get('sort'), EMPLOYEE_SORT_KEYS);
  const today = svc.today();
  const matched = svc.db
    .all('employees')
    .filter((e) => (!q.get('siteId') || e.siteId === q.get('siteId')) && (!q.get('department') || e.department === q.get('department')))
    .filter((e) => !text || `${svc.nameOf(e)} ${e.id} ${e.home.town}`.toLowerCase().includes(text))
    // F8: a list from a report ("permit holders who drive to customers").
    .filter((e) => !ids || ids.has(e.id))
    // T13: joining = first day still to come; leaving = a last day set (past ones included, the desk still sees them).
    .filter((e) => !q.get('employment') || (q.get('employment') === 'joining' ? !!e.employment?.from && e.employment.from > today : q.get('employment') === 'leaving' ? !!e.employment?.to : true))
    .map((e) => {
      const r = svc.commuteOf(e);
      return { e, r, ratio: ptCarRatioOf(r ?? null) };
    });
  // Chip and menu counts ignore their own filter, so every option shows what it would give.
  const bySegment: Record<Segment, number> = { goodPt: 0, cycling: 0, noAlternative: 0 };
  const byQuality: Record<GeocodeQuality, number> = { exact: 0, street: 0, locality: 0, failed: 0 };
  const byRatio: Record<RatioBand, number> = { lt15: 0, '15to25': 0, gt25: 0 };
  const segOk = (x: (typeof matched)[number]) => !q.get('segment') || (x.r?.segment ?? null) === q.get('segment');
  const qualOk = (x: (typeof matched)[number]) => !q.get('quality') || x.e.home.quality === q.get('quality');
  const ratioOk = (x: (typeof matched)[number]) => !ratio || ratioBand(x.ratio) === ratio;
  for (const x of matched) {
    const segment = x.r?.segment ?? null;
    if (segment && qualOk(x) && ratioOk(x)) bySegment[segment]++;
    if (segOk(x) && ratioOk(x)) byQuality[x.e.home.quality]++;
    const band = ratioBand(x.ratio);
    if (band && segOk(x) && qualOk(x)) byRatio[band]++;
  }
  const farFromTown = matched.filter(({ e }) => !!e.home.farFromTownKm).length;
  const shown = sortRows(
    matched.filter((x) => segOk(x) && qualOk(x) && ratioOk(x)),
    sort,
    ({ e, r, ratio: rt }, key) => {
      switch (key) {
        case 'id': return e.id;
        case 'name': return svc.nameOf(e);
        case 'site': return svc.db.meta.sites.find((s) => s.id === e.siteId)?.name ?? e.siteId;
        case 'department': return e.department || null;
        case 'town': return e.home.town || null;
        case 'quality': return 3 - QUALITY_ORDER[e.home.quality];
        case 'segment': return r?.segment ?? null;
        case 'ptMin': return r?.modes.pt?.minutes ?? null;
        case 'carMin': return r?.modes.car?.minutes ?? null;
        case 'ratio': return rt;
        default: return null;
      }
    },
  );
  const slice = opts.all ? shown : shown.slice((page - 1) * size, page * size);
  // Perf H: the full row (grants held, contact) only for the page asked, not for every person on every page.
  const rows: EmployeeRow[] = slice.map(({ e, r, ratio: rt }) => ({ id: e.id, name: svc.nameOf(e), siteId: e.siteId, department: e.department, town: e.home.town, quality: e.home.quality, segment: r?.segment ?? null, ptMin: r?.modes.pt?.minutes ?? null, carMin: r?.modes.car?.minutes ?? null, ptCarRatio: rt, holds: [...new Set(svc.activeGrants(e.id, today).map((g) => g.kind))], ...(e.employment ? { employment: e.employment } : {}), contact: contactOf(e) }));
  return { total: shown.length, page: opts.all ? 1 : page, pageSize: opts.all ? Math.max(1, shown.length) : size, rows, bySegment, byQuality, byRatio, ...(farFromTown ? { farFromTown } : {}) };
}
