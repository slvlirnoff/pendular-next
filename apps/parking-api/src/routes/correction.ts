/**
 * AG0-AG5 routes: correct the address on record (employee, desk, HR, from an appeal), see what it
 * would change, confirm a home, ask people to confirm theirs.
 */
import { addDays } from '../util.js';
import type { AddressAsk, AddressChangeOrigin, AddressChangeRequest, CorrectionCheck, Employee, LatLon } from '@pareto/parking/types';
import { policyIdOf, workCalendar, DESK_REVIEW_WORKING_DAYS } from '@pareto/parking';
import { addressCorrectionsWorkbook } from '@pareto/parking/report';
import { addressChecks, affectedOf, askDueOn, correctionRows, correctionChecks, openAsk, openHrAsk, type AddressText } from '@pareto/parking/contract';
import { type Service, type Who, HttpError, badRequest, notFound } from '../service.js';
import { answerAsk, applyCorrection, askToConfirm, correctedHome, previewCorrection } from '../domain/correction.js';
import type { Handlers } from './router.js';

const inSwitzerland = (l: LatLon | undefined): boolean => !!l && typeof l.lat === 'number' && typeof l.lon === 'number' && l.lat >= 45.7 && l.lat <= 47.9 && l.lon >= 5.9 && l.lon <= 10.6;

/** Street, postcode, town and the optional pin of a correction body; 400 when incomplete. */
function correctionText(body: unknown): { text: AddressText; pin?: LatLon; note?: string } {
  const b = (body ?? {}) as { address?: string; postcode?: string; town?: string; location?: LatLon; note?: string };
  if (!b.address?.trim() || !b.town?.trim()) badRequest('address and town are required');
  const postcode = (b.postcode ?? '').trim();
  if (postcode && !/^\d{4}$/.test(postcode)) badRequest('postcode must be 4 digits');
  if (b.location !== undefined && !inSwitzerland(b.location)) badRequest('location must be a point in Switzerland, { lat, lon }');
  const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 500) : undefined;
  return { text: { address: b.address!.trim(), postcode, town: b.town!.trim() }, ...(b.location ? { pin: { lat: b.location.lat, lon: b.location.lon } } : {}), ...(note ? { note } : {}) };
}

/** The desk role that corrects: HR's corrections say so to the employee. */
const roleOf = (who: Who): 'hr' | 'desk' => (who.kind === 'desk' && who.user.role === 'hr' ? 'hr' : 'desk');

async function geocode(svc: Service, text: AddressText) {
  return svc.opts.geocoder.geocode(text).catch(() => null);
}

/** How long a stated address waits on the geocoder and on the commute from it (ms). */
export const STATED_WAIT_MS = { geocode: 4000, preview: 6000 };

/** The promise's value, or null once `ms` have passed (the promise runs on; its result is dropped). */
function within<T>(ms: number, p: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  p.catch(() => undefined);
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * 11 Dec: an address the employee states (Fix my address, an appeal's address): a correction
 * waiting for the desk. The text is geocoded for the desk to see; nothing changes until it decides.
 */
export async function statedCorrection(svc: Service, e: Employee, text: AddressText, note: string | undefined, origin: AddressChangeOrigin, extra: Partial<AddressChangeRequest> = {}): Promise<AddressChangeRequest> {
  // 11 Dec: the person waits on this answer (an appeal, Fix my address). A slow or starting live
  // geocoder or Paths must not hold it: past a few seconds the statement is saved as stated, and
  // the desk sees the map and the before/after when it opens the correction.
  const g = await within(STATED_WAIT_MS.geocode, geocode(svc, text));
  const home = correctedHome(text, undefined, g, 'employee', svc.now);
  let checks: CorrectionCheck[] = ['employeeStated'];
  if (home.location) {
    const { preview } = (await within(STATED_WAIT_MS.preview, previewCorrection(svc, e, home, g).catch(() => ({ preview: null })))) ?? { preview: null };
    checks = [...correctionChecks({ resultsChange: !!preview?.resultsChange, registerHouse: g?.quality === 'exact' && !g.doubts?.length, pinMovedM: null }), 'employeeStated'];
  }
  // A new statement replaces one still waiting.
  for (const x of svc.db.all('addressChanges').filter((y) => y.employeeId === e.id && y.status === 'pending' && y.kind === 'correction')) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
  const a: AddressChangeRequest = {
    id: svc.db.nextId('AC'),
    employeeId: e.id,
    createdAt: svc.now,
    current: e.home,
    requested: home,
    effectiveOn: svc.today(),
    status: 'pending',
    kind: 'correction',
    origin,
    needsDesk: checks,
    affects: affectedOf(svc.requestsOf(e.id), svc.grantsOf(e.id).filter((x) => x.employeeId === e.id), svc.today()),
    ...(note ? { note } : {}),
    ...extra,
  };
  return svc.db.put('addressChanges', a);
}

export const correctionRoutes: Handlers = {
  // --- employee ---------------------------------------------------------------------------------
  'POST /api/me/address/correct': async ({ svc, who, body }) => {
    // 11 Dec (Cyprien): an address the employee states is checked by the desk before it counts.
    // Never taken at once, no pin from the employee: the desk geocodes, compares and sets it.
    const e = svc.employeeOf(who);
    const { text, note } = correctionText({ ...(body as object), location: undefined });
    const ask = openAsk(svc.db.all('addressAsks'), e.id);
    const a = await statedCorrection(svc, e, text, note, ask ? 'ask' : 'employee', ask ? { askId: ask.id } : {});
    if (ask) answerAsk(svc, ask, 'corrected', a.id);
    return a;
  },
  'POST /api/me/address/confirm': ({ svc, who }) => {
    // An answer to the desk's ask, not a check: the home is not marked confirmed (11 Dec).
    const e = svc.employeeOf(who);
    const ask = openAsk(svc.db.all('addressAsks'), e.id);
    if (ask) answerAsk(svc, ask, 'confirmed');
    return e.home;
  },
  'GET /api/me/address/ask': ({ svc, who }) => openAsk(svc.db.all('addressAsks'), svc.employeeOf(who).id) ?? null,

  // --- desk and HR --------------------------------------------------------------------------------
  'POST /api/desk/people/:id/address/preview': async ({ svc, who, params, body }) => {
    svc.deskRead(who);
    const e = svc.employee(params.id);
    const { text, pin } = correctionText(body);
    const g = await geocode(svc, text);
    const home = correctedHome(text, pin, g, roleOf(who), svc.now);
    if (!home.location) throw new HttpError(422, 'noPoint', 'The address was not found on the map: pick it in the search or place the pin');
    return (await previewCorrection(svc, e, home, g)).preview;
  },
  'POST /api/desk/people/:id/address/correct': async ({ svc, who, params, body }) => {
    // Q2: the mobility manager and HR (staff records) correct; others read.
    const by = svc.deskWrite(who, 'employees');
    const e = svc.employee(params.id);
    const { text, pin } = correctionText(body);
    const appealOf = typeof (body as { appealOf?: unknown })?.appealOf === 'string' ? (body as { appealOf: string }).appealOf : undefined;
    if (appealOf) {
      const r = svc.db.get('requests', appealOf) ?? notFound(`request ${appealOf}`);
      if (r.employeeId !== e.id) badRequest('appealOf must be a request of this person');
    }
    // Sim run 3 (Claire, "the save button greys out"): with a pin picked in the register or placed by
    // hand, the geocoder only adds its quality words; a slow live geocoder must not hold the save.
    const g = pin ? await within(STATED_WAIT_MS.geocode, geocode(svc, text)) : await geocode(svc, text);
    const role = roleOf(who);
    const home = correctedHome(text, pin, g, role, svc.now, by);
    if (!home.location) throw new HttpError(422, 'noPoint', 'The address was not found on the map: pick it in the search or place the pin');
    // Q2: HR corrects at once unless a rule, tier or round result changes; then the mobility manager confirms.
    if (role === 'hr' && !appealOf) {
      const { preview, commute } = await previewCorrection(svc, e, home, g);
      if (preview.resultsChange) {
        for (const x of svc.db.all('addressChanges').filter((y) => y.employeeId === e.id && y.status === 'pending' && y.kind === 'correction')) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
        const a: AddressChangeRequest = {
          id: svc.db.nextId('AC'),
          employeeId: e.id,
          createdAt: svc.now,
          current: e.home,
          requested: home,
          effectiveOn: svc.today(),
          status: 'pending',
          kind: 'correction',
          origin: 'hr',
          needsDesk: ['resultsChange'],
          affects: affectedOf(svc.requestsOf(e.id), svc.grantsOf(e.id).filter((x) => x.employeeId === e.id), svc.today()),
        };
        return svc.db.put('addressChanges', a);
      }
      return applyCorrection(svc, e, home, by, { origin: 'hr', preview, commute });
    }
    return applyCorrection(svc, e, home, by, { origin: appealOf ? 'appeal' : role === 'hr' ? 'hr' : 'desk', ...(appealOf ? { appealOf } : {}) });
  },

  'GET /api/desk/address-asks': ({ svc, who, query }) => {
    svc.deskRead(who);
    const status = query.get('status');
    return svc.db
      .all('addressAsks')
      .filter((a) => !status || a.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  'POST /api/desk/address-asks': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'employees');
    const ids = (body as { employeeIds?: unknown })?.employeeIds;
    if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) badRequest('employeeIds: one or more employee ids');
    if ((ids as string[]).length > 500) badRequest('At most 500 people at once');
    const text = typeof (body as { text?: unknown }).text === 'string' ? (body as { text: string }).text.slice(0, 500) : undefined;
    const people = (ids as string[]).map((id) => svc.employee(id));
    return people.map((e) => askToConfirm(svc, e, by, text));
  },
  'GET /api/exports/address-corrections.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const since = query.get('since') ?? `${svc.today().slice(0, 4)}-01-01`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) badRequest('since is YYYY-MM-DD');
    const rows = correctionRows(svc.db.all('addressChanges'), (id) => { const e = svc.db.get('employees', id); return e ? svc.nameOf(e) : id; }, since, (id) => svc.db.meta.deskUsers.find((u) => u.id === id)?.name);
    return addressCorrectionsWorkbook(rows, { since, generatedAt: svc.now, company: svc.db.meta.company.name });
  },
  'GET /api/desk/address-checks': ({ svc, who }) => {
    svc.deskRead(who);
    const today = svc.today();
    // ST10b: the open requests only (the list reads no other), and their rounds in one load.
    // ST10c: a waiting list closes before its day starts (Cyprien 15 Dec): a request waitlisted only for
    // past days waits on nothing, so only those with a day from today on are read (not years of old ones).
    const requests = [...svc.db.sliceMany('requests', 'status', (r) => r.status, ['submitted', 'needsCheck']), ...svc.db.range('requests', today, addDays(today, 3660)).filter((r) => r.status === 'waitlisted')];
    const rounds = svc.db.getMany('rounds', [...new Set(requests.flatMap((r) => (r.roundId ? [r.roundId] : [])))]);
    return addressChecks({
      employees: svc.db.all('employees').filter((e) => !e.employment?.to || e.employment.to >= today),
      requests,
      offerOf: (r) => (svc.db.get('offers', r.offerId) ? svc.offerOf(r) : undefined),
      rounds,
      policyOf: (o, siteId) => {
        const id = policyIdOf(o, siteId);
        return id ? svc.db.get('roundPolicies', id) : undefined;
      },
      changes: svc.db.all('addressChanges'),
      asks: svc.db.all('addressAsks'),
      nameOf: (e) => svc.nameOf(e),
      deskDue: (at, e) => workCalendar(svc.config, e.siteId).add(at.slice(0, 10), svc.config.deskReviewWorkingDays ?? DESK_REVIEW_WORKING_DAYS),
    });
  },
  'POST /api/desk/people/:id/address/ask-hr': ({ svc, who, params, body }) => {
    // 11 Dec: the mobility desk asks HR which address they hold; the employee never sees it.
    const by = svc.deskWrite(who, 'employees');
    const e = svc.employee(params.id);
    const open = openHrAsk(svc.db.all('addressAsks'), e.id);
    if (open) return open;
    const text = typeof (body as { text?: unknown })?.text === 'string' && (body as { text: string }).text.trim() ? (body as { text: string }).text.trim().slice(0, 500) : undefined;
    const ask: AddressAsk = { id: svc.db.nextId('AA'), employeeId: e.id, createdAt: svc.now, by, to: 'hr', dueOn: askDueOn(workCalendar(svc.config, e.siteId).add(svc.today(), svc.config.deskReviewWorkingDays ?? DESK_REVIEW_WORKING_DAYS), svc.today(), svc.requestsOf(e.id), svc.db.all('rounds'), e), status: 'open', ...(text ? { text } : {}) };
    return svc.db.put('addressAsks', ask);
  },
  'POST /api/desk/address-asks/:id/answer': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'employees');
    const a = svc.db.get('addressAsks', params.id) ?? notFound(`ask ${params.id}`);
    if (a.to !== 'hr') throw new HttpError(409, 'notForHr', 'Only a question to HR is answered here');
    if (a.status !== 'open') throw new HttpError(409, 'decided', `The ask is ${a.status}`);
    const text = typeof (body as { text?: unknown })?.text === 'string' ? (body as { text: string }).text.trim() : '';
    if (!text) badRequest('text: what HR holds');
    return svc.db.put('addressAsks', { ...a, status: 'answered', answerText: text.slice(0, 1000), answeredAt: svc.now, answeredBy: by });
  },
  'POST /api/desk/address-asks/:id/cancel': ({ svc, who, params }) => {
    svc.deskWrite(who, 'employees');
    const a = svc.db.get('addressAsks', params.id) ?? notFound(`ask ${params.id}`);
    if (a.status !== 'open') throw new HttpError(409, 'decided', `The ask is ${a.status}`);
    return svc.db.put('addressAsks', { ...a, status: 'cancelled' });
  },
};
