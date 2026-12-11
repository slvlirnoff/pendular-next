/**
 * AG0-AG5 routes: correct the address on record (employee, desk, HR, from an appeal), see what it
 * would change, confirm a home, ask people to confirm theirs.
 */
import type { AddressChangeRequest, LatLon } from '@pareto/parking/types';
import { addressCorrectionsWorkbook } from '@pareto/parking/report';
import { affectedOf, correctionRows, correctionChecks, distanceM, openAsk, textOnlyCorrection, type AddressText } from '@pareto/parking/contract';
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

export const correctionRoutes: Handlers = {
  // --- employee ---------------------------------------------------------------------------------
  'POST /api/me/address/correct': async ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const { text, pin, note } = correctionText(body);
    const ask0 = openAsk(svc.db.all('addressAsks'), e.id);
    if (textOnlyCorrection(e.home, text, pin)) {
      // R1 (E-22): only the spelling changes and the pin stays: taken at once, nothing else changes.
      const same = { ...e.home, address: text.address, postcode: text.postcode || e.home.postcode, town: text.town, confirmed: { by: 'employee' as const, at: svc.now } };
      const f = svc.commuteOf(e);
      const figures = f ? { ptMin: f.modes.pt?.minutes ?? null, carMin: f.modes.car?.minutes ?? null, ptCarRatio: f.ptCarRatio } : null;
      return applyCorrection(svc, e, same, `employee:${e.id}`, { origin: ask0 ? 'ask' : 'employee', ...(ask0 ? { askId: ask0.id } : {}), ...(note ? { note } : {}), preview: { home: same, before: figures, after: figures, movedM: 0, fromRegisterM: null, rules: [], rounds: [], resultsChange: false } });
    }
    const g = await geocode(svc, text);
    const home = correctedHome(text, pin, g, 'employee', svc.now);
    if (!home.location) throw new HttpError(422, 'noPoint', 'The address was not found on the map: pick it in the search or place the pin');
    const { preview } = await previewCorrection(svc, e, home, g);
    const ask = openAsk(svc.db.all('addressAsks'), e.id);
    const registerHouse = g?.quality === 'exact' && !g.doubts?.length;
    const checks = correctionChecks({ resultsChange: preview.resultsChange, registerHouse, pinMovedM: pin && g?.location ? distanceM(pin, g.location) : null });
    if (!checks.length) {
      // Q1: the register finds the house, nothing changes: taken at once and confirmed by the person.
      const confirmed = { ...home, confirmed: { by: 'employee' as const, at: svc.now } };
      return applyCorrection(svc, e, confirmed, `employee:${e.id}`, { origin: ask ? 'ask' : 'employee', ...(ask ? { askId: ask.id } : {}), ...(note ? { note } : {}), preview: { ...preview, home: confirmed } });
    }
    // The mobility desk confirms; until then the pin on record counts. A new one replaces one waiting.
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
      origin: ask ? 'ask' : 'employee',
      needsDesk: checks,
      affects: affectedOf(svc.requestsOf(e.id), svc.grantsOf(e.id).filter((x) => x.employeeId === e.id), svc.today()),
      ...(ask ? { askId: ask.id } : {}),
      ...(note ? { note } : {}),
    };
    svc.db.put('addressChanges', a);
    if (ask) answerAsk(svc, ask, 'corrected', a.id);
    return a;
  },
  'POST /api/me/address/confirm': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    if (!e.home.location || e.home.quality === 'failed') throw new HttpError(409, 'noPoint', 'Your address has no point on the map yet: correct it instead');
    const home = { ...e.home, confirmed: { by: 'employee' as const, at: svc.now } };
    svc.db.put('employees', { ...e, home });
    const ask = openAsk(svc.db.all('addressAsks'), e.id);
    if (ask) answerAsk(svc, ask, 'confirmed');
    return home;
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
    const g = await geocode(svc, text);
    const role = roleOf(who);
    const home = correctedHome(text, pin, g, role, svc.now, by);
    if (!home.location) throw new HttpError(422, 'noPoint', 'The address was not found on the map: pick it in the search or place the pin');
    // Q2: HR corrects at once unless a rule, tier or round result changes; then the mobility manager confirms.
    if (role === 'hr' && !appealOf) {
      const { preview } = await previewCorrection(svc, e, home, g);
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
      return applyCorrection(svc, e, home, by, { origin: 'hr', preview });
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
  'POST /api/desk/address-asks/:id/cancel': ({ svc, who, params }) => {
    svc.deskWrite(who, 'employees');
    const a = svc.db.get('addressAsks', params.id) ?? notFound(`ask ${params.id}`);
    if (a.status !== 'open') throw new HttpError(409, 'decided', `The ask is ${a.status}`);
    return svc.db.put('addressAsks', { ...a, status: 'cancelled' });
  },
};
