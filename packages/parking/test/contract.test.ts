import { describe, expect, it } from 'vitest';
import { createClient, matchRoute, PENDING_ROUTES, ROUTES, type RouteKey } from '../src/contract/index.js';
import { appealOf, companyConfigOf, poolPurposeOf, proofTimingOf, quotaRuleOf, TRAVEL_DEFAULTS } from '../src/config.js';
import { DEMO_DATES, PERSONAS } from '../src/fixtures.js';
import { loadFixtures } from '../src/node/loadFixtures.js';
import { apiFetch, apiHandler, type ApiHandler } from '../../../apps/parking-api/test/support/handler.js';

const fx = loadFixtures();
const carpoolSeed = fx.seed.requests.find((r) => r.offerId === 'carpool')!;
// Q11: settings, roles and overrides say why; every desk call here gives a reason.
const desk = { 'X-Demo-User': 'desk-mobility', 'X-Audit-Reason': 'contract check' };
const persona = (p: keyof typeof fx.employees.personas) => ({ 'X-Demo-User': fx.employees.personas[p] });

/** Concrete paths and bodies for every route, from the seeded data. */
function sample(key: RouteKey): { url: string; body?: unknown; headers: Record<string, string> } {
  const req = fx.seed.requests.find((r) => r.inbox.includes('appeal'))!;
  const round = fx.seed.rounds[0]!;
  const offer = fx.company.offers[0]!;
  const cp = fx.company.carParks[0]!;
  const ines = fx.employees.personas.badPt;
  const [, path] = key.split(' ') as [string, string];
  const { id: _fid, odometerKm: _o, energyPct: _e, ...fleetVehicle } = fx.fleet!.vehicles.find((v) => v.id === 'FV-02')!;
  const zoe = fx.fleet!.blocks.find((b) => b.id === 'VB-0002')!;
  const zoeService = { vehicleId: zoe.vehicleId, from: zoe.from, to: zoe.to, reason: zoe.reason };
  const fill = path
    .replace(':id', key.includes('/travel/claims/') ? 'EC-00439' : key.includes('/me/claims/') ? 'EC-00507' : key.includes('/travel/trips/') ? 'BT-01058' : key.includes('/fleet/vehicles/') ? 'FV-02' : key.includes('/fleet/blocks/') ? 'VB-0002' : key.includes('/fleet/bookings/') || key.includes('fleet-bookings/') ? 'FB-00442' : key.includes('/me/trips/') ? 'BT-00442' : key.includes('/fleet/damage/') ? 'DR-0002' : key.includes('/sites/') ? 'lausanne-hq' : key.includes('/round-policies/') ? fx.company.roundPolicies[0]!.id : key.includes('/rounds/') ? round.id : key.includes('/offers/') ? offer.id : key.includes('/carparks/') ? cp.id : key.includes('/employees/') || key.includes('/people/') ? ines : key.includes('/grants/') ? fx.seed.grants.find((g) => g.employeeId === ines)!.id : key.includes('/contacts/') ? 'C-0001' : key.includes('/finders/') ? 'badPt' : key.includes('/bookings/') ? 'B-00001' : key.includes('/releases/') ? 'L-00001' : key.includes('/closures/') ? 'CL-0001' : req.id)
    .replace(':kind', 'request')
    .replace(':employeeId', key.includes('/fleet/licences/') ? 'E-0010' : ines)
    .replace(':proofId', req.appeal?.proofs[0]?.id ?? 'P-1')
    .replace(':siteId', 'lausanne-hq')
    .replace(':month', '2026-12')
    // SV0: the 2026 survey is open in the seed (closed, then drawn); 2027 is made and launched.
    .replace(':year', /PUT \/api\/surveys\/:year$|\/launch$/.test(key) ? '2027' : '2026');
  const q: Partial<Record<RouteKey, string>> = {
    'GET /api/employees/:id/trips': '?date=2026-12-09',
    'GET /api/occupancy': '?carParkId=lhq-garage&from=2026-12-08&to=2026-12-12',
    'GET /api/occupancy/gate': '?carParkId=lhq-garage&date=2026-12-09',
    'GET /api/me/calendar': '?month=2026-12',
    'GET /api/exports/payroll.csv': '?month=2026-12',
    'POST /api/insights/finders/:id/save': '?siteId=lausanne-hq',
    'GET /api/desk/people/:id/check': '?offerId=temporary-medical&from=2026-12-14&to=2027-01-22&feature=accessible',
  };
  const closure = { carParkId: 'renens-lot', spaces: 12, from: '2026-12-14', to: '2026-12-18', reason: { fr: 'Réfection', en: 'Resurfacing' } };
  const bodies: Partial<Record<RouteKey, unknown>> = {
    'POST /api/demo/sign-in': { email: 'claire.dubois@demo-sa.ch' },
    'POST /api/auth/login': { email: 'claire.dubois@demo-sa.ch', password: 'any password at all' },
    'POST /api/auth/set-password': { token: 'mock', password: 'any password at all' },
    'POST /api/demo/clock': { now: '2026-12-09T15:00:00+01:00' },
    // Ines answers the desk's question about her Morges ticket (demo claim EC-00507).
    'POST /api/me/claims/:id/answer': { text: 'A day pass: two meetings in Morges.' },
    'POST /api/carparks': { ...cp, id: undefined, pools: [] },
    // T16
    'PUT /api/company': { name: 'Demo SA', legalEntities: ['Demo SA'], fiscalYearStartMonth: 1, languages: ['fr', 'en'] },
    'PUT /api/company/config': { dailyRoundAt: '15:00' },
    'POST /api/sites': { ...fx.company.sites[0]!, id: 'morges', name: 'Morges' },
    'PUT /api/sites/:id': { ...fx.company.sites[0]!, id: undefined },
    // Pools of the policy that the PUT /api/carparks sample above leaves (it keeps only a yearly pool).
    'PUT /api/round-policies/:id': { ...fx.company.roundPolicies[0]!, tiers: fx.company.roundPolicies[0]!.tiers.map((t) => ({ ...t, poolIds: ['lhq-garage-yearly'] })) },
    'PUT /api/exclusivity-groups': fx.company.exclusivityGroups,
    'POST /api/rounds': { kind: 'yearly', siteId: 'renens', policyId: fx.company.roundPolicies[0]!.id, covers: { from: '2028-01-01', to: '2028-12-31' }, opensAt: '2027-10-01T00:00:00+01:00', closesAt: '2027-10-31T23:59:00+01:00', runsAt: '2027-11-15T06:00:00+01:00' },
    'PUT /api/carparks/:id': { ...cp, pools: [{ category: 'yearly', spaces: 10 }] },
    'POST /api/desk/decide': { requestIds: [req.id], decision: 'upholdAppeal', reason: 'ok' },
    'PUT /api/rounds/:id/policy': round.policy,
    'POST /api/rounds/:id/simulate': { capacity: 192 },
    'POST /api/grants/:id/actions': { action: 'review', reviewOn: '2026-12-20', dryRun: true },
    'POST /api/rounds/:id/publish': { confirmOpenItems: true },
    'POST /api/rounds/:id/overrides': { employeeId: ines, action: 'pinIn', reason: 'test' },
    'POST /api/offers': { ...offer, id: undefined },
    'PUT /api/offers/:id': offer,
    'POST /api/eligibility/count': { condition: offer.eligibility },
    'POST /api/employees/upload': { csv: 'id;name\nE-9;X', dryRun: true },
    'PUT /api/employees/:id/location': { location: { lat: 46.6, lon: 6.6 } },
    'POST /api/employees/:id/leave': { lastDay: '2027-02-26', dryRun: true },
    'POST /api/finance/whatif': { spacesPct: -20 },
    'POST /api/insights/finders/:id/save': { as: 'tierRule' },
    'POST /api/me/requests': { offerId: 'pt-subsidy', proofs: [{ kind: 'ptReceipt', fileName: 'a.pdf' }] },
    'POST /api/me/bookings': { carParkId: 'lhq-garage', dates: ['2026-12-15'], part: 'full' },
    'POST /api/me/releases': { dates: ['2026-12-18'], part: 'full' },
    'POST /api/me/quota-increase': { offerId: 'occasional', askedPerMonth: 20, period: { from: '2026-12-10', to: '2027-01-31' }, reason: 'Physiotherapy' },
    'POST /api/desk/remind': { requestIds: [req.id] },
    'POST /api/me/requests/:id/appeal': { text: 'please' },
    'PUT /api/me/survey': { week: {}, satisfaction: 3, willingness: [] },
    'PUT /api/me/week-check': { week: { mon: { main: 'pt' }, tue: { main: 'carAlone' } }, car: { fuel: 'petrol', occupants: 1 } },
    'PUT /api/surveys/required': { offerIds: ['pt-subsidy'] },
    'PUT /api/surveys/:year': { targetPct: 55 },
    'PUT /api/me/settings': { email: 'digest' },
    'PUT /api/me/vehicles': { vehicles: [{ plate: 'VD 482 117', kind: 'car' }] },
    'POST /api/desk/address-changes/:id/decide': { approve: true, location: { lat: 46.6, lon: 6.6 } },
    'POST /api/offers/:id/versions': { ...offer, id: undefined, description: { ...offer.description, en: 'Version 2' }, validFrom: '2027-01-01' },
    'POST /api/employees/refresh': { employeeIds: [ines] },
    'POST /api/files': { fileName: 'card.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQK' },
    'PUT /api/requests/:id/proofs/:proofId': { amountChf: 120, documentDate: '2026-12-01' },
    'PUT /api/requests/:id/decision/reason': { reason: 'Client visits on 11 and 14 Dec.' },
    'POST /api/requests/:id/messages': { kind: 'clarify', body: 'Is your shift still 06:00?' },
    'POST /api/requests/:id/messages/:mid/answer': { answer: 'declined' },
    'POST /api/me/address': { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', effectiveOn: '2027-01-01' },
    'PUT /api/me/carpool/profile': { optedIn: false },
    'POST /api/me/carpool/crew/invite': { email: 'nina.graf@demo-sa.ch' },
    'POST /api/me/carpool/crew/leave': { passengerDisplayName: 'Maxime B.' },
    'PUT /api/desk-users': fx.company.deskUsers,
    'POST /api/reception/incidents': { carParkId: 'lhq-garage', plate: 'VD 482 117', kind: 'blocking', text: 'Blocks the exit ramp' },
    'POST /api/desk/incidents/:id/close': { reason: 'Owner moved the car' },
    'PUT /api/me/bookings/:id/visitor': { plate: 'VD 943 937' },
    // B4: reception lets a courier's car in for today (removed again below).
    'POST /api/reception/access': { carParkId: 'lhq-garage', plate: 'GE 777 111', name: 'Courier Swiss Post' },
    // B5: Ines released today and her space was rebooked (seed L-00145).
    'POST /api/reception/let-in': { carParkId: 'lhq-garage', releaseId: 'L-00145' },
    'POST /api/reception/taxis/:id': { action: 'taxiBooked', taxi: { company: 'Taxi Lausanne' } },
    'POST /api/me/incidents': { kind: 'full', carParkId: 'lhq-garage' },
    'PUT /api/employees/:id/record': { contractPct: 90 },
    // P2: the desk logs a call and acts for Ines.
    'POST /api/desk/contacts': { employeeId: ines, channel: 'phone', summary: 'Asked about her plate change.' },
    'PUT /api/desk/contacts/:id': { followUpOn: '2026-12-11' },
    'POST /api/desk/people/:id/requests': { offerId: 'temporary-medical', period: { from: '2026-12-14', to: '2027-01-22' } },
    'POST /api/desk/people/:id/bookings': { carParkId: 'lhq-garage', dates: ['2026-12-16'], visitor: 'Dr Weber' },
    'POST /api/desk/people/:id/releases': { dates: ['2026-12-21'] },
    // P6: the seeded draft closure (Renens lot, 14 to 18 Dec), applied on PUT.
    'POST /api/closures/impact': closure,
    'POST /api/travel/policy/preview': { policy: TRAVEL_DEFAULTS },
    // F6: Ines plans a trip to Yverdon (her seeded pool car trip BT-00442, booking FB-00442).
    'POST /api/places': { name: 'Bâloise Arena', kind: 'event', address: 'Route de la Gare 1', town: 'Lausanne', location: { lat: 46.52, lon: 6.62 } },
    'POST /api/me/places': { name: 'Fiduciaire Rochat', kind: 'customer', address: 'Rue du Midi 4', town: 'Moudon', location: { lat: 46.668, lon: 6.797 } },
    'POST /api/me/trips/search': { to: { placeId: 'PL-yverdon-atelier-nord' }, date: '2026-12-17', arriveBy: '10:00', returnAt: '15:30' },
    'POST /api/me/trips/:id/choose': { optionId: 'fleetCar:small-ev', reason: { kind: 'equipment' } },
    'POST /api/me/fleet-bookings/:id/checkout': { odometerKm: 30000, energyPct: 90 },
    'POST /api/me/fleet-bookings/:id/return': { odometerKm: 30084, energyPct: 60, keyReturned: true },
    'POST /api/me/fleet-bookings/:id/damage': { description: 'Scratch on the left mirror', severity: 'minor' },
    'PUT /api/me/fleet-bookings/:id': { to: '2026-12-17T17:00:00+01:00' },
    // F7: Ines claims her train to Fribourg (8 Dec); the desk refunds Léa's stopped claim at the reference; a trip asking the desk is approved.
    'POST /api/me/claims': { tripId: 'BT-01059', kind: 'ptTicket', claimedChf: 30, receipt: 'F-x' },
    'PUT /api/me/pt-pass': { kind: 'none', halfFare: true },
    'POST /api/travel/claims/:id/decide': { action: 'refundReference' },
    'POST /api/travel/trips/:id/decide': { action: 'approve' },
    // F5: the fleet desk on the demo fleet (Zoe FV-02, its service block VB-0002, Ines's booking FB-00442).
    'POST /api/fleet/vehicles': { ...fleetVehicle, name: 'Second Zoe', plate: 'VD 999 001', space: 'F9' },
    'PUT /api/fleet/licences/:employeeId': { categories: ['B'], expiresOn: '2031-05-31' },
    'PUT /api/fleet/vehicles/:id': { ...fleetVehicle, note: 'Charging cable in the boot' },
    'POST /api/fleet/vehicles/:id/damage': { description: 'Mirror cracked', severity: 'minor' },
    'POST /api/fleet/blocks/impact': zoeService,
    'POST /api/fleet/blocks': { ...zoeService, from: '2027-01-11T07:00:00+01:00', to: '2027-01-11T18:00:00+01:00' },
    'PUT /api/fleet/blocks/:id': { ...zoeService, note: 'Garage Mettraux' },
    'POST /api/fleet/bookings': { employeeId: ines, categoryId: 'large-ev', from: '2026-12-15T09:00:00+01:00', to: '2026-12-15T12:00:00+01:00', channel: 'phone' },
    'PUT /api/fleet/bookings/:id': { to: '2026-12-17T17:00:00+01:00' },
    'PUT /api/fleet/damage/:id': { description: 'Small scratch on the front left wing' },
    'POST /api/fleet/damage/:id/decide': { action: 'noted' },
    'POST /api/fleet/bookings/:id/check': { carThere: true, keyInBox: true, odometerKm: 99999, condition: 'ok' },
    'POST /api/closures': { ...closure, from: '2027-01-11', to: '2027-01-15' },
    'PUT /api/closures/:id': { ...closure, apply: true },
    // P9: Ines asks to suspend her permit for a leave, writes to the desk; the desk answers and moves her home.
    'POST /api/me/suspensions': { grantId: 'G-00001', from: '2026-12-14', to: '2026-12-23', reason: 'Parental leave' },
    'POST /api/me/desk-thread': { body: 'Can I pay my space in two parts?', topic: 'payment' },
    'POST /api/desk/people/:id/thread': { body: 'Yes, from January.' },
    // Desk note (Cyprien 10 Dec): an internal note on Ines's request.
    'PUT /api/desk/notes/:kind/:id': { text: 'Manager confirmed the early shift by phone.' },
    // Q11: opening the settings says why.
    'POST /api/settings/open': { reason: 'Yearly review' },
    // A4: the auditor exports December with a reason.
    'POST /api/audit/export': { from: '2026-12-01', to: '2026-12-09', reason: 'ISO audit sample' },
    // A5: the auditor erases a person in the log.
    'POST /api/audit/people/:id/erase': { reason: 'nFADP erasure request' },
    // A5: an alert of the demo history, closed with a note.
    'POST /api/audit/alerts/:id/close': { note: 'Checked with HR' },
    'POST /api/desk/people/:id/address': { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', effectiveOn: '2027-01-01', location: { lat: 46.51, lon: 6.5 } },
    // AG0-AG5: corrections of the address on record and asks to confirm it.
    'POST /api/me/address/correct': { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', location: { lat: 46.51, lon: 6.5 } },
    'POST /api/desk/people/:id/address/preview': { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', location: { lat: 46.51, lon: 6.5 } },
    'POST /api/desk/people/:id/address/correct': { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', location: { lat: 46.51, lon: 6.5 } },
    'POST /api/desk/address-asks': { employeeIds: ['E-0002'] },
  };
  const meRoute = path.startsWith('/api/me/') || key === 'POST /api/files';
  const carpoolReq = fx.seed.requests.find((r) => r.offerId === 'carpool' && r.crewId === 'CREW-0001')!;
  const partnerRoutes: RouteKey[] = ['POST /api/me/requests/:id/confirm-carpool', 'POST /api/me/requests/:id/decline-carpool', 'GET /api/me/carpool-invitations'];
  const carpoolRoutes: RouteKey[] = [...partnerRoutes, 'POST /api/me/requests/:id/remind-carpool'];
  const driverRoutes: RouteKey[] = ['POST /api/me/carpool/crew/invite', 'POST /api/me/carpool/crew/leave', 'GET /api/me/carpool/crew'];
  const who = driverRoutes.includes(key) ? { 'X-Demo-User': carpoolReq.employeeId } : partnerRoutes.includes(key) ? { 'X-Demo-User': 'E-0006' } : key === 'POST /api/me/requests/:id/remind-carpool' ? { 'X-Demo-User': carpoolReq.employeeId } : key.includes('/appeal') || key.includes('/cancel') ? persona('earlyShift') : meRoute ? persona('badPt') : path.startsWith('/api/audit') ? { 'X-Demo-User': 'desk-audit' } : desk;
  const url = carpoolRoutes.includes(key) ? path.replace(':id', carpoolReq.id) : fill;
  return { url: url + (q[key] ?? ''), body: bodies[key], headers: who };
}

describe('fixtures', () => {
  it('has the company, 1,200 employees and their commutes', () => {
    expect(fx.company.company.name).toBe('Demo SA');
    expect(fx.company.sites.map((s) => s.id)).toEqual(['lausanne-hq', 'renens']);
    expect(fx.employees.employees).toHaveLength(1200);
    const located = fx.employees.employees.filter((e) => e.home.location);
    const withCommute = new Set(fx.commutes.records.map((r) => r.employeeId));
    for (const e of located) expect(withCommute.has(e.id)).toBe(true);
    for (const f of [fx.company, fx.employees, fx.commutes, fx.seed]) expect(['synthetic', 'recorded']).toContain(f.source);
  });

  it('pools add up to the car parks', () => {
    for (const cp of fx.company.carParks) {
      const sum = fx.company.pools.filter((p) => p.carParkId === cp.id).reduce((a, p) => a + p.spaces, 0);
      expect(sum).toBe(cp.totalSpaces);
    }
  });

  it('has trips and a comparison for every persona', async () => {
    for (const p of PERSONAS) {
      expect(fx.employees.personas[p]).toBeTruthy();
      expect((await fx.pareto(p))?.result.options.length).toBeGreaterThan(1);
      for (const d of DEMO_DATES) expect((await fx.trip(p, d))?.answer.trips.length).toBeGreaterThan(0);
    }
    expect(await fx.hectares('lausanne-hq')).not.toBeNull();
  });

  it('the 2027 round has a cut-off inside a tier', () => {
    const r = fx.seed.rounds.find((x) => x.kind === 'yearly')!.result!;
    expect(r.tiers.some((t) => t.cutOffRank !== null)).toBe(true);
  });
});

describe('contract', () => {
  it('matches paths to routes', () => {
    expect(matchRoute('GET', '/api/rounds/abc')?.route.key).toBe('GET /api/rounds/:id');
    expect(matchRoute('GET', '/api/insights/renens/hectares')?.params).toEqual({ siteId: 'renens' });
    expect(matchRoute('GET', '/api/exports/payroll.csv')?.route.key).toBe('GET /api/exports/payroll.csv');
    expect(matchRoute('GET', '/api/nope')).toBeNull();
  });

  it('the parking API answers every route of the contract', async () => {
    // K2: Sofia's carpool request waits for Léo in CREW-0001 (K5 seed).
    expect(fx.seed.crews?.some((c) => c.permitRequestId === carpoolSeed.id)).toBe(true);
    const api = apiHandler(fx);
    const made: Record<string, string> = {};
    const failed: string[] = [];

    for (const r of ROUTES) {
      const s = sample(r.key);
      if (r.key === 'DELETE /api/me/bookings/:id') s.url = `/api/me/bookings/${made.booking}`;
      if (r.key === 'PUT /api/me/bookings/:id/visitor') {
        // sim-world-1: a visitor day booked just before, its plate given later.
        const v = await api.handle({ method: 'POST', url: '/api/me/bookings', headers: s.headers, body: { carParkId: 'lhq-garage', dates: ['2026-12-16'], part: 'full', visitor: 'Net Plus Nettoyage' } });
        s.url = `/api/me/bookings/${(v.body as { id: string }[])[0]!.id}/visitor`;
      }
      if (r.key === 'POST /api/reception/visitors/:id/arrived') {
        // Cyprien 14 Dec: a visitor booked for today, ticked in from today's list.
        const made = await api.handle({ method: 'POST', url: '/api/me/bookings', headers: { 'X-Demo-User': 'E-0001' }, body: { carParkId: 'lhq-garage', dates: ['2026-12-09'], part: 'full', visitor: 'Net Plus Nettoyage', arrival: '09:30' } });
        expect(made.status, JSON.stringify(made.body)).toBe(200);
        const list = await api.handle({ method: 'GET', url: '/api/reception/today?carParkId=lhq-garage', headers: s.headers });
        const row = (list.body as { rows: { bookingId?: string; name: string }[] }).rows.find((x) => x.name === 'Net Plus Nettoyage' && x.bookingId);
        expect(row).toBeTruthy();
        s.url = `/api/reception/visitors/${row!.bookingId}/arrived`;
      }
      if (r.key === 'POST /api/reception/taxis/:id') {
        // JM task 2: a taxi asked for a visitor, booked from reception's list.
        const t = await api.handle({ method: 'POST', url: '/api/me/requests', headers: { 'X-Demo-User': 'E-0001' }, body: { offerId: 'taxi', taxi: { guest: 'Mr Guest', pickUp: { label: 'Lausanne station' }, at: '2026-12-10T09:00:00+01:00', dropOff: { label: 'Lausanne HQ' }, costCentre: 'CC-410' } } });
        expect(t.status, JSON.stringify(t.body)).toBe(200);
        s.url = `/api/reception/taxis/${(t.body as { id: string }).id}`;
      }
      if (r.key === 'POST /api/fleet/bookings/:id/check') {
        // Cyprien 14 Dec: a return past its time, from the Needs you list.
        const ov = await api.handle({ method: 'GET', url: '/api/fleet/overview', headers: s.headers });
        const n = (ov.body as { needsYou: { kind: string; bookingId?: string }[] }).needsYou.find((x) => x.kind === 'returnCheck' || x.kind === 'late');
        expect(n).toBeTruthy();
        s.url = `/api/fleet/bookings/${n!.bookingId}/check`;
      }
      if (r.key === 'DELETE /api/me/releases/:id') {
        if (!made.release) continue;
        s.url = `/api/me/releases/${made.release}`;
      }
      if (r.key === 'DELETE /api/reception/access/:id') s.url = `/api/reception/access/${made.access}`;
      if (r.key === 'POST /api/audit/alerts/:id/close') {
        // A5: an open alert of the demo history.
        const open = await api.handle({ method: 'GET', url: '/api/audit/alerts?state=open', headers: s.headers });
        s.url = `/api/audit/alerts/${(open.body as { id: string }[])[0]!.id}/close`;
      }
      if (r.key === 'POST /api/me/incidents/:id/take') s.url = `/api/me/incidents/${made.incident}/take`;
      if (r.key === 'POST /api/desk/incidents/:id/close') s.url = `/api/desk/incidents/${made.incident}/close`;
      if (r.key === 'POST /api/desk/address-changes/:id/decide') {
        // An address change for the desk to decide, made just before.
        const ac = await api.handle({ method: 'POST', url: '/api/me/address', headers: persona('couldSwitch'), body: { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', effectiveOn: '2027-01-01' } });
        s.url = `/api/desk/address-changes/${(ac.body as { id: string }).id}/decide`;
      }
      if (r.key === 'POST /api/desk/address-asks/:id/cancel') {
        // AG3: an ask made just before, withdrawn by the desk.
        const made = await api.handle({ method: 'POST', url: '/api/desk/address-asks', headers: { 'X-Demo-User': 'desk-mobility' }, body: { employeeIds: ['E-0003'] } });
        s.url = `/api/desk/address-asks/${(made.body as { id: string }[])[0]!.id}/cancel`;
        s.headers = { 'X-Demo-User': 'desk-mobility' };
      }
      if (r.key === 'POST /api/desk/address-asks/:id/answer') {
        // 11 Dec: a question to HR made just before, answered by HR.
        const made = await api.handle({ method: 'POST', url: '/api/desk/people/E-0004/address/ask-hr', headers: { 'X-Demo-User': 'desk-mobility' }, body: { text: 'Which number?' } });
        s.url = `/api/desk/address-asks/${(made.body as { id: string }).id}/answer`;
        s.headers = { 'X-Demo-User': 'desk-hr' };
        s.body = { text: 'Grand-Rue 51' };
      }
      if (r.key === 'POST /api/me/carpool/crew/invite') {
        // Only an opted-in colleague of the site can be invited: Nina Graf opts in as a passenger first.
        await api.handle({ method: 'PUT', url: '/api/me/carpool/profile', headers: { 'X-Demo-User': 'E-0031' }, body: { optedIn: true, role: 'passenger', days: ['mon'], arrive: { from: '08:00', to: '08:30' }, depart: { from: '17:00', to: '17:30' }, pickUp: { kind: 'home' } } });
      }
      if (r.key === 'POST /api/me/carpool/ask' || r.key === 'POST /api/me/carpool/ask/withdraw' || r.key === 'POST /api/me/carpool/crew/answer') {
        // 10 Dec "Ask to ride": a passenger on Sofia's way (opted in, not invited) asks her; Sofia declines.
        const sofia = carpoolSeed.employeeId;
        const matches = (await api.handle({ method: 'GET', url: '/api/me/carpool/matches', headers: { 'X-Demo-User': sofia }, body: undefined })).body as { displayName: string; role: string; state?: string }[];
        const crewed = new Set((fx.seed.crews ?? []).flatMap((c) => [c.driverId, ...c.passengers.map((p) => p.employeeId)]));
        const riderOf = (name: string) => fx.employees.employees.find((e) => `${e.firstName} ${e.lastName.slice(0, 1)}.` === name && e.carpool?.optedIn && !crewed.has(e.id));
        const free = matches.find((m) => m.role === 'passenger' && (!m.state || m.state === 'asksYou') && riderOf(m.displayName))!;
        const rider = riderOf(free.displayName)!;
        const theirs = (await api.handle({ method: 'GET', url: '/api/me/carpool/matches', headers: { 'X-Demo-User': rider.id }, body: undefined })).body as { matchId: string; role: string; displayName: string }[];
        const s0 = fx.employees.employees.find((e) => e.id === sofia)!;
        const sofiaMatch = theirs.find((m) => m.role === 'driver' && m.displayName === `${s0.firstName} ${s0.lastName.slice(0, 1)}.`)!.matchId;
        // B4: withdrawing or answering needs an open ask (the ask route's own call made one, the withdraw took it back).
        if (r.key !== 'POST /api/me/carpool/ask') await api.handle({ method: 'POST', url: '/api/me/carpool/ask', headers: { 'X-Demo-User': rider.id }, body: { matchId: sofiaMatch } });
        if (r.key === 'POST /api/me/carpool/ask' || r.key === 'POST /api/me/carpool/ask/withdraw') {
          s.headers = { 'X-Demo-User': rider.id };
          s.body = { matchId: sofiaMatch };
        } else {
          s.headers = { 'X-Demo-User': sofia };
          s.body = { passengerDisplayName: free.displayName, answer: 'declined' };
        }
      }
      if (r.key === 'POST /api/desk/carpool/nudge') {
        // K4: a corridor of the insights view, asked to opt in.
        const v = await api.handle({ method: 'GET', url: '/api/insights/lausanne-hq', headers: desk, body: undefined });
        s.body = { siteId: 'lausanne-hq', corridorId: (v.body as { carpool: { id: string }[] }).carpool[0]!.id };
        s.headers = desk;
      }
      if (r.key === 'POST /api/requests/:id/messages/:mid/answer') {
        // T18: a space the desk offered on a request still open (the appeal's was cancelled above), answered by its owner.
        const open = fx.seed.requests.find((x) => x.employeeId === fx.employees.personas.reducedMobility && x.inbox.includes('proofToCheck'))!;
        const id = open.id;
        s.url = `/api/requests/${id}/messages/:mid/answer`;
        const m = await api.handle({ method: 'POST', url: `/api/requests/${id}/messages`, headers: desk, body: { kind: 'offerSpace', body: '', proposal: { carParkId: 'lhq-garage' } } });
        s.url = s.url.replace(':mid', (m.body as { id: string }).id);
        s.headers = persona('reducedMobility');
      }
      // P7: only HR closes a payroll month (ROLE_ACCESS); the seed has every month before December closed.
      if (r.key === 'POST /api/payroll/:month/close') s.headers = { 'X-Demo-User': 'desk-hr' };
      // Dashboard Q3 (Cyprien 10 Dec): HR alone decides claims and trips outside the policy.
      if (/^POST \/api\/travel\/(claims|trips)\//.test(r.key)) s.headers = { 'X-Demo-User': 'desk-hr' };
      if (r.key === 'POST /api/rounds/:id/campaign/remind') {
        // P5: reminders are for a round not published yet (the loop published the 2027 one above).
        const fresh = apiHandler(fx);
        const id = fx.seed.rounds.find((x) => x.kind === 'yearly' && x.status !== 'published')!.id;
        // U8 (Q2): the round closed on 31 Oct; the desk moves the close date first.
        const view = (await fresh.handle({ method: 'GET', url: `/api/rounds/${id}/campaign`, headers: desk, body: undefined })).body as { campaign: { dates: { step: string; on: string }[] } };
        const dates = view.campaign.dates.map((d) => (d.step === 'close' ? { ...d, on: '2026-12-11' } : d));
        const put = await fresh.handle({ method: 'PUT', url: `/api/rounds/${id}/campaign`, headers: desk, body: { ...view.campaign, dates } });
        expect(put.status, JSON.stringify(put.body)).toBe(200);
        const res = await fresh.handle({ method: 'POST', url: `/api/rounds/${id}/campaign/remind`, headers: desk, body: undefined });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        continue;
      }
      if (r.key === 'PUT /api/rounds/:id/dates') {
        // B1 (Y13): dates move only before a round runs: the next (2028) round of Renens, made open.
        const fresh = apiHandler(fx);
        const made = await fresh.handle({ method: 'POST', url: '/api/rounds', headers: desk, body: { kind: 'yearly', siteId: 'renens' } });
        expect(made.status, JSON.stringify(made.body)).toBe(200);
        const id = (made.body as { id: string }).id;
        const res = await fresh.handle({ method: 'PUT', url: `/api/rounds/${id}/dates`, headers: desk, body: { runsAt: '2027-11-16T06:00:00+01:00' } });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        continue;
      }
      if (r.key === 'PUT /api/rounds/:id/campaign') {
        // P5: the campaign as it is, saved back (sent steps keep their dates).
        const v = await api.handle({ method: 'GET', url: s.url, headers: desk, body: undefined });
        s.body = (v.body as { campaign: unknown }).campaign;
        s.headers = desk;
      }
      if (r.key === 'PUT /api/places/:id') {
        // Business trips › Places: a seeded company place, renamed.
        const res = await api.handle({ method: 'PUT', url: '/api/places/PL-yverdon-atelier-nord', headers: desk, body: { name: 'Atelier Nord' } });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        continue;
      }
      if (r.key === 'POST /api/demo/blank') {
        const fresh = apiHandler(fx);
        expect((await fresh.handle({ method: 'POST', url: s.url, headers: desk, body: { name: 'Acme' } })).status).toBe(200);
        continue;
      }
      if (r.key.includes('/api/me/fleet-bookings/:id') && r.method !== 'GET') {
        // F6: on the booking's day (17 Dec), on a fresh state; a return needs a check-out first.
        const fresh = apiHandler(fx);
        await fresh.handle({ method: 'POST', url: '/api/demo/clock', headers: desk, body: { now: '2026-12-17T08:40:00+01:00' } });
        if (r.key.endsWith('/return')) await fresh.handle({ method: 'POST', url: '/api/me/fleet-bookings/FB-00442/checkout', headers: s.headers, body: { odometerKm: 30000 } });
        const res = await fresh.handle({ method: r.method, url: s.url, headers: s.headers, body: s.body });
        expect(res.status, `${r.key} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(400);
        continue;
      }
      if (r.key === 'POST /api/me/trips/:id/choose' || r.key === 'DELETE /api/me/trips/:id') {
        // F6: choosing again replaces Ines's pool car booking FB-00442, which the desk routes below still use.
        const res = await apiHandler(fx).handle({ method: r.method, url: s.url, headers: s.headers, body: s.body });
        expect(res.status, `${r.key} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(400);
        continue;
      }
      const res = await api.handle({ method: r.method, url: s.url, headers: s.headers, body: s.body });
      if (r.key === 'POST /api/me/bookings') made.booking = (res.body as { id: string }[])[0]?.id ?? '';
      if (r.key === 'POST /api/me/releases') made.release = (res.body as { id: string }[])[0]?.id ?? '';
      if (r.key === 'POST /api/reception/access') made.access = (res.body as { id?: string }).id ?? '';
      if (r.key === 'POST /api/me/incidents') made.incident = (res.body as { incident?: { id: string } }).incident?.id ?? '';
      // B5: a rebooked release lets the holder in only on a free day space; none free is a 409 that says so.
      if ((r.key === 'POST /api/reception/let-in' || r.key === 'POST /api/me/incidents/:id/take') && res.status === 409) continue;
      // T16: removing a site or car park still in use is refused; emptying the company is checked alone below.
      // B2: the demo's vehicles have bookings, so they cannot be deleted (taken off service instead).
      if (r.key === 'DELETE /api/sites/:id' || r.key === 'DELETE /api/carparks/:id' || r.key === 'DELETE /api/fleet/vehicles/:id') {
        expect(res.status, r.key).toBe(409);
        continue;
      }
      // X0: writes whose task has not landed answer 501 naming it.
      if (PENDING_ROUTES[r.key] && r.method !== 'GET') {
        expect(res.status, r.key).toBe(501);
        expect((res.body as { message: string }).message).toContain(PENDING_ROUTES[r.key]!);
        continue;
      }
      // F0: a pending GET of one thing by id (a trip, a booking, a vehicle) answers 404 naming its task until it lands.
      if (PENDING_ROUTES[r.key] && res.status === 404) {
        expect((res.body as { message: string }).message, r.key).toContain(PENDING_ROUTES[r.key]!);
        continue;
      }
      // Production sign-in (PRODUCTION.md): the demo API has no password or SSO sign-in.
      if (r.key.startsWith('POST /api/auth/') || r.key.startsWith('GET /api/auth/')) {
        if (res.status === 404) continue;
      }
      // The samples were written for the old browser mock: a business refusal (4xx) of a sample is fine,
      // a route the API does not answer (noRoute) or a server error is not.
      if (res.status >= 500 || (res.body as { error?: string } | null)?.error === 'noRoute') failed.push(`${res.status} ${r.key} ${JSON.stringify(res.body).slice(0, 160)}`);
    }
    expect(failed).toEqual([]);
  }, 120_000); // walks every route on the parking API

  it('reads endedOn as the last day an attribution runs', async () => {
    // Léa's permit ends on 13 Dec (a switch on the 14th): held up to and including the 13th.
    const lea = fx.seed.grants.find((g) => g.employeeId === 'E-0002' && g.offerId === 'yearly-permit-lhq')!;
    const ended = { ...fx, seed: { ...fx.seed, grants: fx.seed.grants.map((g) => (g.id === lea.id ? { ...g, endedOn: '2026-12-13' } : g)) } };
    const held = async (f: typeof fx, d: string) => {
      const res = await apiHandler(f).handle({ method: 'GET', url: `/api/occupancy?carParkId=lhq-garage&from=${d}&to=${d}`, headers: { 'x-demo-user': 'desk-mobility' } });
      return (res.body as { cells: { poolId: string; granted: number; date: string }[] }).cells.filter((c) => c.poolId === lea.poolId && c.date === d)[0]!.granted;
    };
    expect(await held(ended, '2026-12-11')).toBe(await held(fx, '2026-12-11'));
    expect(await held(ended, '2026-12-14')).toBe((await held(fx, '2026-12-14')) - 1);
  });

  it('the typed client works over the API', async () => {
    const client = createClient({ user: 'desk-mobility', fetch: apiFetch(fx) });
    const inbox = await client.call('GET /api/desk/inbox', {});
    expect(inbox.items.length).toBeGreaterThan(5);
    expect(inbox.items.some((i) => i.reasons.includes('appeal'))).toBe(true);
    client.setUser(fx.employees.personas.badPt);
    const home = await client.call('GET /api/me/home', {});
    expect(home.days[0]!.holding.kind).toBe('released');
    expect(home.days[1]!.holding.kind).toBe('space');
    await expect(client.call('GET /api/requests/:id', { params: { id: 'nope' } })).rejects.toThrow(/404/);
  });
});

describe('X0 contract', () => {
  it('reads the company configuration from company.json (C1), the only copy', async () => {
    const cfg = companyConfigOf(fx.company.company);
    expect(fx.company.company.config).toBeDefined();
    expect(cfg.exclusionZone).toEqual({ maxWalkMin: 30 });
    expect(cfg.releaseCredit).toEqual({ chf: 4, onlyWhenRebooked: false });
    expect(cfg.holidayCalendar.canton).toBe('VD');
    expect(cfg.tieBreak).toBe('lottery');
    expect(cfg.carpool.graceDays).toBe(30);
    expect(cfg.slotTypes.length).toBeGreaterThan(0);
    const res = await apiHandler(fx).handle({ method: 'GET', url: '/api/company/config', headers: desk });
    expect(res.body).toEqual({ config: cfg, source: 'company' });
  });

  it('reads pool purposes from the older categories', () => {
    expect(poolPurposeOf({ id: 'p', carParkId: 'c', category: 'ev', spaces: 3 })).toBe('yearly');
    expect(poolPurposeOf({ id: 'p', carParkId: 'c', category: 'visitor', spaces: 3 })).toBe('visitor');
    expect(poolPurposeOf({ id: 'p', carParkId: 'c', category: 'ev', spaces: 3, purpose: 'occasional' })).toBe('occasional');
  });

  it('applies a quota group before the offer, desk approval by default', () => {
    const groups = [{ id: 'days', name: { fr: 'Jours' }, perMonth: 8, overQuota: 'strict' as const }];
    expect(quotaRuleOf({ id: 'occ', quota: { perMonth: 4, groupId: 'days' } }, { quotaGroups: groups })).toMatchObject({ perMonth: 8, overQuota: 'strict', countKey: 'days', source: 'group' });
    expect(quotaRuleOf({ id: 'occ', quota: { perMonth: 4 } }, { quotaGroups: groups })).toMatchObject({ perMonth: 4, overQuota: 'deskApproval', countKey: 'occ', source: 'offer' });
    expect(quotaRuleOf({ id: 'occ', quota: { perMonth: 4, groupId: 'other' } }, { quotaGroups: groups })).toMatchObject({ perMonth: 4, countKey: 'other', source: 'offer' });
    expect(quotaRuleOf({ id: 'v' }, null)).toMatchObject({ perMonth: null, source: 'none', overQuota: 'deskApproval' });
  });

  it('gives appeal and proof-timing defaults by offer type', () => {
    // Q3 (process flows): an appealable offer has a window, 14 days unless it says.
    expect(appealOf({ type: 'yearlyPermit' })).toEqual({ allowed: true, onUphold: 'reserveSpace', withinDays: 14 });
    expect(appealOf({ type: 'ptSubsidy' })).toEqual({ allowed: true, onUphold: 'subsidy', withinDays: 14 });
    // Q6: a temporary space is granted on appeal.
    expect(appealOf({ type: 'temporaryPermit' })).toEqual({ allowed: true, onUphold: 'grant', withinDays: 14 });
    expect(appealOf({ type: 'occasional' }).allowed).toBe(false);
    expect(appealOf({ type: 'occasional', appeal: { allowed: true, onUphold: 'topOfWaitlist' } }).onUphold).toBe('topOfWaitlist');
    expect(proofTimingOf({ documents: ['bikeInvoice'] })).toBe('before');
    expect(proofTimingOf({ documents: ['ptReceipt'] })).toBe('after');
    expect(proofTimingOf({ documents: ['bikeInvoice'], proofTiming: 'after' })).toBe('after');
  });

  it('matches the message routes apart', () => {
    expect(matchRoute('POST', '/api/requests/R-1/messages/read')?.route.key).toBe('POST /api/requests/:id/messages/read');
    expect(matchRoute('POST', '/api/requests/R-1/messages/M-2/answer')?.params).toEqual({ id: 'R-1', mid: 'M-2' });
    expect(matchRoute('GET', '/api/requests/R-1/messages')?.route.key).toBe('GET /api/requests/:id/messages');
  });
});

describe('contract README', () => {
  it('lists every route', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(new URL('../src/contract/README.md', import.meta.url), 'utf8');
    for (const r of ROUTES) expect(text, r.key).toContain(`\`${r.key}\``);
  });
});
