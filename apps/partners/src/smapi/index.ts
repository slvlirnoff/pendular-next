import { Hono } from 'hono';
import type {
  AdmissionOfferPart, AnonymousPassengerSpecification, CardReference, Offer, OfferCollectionRequest, ReductionCardType, TimedLeg, Trip, TripLeg, TripSpecification,
} from '@pareto/osdm/smapi';
import { chf, stopNumberOf, stopRef, SWISS_CARDS } from '@pareto/osdm/smapi';
import { newId } from '../shared/log.js';
import { Faults, mountConsole, problem, recorder, type Env, type Mock, type MockInfo } from '../shared/mock.js';
import { ageOf, fmt, hhmm, isoDuration, OsdmCore, type StoredBooking, type StoredOffer } from '../shared/osdm-core.js';
import { birth, DOC, docDay, productName } from '../shared/docText.js';
import { fareFor, OjpFares, stopName, type FareQuote } from './fares.js';
import { SMAPI_CONSOLE_JS } from './console.js';
import { isSbbProduct, productOffers, productRefundFee, SBB_PRODUCTS, type SbbProduct } from './products.js';

/**
 * SBB Swiss Mobility API, Ticketing OSDM mock: exactly the nine operations of SBB's file 1.1.29, Azure AD
 * style client-credentials token, train prices from the national fares (NOVA through OJP Fare, asked from the otd
 * gateway: OTD_FARES_URL), else from the national tariff (NOVA T601 tariff km, packages/engine).
 * Prebooked offers hold 15 minutes. No on-hold calls in 1.1.29 (a fault switch turns OSDM 3.12's on).
 * Products without a trip (Day Pass, Saver Day Pass, Swiss Travel Pass, products.ts): nonTripSearchCriteria with
 * offerSearchCriteria.productTags, one ticket per traveller with its own validity.
 */

const HOLD_MINUTES = 15;
/** Paths' client (FARES_OSDM): it asks the prices of the trains it shows. */
const PATHS_CLIENT_ID = process.env.SMAPI_PATHS_CLIENT_ID ?? 'paths';

export function createSmapi(info: MockInfo, opts: { ojp?: OjpFares | null } = {}): Mock {
  // OTD_FARES_URL="http://otd:8090": train prices from NOVA (OJP Fare) through Pareto's otd gateway; unset: the T601 table.
  const ojp = opts.ojp !== undefined ? opts.ojp : process.env.OTD_FARES_URL ? new OjpFares({ url: process.env.OTD_FARES_URL, waitMs: Number(process.env.OTD_FARES_WAIT_MS || 2500) }) : null;
  const faults = new Faults([
    { name: 'confirm_timeout', label: 'Confirm times out', kind: 'bool', default: false },
    { name: 'offers_unavailable', label: 'Offers fail (503)', kind: 'bool', default: false },
    { name: 'accept_on_hold', label: 'Accept on-hold offers (OSDM 3.12, not in SMAPI 1.1.29)', kind: 'bool', default: false },
  ]);
  const clients = [
    { id: process.env.SMAPI_CLIENT_ID ?? 'plaza-demo', secret: process.env.SMAPI_CLIENT_SECRET ?? 'plaza-demo-secret' },
    // SBB's Perron (apps/perron) reads tickets again with a client of its own.
    { id: process.env.SMAPI_PERRON_CLIENT_ID ?? 'perron', secret: process.env.SMAPI_PERRON_CLIENT_SECRET ?? 'perron-demo-secret' },
    // Paths asks the prices of its trains here (FARES_OSDM), so that it shows what the shop charges.
    { id: PATHS_CLIENT_ID, secret: process.env.SMAPI_PATHS_CLIENT_SECRET ?? 'paths-demo-secret' },
  ];
  const core = new OsdmCore({
    partner: 'smapi', info, issuer: { code: '1185', name: 'SBB CFF FFS' }, holdMinutes: HOLD_MINUTES, docColor: [0.92, 0, 0], faults,
    confirmTimeout: () => faults.on('confirm_timeout'),
  }, clients);
  /** The product of a booking without a trip. */
  const productOf = (b: StoredBooking): SbbProduct | undefined => {
    const code = b.offers[0]?.offer.products?.[0]?.code;
    return !b.offers[0]?.trip && isSbbProduct(code) ? code : undefined;
  };
  core.hooks = {
    label: (b) => {
      const p = productOf(b);
      if (p) return `${SBB_PRODUCTS[p].name}, ${dayLabel(b.offers[0]!.offer.admissionOfferParts?.[0]?.validFrom ?? b.booking.createdOn)}`;
      return labelOf(b.offers[0]?.trip);
    },
    ticket: (b, p, lang) => {
      const w = DOC[lang];
      const who = p.detail ? `${p.detail.firstName} ${p.detail.lastName}` : w.traveller;
      const person = p.dateOfBirth ? w.born(who, lang === 'en' ? p.dateOfBirth : birth(p.dateOfBirth)) : who;
      const cards = (p.cards ?? []).length ? ` · ${(p.cards ?? []).map((c) => c.code).join(', ')}` : '';
      const sold = productOf(b);
      if (sold) {
        const adm = (b.booking.bookedOffers ?? []).flatMap((bo) => bo.admissions ?? []).find((a) => a.passengerIds.includes(p.id));
        const def = SBB_PRODUCTS[sold];
        const until = adm?.validUntil ? new Date(Date.parse(adm.validUntil)).toISOString() : undefined;
        const name = productName(sold, def.name, lang);
        return {
          title: name,
          lines: [
            person,
            w.validProduct(adm?.validFrom ? docDay(adm.validFrom, lang) : '', def.days > 1 && until ? docDay(new Date(Date.parse(until) - 6 * 3600_000).toISOString(), lang) : undefined),
            `${lang === 'en' ? adm?.summary ?? def.name : name}${cards}`,
            def.swissTravelPass ? w.stsArea : w.gaArea,
          ],
        };
      }
      const trip = b.offers[0]!.trip!;
      const product = b.offers[0]!.offer.products?.[0];
      return {
        title: `${labelOf(trip)}`,
        lines: [
          person,
          w.depArr(docDay(trip.startTime, lang), hhmm(trip.startTime), hhmm(trip.endTime)),
          `${lang === 'en' ? product?.summary ?? 'Single ticket' : (product?.isTrainBound ? w.saver : w.single)(product?.travelClass === 'FIRST' ? 1 : 2)}${cards}`,
          product?.isTrainBound ? w.validTrains : w.validDay,
        ],
      };
    },
    // Before the day of travel: free. On the day, before departure: CHF 10 fee. After departure: not refundable.
    refundFee: (b, paid) => {
      const product = productOf(b);
      if (product) return productRefundFee(product, b.offers[0]!.offer.admissionOfferParts?.[0]?.validFrom ?? b.booking.createdOn, b.history.find((h) => h.status === 'FULFILLED')?.at ?? b.booking.createdOn) === null ? null : 0;
      const dep = new Date(b.offers[0]!.trip!.startTime).getTime();
      if (Date.now() > dep) return null;
      return zurichDate(new Date()) === zurichDate(new Date(dep)) ? Math.min(10, paid) : 0;
    },
    onHoldAllowed: () => faults.on('accept_on_hold'),
  };

  const app = new Hono<Env>();
  const mock: Mock = { info, app, faults, reset: () => { core.reset(); faults.reset(); }, state: (basket) => ({ bookings: core.summary(basket), offers: offerSummary(basket) }) };
  app.use('*', recorder('smapi', (p) => p.startsWith('/console') || p === '/favicon.ico'));
  mountConsole(app, () => mock, SMAPI_CONSOLE_JS);
  // Relative: behind Caddy the mock lives under /partners/<name>/, so /console would leave it.
  app.get('/', (c) => c.redirect('console'));

  // Azure AD v2 token endpoint, with or without the tenant segment.
  const token = async (c: import('hono').Context<Env>) => {
    const body = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    // Paths' client asks only prices: kept out of the console, the hub and the shared log.
    if (body.client_id === PATHS_CLIENT_ID) c.set('skipLog', true);
    return core.issueToken(c, body);
  };
  app.post('/oauth2/v2.0/token', token);
  app.post('/:tenant/oauth2/v2.0/token', token);
  core.mountDocuments(app);

  const api = new Hono<Env>();
  api.use('*', core.authMiddleware());

  api.post('/offers', async (c) => {
    if (faults.on('offers_unavailable')) { c.set('summary', 'Offers failed (fault switch)'); return problem(c, 503, 'SERVICE_UNAVAILABLE', 'Offer service temporarily unavailable'); }
    // Paths asks the price of each trip it shows (up to 12 a results page): not logged, it would bury the shop's calls.
    if (c.req.header('requestor') === 'paths') c.set('skipLog', true);
    const req = (await c.req.json().catch(() => null)) as OfferCollectionRequest | null;
    if (!req?.anonymousPassengerSpecifications?.length) return problem(c, 400, 'BAD_REQUEST', 'anonymousPassengerSpecifications is required');
    if (req.nonTripSearchCriteria && !req.tripIds?.length && !req.tripSpecifications?.length && !req.tripSearchCriteria) {
      const tags = (req.offerSearchCriteria?.productTags ?? []).filter(isSbbProduct);
      const products = tags.length ? tags : (Object.keys(SBB_PRODUCTS) as SbbProduct[]);
      const from = req.nonTripSearchCriteria.validFrom ?? new Date().toISOString();
      if (!Number.isFinite(Date.parse(from))) return problem(c, 400, 'BAD_REQUEST', 'nonTripSearchCriteria.validFrom is not a date');
      const pax = req.anonymousPassengerSpecifications;
      const { offers, problems } = productOffers(products, from, pax);
      for (const o of offers) core.offers.set(o.offerId, { offer: o, passengers: pax, createdAt: Date.now(), basketId: c.get('basket') });
      c.set('summary', offers.length
        ? `${offers.length} offers from ${from.slice(0, 10)} for ${pax.length} traveller${pax.length === 1 ? '' : 's'}: ${offers.filter((o) => o.products?.[0]?.travelClass === 'SECOND').map((o) => `${o.products![0]!.summary} ${fmt(o.offerSummary!.minimalPrice.amount / 100)}`).join(', ')}`
        : `No offer: ${problems.join('; ')}`);
      return c.json({ offers, anonymousPassengerSpecifications: pax, ...(problems.length ? { problems: problems.map((detail) => ({ code: 'NO_OFFER', type: 'about:blank', title: 'No offer', detail })) } : {}) });
    }
    let trips: Trip[] = [];
    if (req.tripIds?.length) {
      for (const id of req.tripIds) {
        const t = id && core.trips.get(id);
        if (!t) return problem(c, 404, 'TRIP_NOT_FOUND', `Trip ${id} is unknown or too old`);
        trips.push(t.trip);
      }
    } else if (req.tripSpecifications?.length) {
      for (const spec of req.tripSpecifications) {
        const t = tripFromSpec(spec);
        if (typeof t === 'string') return problem(c, 400, 'BAD_TRIP_SPECIFICATION', t);
        trips.push(t);
      }
    } else if (req.tripSearchCriteria) {
      const t = searchTrips(req.tripSearchCriteria);
      if (typeof t === 'string') return problem(c, 400, 'BAD_TRIP_SEARCH', t);
      trips = t;
    } else {
      return problem(c, 400, 'BAD_REQUEST', 'Give tripSpecifications, tripIds, tripSearchCriteria, or nonTripSearchCriteria for a Day Pass or a Swiss Travel Pass');
    }
    for (const t of trips) core.trips.set(t.id, { trip: t, createdAt: Date.now() });
    const pax = req.anonymousPassengerSpecifications;
    const offers: Offer[] = [];
    let cheapest = Infinity;
    const quotes = await Promise.all(trips.map((t) => (ojp ? ojp.quote(t, pricesNeeded(pax, new Date(t.startTime))) : fareFor(t))));
    for (const [k, trip] of trips.entries()) {
      const quote = quotes[k]!;
      for (const cls of [2, 1] as const) {
        const o = buildOffer(trip, pax, cls, quote);
        if (!o) continue;
        offers.push(o);
        core.offers.set(o.offerId, { offer: o, trip, passengers: pax, createdAt: Date.now(), basketId: c.get('basket') });
        if (cls === 2) cheapest = Math.min(cheapest, o.offerSummary!.minimalPrice.amount / 100);
      }
    }
    const reductions = pax.flatMap((p) => p.cards ?? []).map((x) => cardLabel(x)).filter(Boolean);
    c.set('summary', `${offers.length} offers for ${trips.length === 1 ? labelOf(trips[0]) : `${trips.length} trips`}${Number.isFinite(cheapest) ? `, 2nd class from ${fmt(cheapest)}` : ''}${reductions.length ? ` with ${[...new Set(reductions)].join(', ')}` : ''}`);
    return c.json({ offers, trips, anonymousPassengerSpecifications: pax });
  });

  core.mountBookings(api);

  api.get('/reduction-cards', (c) => {
    c.set('summary', 'Reduction cards listed: Half Fare, GA 2nd and 1st class, Junior');
    return c.json({ reductionCardTypes: REDUCTION_CARDS });
  });

  app.route('/', api);

  function offerSummary(basket?: string) {
    return [...core.offers.values()].filter((o: StoredOffer) => !basket || o.basketId === basket).slice(-30).reverse().map((o) => ({
      id: o.offer.offerId, summary: o.offer.summary, price: (o.offer.offerSummary?.minimalPrice.amount ?? 0) / 100, trip: o.trip ? labelOf(o.trip) : (o.offer.products?.[0]?.summary ?? ''), dep: o.trip?.startTime ?? o.offer.admissionOfferParts?.[0]?.validFrom, usedBy: o.usedBy, until: o.offer.preBookableUntil,
    }));
  }

  return mock;

  // ── helpers using core ────────────────────────────────────────────────────────────
}

const REDUCTION_CARDS: ReductionCardType[] = [
  { code: SWISS_CARDS.halfFare.code, issuer: '1185', name: { id: 'txt-halbtax', text: 'Half Fare travelcard', translations: [{ language: 'de', text: 'Halbtax' }, { language: 'fr', text: 'Demi-tarif' }, { language: 'it', text: 'Metà-prezzo' }] }, cardIdRequired: false, serviceClassTypes: ['FIRST', 'SECOND'], reductionsGranted: [{ description: { id: 'txt-halbtax-r', text: '50 % on single tickets' }, percentage: 50 }] },
  { code: SWISS_CARDS.ga2.code, issuer: '1185', name: { id: 'txt-ga2', text: 'GA travelcard, 2nd class', translations: [{ language: 'de', text: 'GA 2. Klasse' }, { language: 'fr', text: 'AG 2e classe' }] }, cardIdRequired: false, serviceClassTypes: ['SECOND'] },
  { code: SWISS_CARDS.ga1.code, issuer: '1185', name: { id: 'txt-ga1', text: 'GA travelcard, 1st class', translations: [{ language: 'de', text: 'GA 1. Klasse' }, { language: 'fr', text: 'AG 1re classe' }] }, cardIdRequired: false, serviceClassTypes: ['FIRST', 'SECOND'] },
  { code: SWISS_CARDS.junior.code, issuer: '1185', name: { id: 'txt-junior', text: 'Junior travelcard', translations: [{ language: 'de', text: 'Junior-Karte' }, { language: 'fr', text: 'Carte Junior' }, { language: 'it', text: 'Carta Junior' }] }, cardIdRequired: false, serviceClassTypes: ['FIRST', 'SECOND'], reductionsGranted: [{ description: { id: 'txt-junior-r', text: 'Free for children 6-15 travelling with a parent who holds a ticket' }, percentage: 100 }] },
];

function cardLabel(c: CardReference): string {
  if (c.code === SWISS_CARDS.halfFare.code) return 'half fare';
  if (c.code === SWISS_CARDS.ga2.code) return 'GA 2nd class';
  if (c.code === SWISS_CARDS.ga1.code) return 'GA 1st class';
  if (c.code === SWISS_CARDS.junior.code) return 'Junior card';
  return c.code ?? '';
}

/** Price of one passenger: GA covers its class (GA 1 both), Half Fare halves, children 6-15 half (free with a Junior card and an adult in the party), under 6 free. */
export function passengerPrice(p: AnonymousPassengerSpecification, cls: 1 | 2, quote: FareQuote, on: Date, party: AnonymousPassengerSpecification[] = [p]): { amount: number; why: string; saver?: true } {
  const age = ageOf(p, on);
  const codes = (p.cards ?? []).map((c) => c.code);
  if (age < 6) return { amount: 0, why: 'child under 6, free' };
  // Junior card: free when the party has an adult (16+) to travel with; the mock does not check who the parent is.
  if (age < 16 && codes.includes(SWISS_CARDS.junior.code) && party.some((q) => q !== p && ageOf(q, on) >= 16)) return { amount: 0, why: 'Junior card, free with a parent' };
  if (codes.includes(SWISS_CARDS.ga1.code) || (cls === 2 && codes.includes(SWISS_CARDS.ga2.code))) return { amount: 0, why: 'covered by the GA' };
  const half = codes.includes(SWISS_CARDS.halfFare.code) || age < 16;
  if (cls === 1 && codes.includes(SWISS_CARDS.ga2.code)) {
    // Class upgrade on a 2nd class GA: the difference, at half fare.
    const up = Math.max(0, quote.price(1, true) - quote.price(2, true));
    return { amount: up, why: 'class upgrade with GA 2nd class' };
  }
  const saver = quote.saver?.(cls, half) ?? false;
  return { amount: quote.price(cls, half), why: `${half ? (age < 16 ? 'child, half fare' : 'half fare') : 'full fare'}${saver ? ', saver' : ''}`, ...(saver ? { saver: true as const } : {}) };
}

/** Which prices the passengers need (NOVA is asked only for these): full fare, half fare (Half Fare card, children, GA upgrade). */
export function pricesNeeded(pax: AnonymousPassengerSpecification[], on: Date): { full: boolean; half: boolean } {
  const need = { full: false, half: false };
  const probe: FareQuote = { km: 0, tariff: '', approximate: false, price: (_c, h) => { need[h ? 'half' : 'full'] = true; return 0; } };
  for (const p of pax) for (const cls of [1, 2] as const) passengerPrice(p, cls, probe, on, pax);
  return need;
}

function buildOffer(trip: Trip, pax: AnonymousPassengerSpecification[], cls: 1 | 2, quote: FareQuote): Offer | null {
  const now = new Date();
  const dep = new Date(trip.startTime);
  if (dep.getTime() < now.getTime() - 5 * 60_000) return null;
  const prices = pax.map((p) => passengerPrice(p, cls, quote, dep, pax));
  // A saver ticket (NOVA's best price, OJP Fare) holds only on the trains of the trip.
  const saver = prices.some((pr) => pr.saver);
  const productId = `SBB-${saver ? 'SPAR' : 'EINZEL'}-${cls}`;
  const offerId = newId('of_', 16);
  const parts: AdmissionOfferPart[] = pax.map((p, k) => {
    const pr = prices[k]!;
    return {
      id: newId('aop_', 10), summary: `${cls === 2 ? '2nd' : '1st'} class, ${pr.why}`, createdOn: now.toISOString(),
      validFrom: `${zurichDate(dep)}T00:00:00+01:00`, validUntil: new Date(dep.getTime() + 24 * 3600_000).toISOString(),
      price: chf(pr.amount), tripCoverage: { coveredTripId: trip.id }, offerMode: 'INDIVIDUAL', passengerRefs: [p.externalRef],
      refundable: 'WITH_CONDITION', exchangeable: 'NO', products: [{ productId, legIds: trip.legs.map((l) => l.id) }],
      availableFulfillmentOptions: [{ type: 'ETICKET', media: 'PDF_A4' }, { type: 'ETICKET', media: 'MOBILE_DEVICE' }],
      appliedReductionCardTypes: (p.cards ?? []).map((c) => REDUCTION_CARDS.find((r) => r.code === c.code)).filter((x): x is ReductionCardType => !!x),
    } as AdmissionOfferPart;
  });
  const total = parts.reduce((s, p) => s + p.price.amount, 0) / 100;
  return {
    offerId, summary: `${labelOf(trip)}, ${cls === 2 ? '2nd' : '1st'} class ${saver ? 'saver ticket' : 'single'}${pax.length > 1 ? `, ${pax.length} travellers` : ''}`,
    createdOn: now.toISOString(), preBookableUntil: new Date(Math.min(dep.getTime(), now.getTime() + 30 * 60_000)).toISOString(),
    passengerRefs: pax.map((p) => p.externalRef),
    products: [{ id: productId, code: productId, owner: '1185', summary: saver ? `Saver ticket ${cls === 2 ? '2nd' : '1st'} class, valid only on these trains` : `Single ticket ${cls === 2 ? '2nd' : '1st'} class`, flexibility: saver ? 'NON_FLEX' : 'SEMI_FLEX', travelClass: cls === 2 ? 'SECOND' : 'FIRST', serviceClass: { type: 'STANDARD', name: cls === 2 ? '2nd class' : '1st class' }, isTrainBound: saver, tariff: quote.tariff }],
    tripCoverage: { coveredTripId: trip.id },
    admissionOfferParts: parts,
    offerSummary: { minimalPrice: chf(total), overallServiceClass: { type: 'STANDARD', name: cls === 2 ? '2nd class' : '1st class' }, overallTravelClass: cls === 2 ? 'SECOND' : 'FIRST', overallFlexibility: saver ? 'NON_FLEX' : 'SEMI_FLEX' },
  };
}

/** A Trip from an OSDM trip specification (the Paths deep link passes its train legs this way). */
export function tripFromSpec(spec: TripSpecification): Trip | string {
  const legs: TripLeg[] = [];
  for (const [i, l] of spec.legs.entries()) {
    const tl = l.timedLeg;
    if (!tl) { if (l.transferLeg) legs.push({ id: `leg_${i + 1}`, transferLeg: l.transferLeg }); continue; }
    const from = stopNumberOf((tl.start.stopPlaceRef as { stopPlaceRef?: string }).stopPlaceRef);
    const to = stopNumberOf((tl.end.stopPlaceRef as { stopPlaceRef?: string }).stopPlaceRef);
    if (!from || !to) return `Leg ${i + 1}: stopPlaceRef must be a stop number (urn:uic:stn:8503000)`;
    if (!tl.start.serviceDeparture?.timetabledTime || !tl.end.serviceArrival?.timetabledTime) return `Leg ${i + 1}: serviceDeparture and serviceArrival times are required`;
    const leg: TimedLeg = {
      start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(from) } as never, stopPlaceName: stopName(from), serviceDeparture: tl.start.serviceDeparture },
      end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(to) } as never, stopPlaceName: stopName(to), serviceArrival: tl.end.serviceArrival },
      intermediates: (tl.intermediates ?? []) as TimedLeg['intermediates'],
      service: tl.service,
      duration: isoDuration((Date.parse(tl.end.serviceArrival.timetabledTime) - Date.parse(tl.start.serviceDeparture.timetabledTime)) / 60_000),
    };
    legs.push({ id: `leg_${i + 1}`, externalRef: l.externalRef, timedLeg: leg });
  }
  const timed = legs.filter((l) => l.timedLeg);
  if (!timed.length) return 'The trip has no timed leg';
  const start = timed[0]!.timedLeg!.start.serviceDeparture.timetabledTime;
  const end = timed[timed.length - 1]!.timedLeg!.end.serviceArrival.timetabledTime;
  return {
    id: newId('trip_', 14), externalRef: spec.externalRef, direction: 'OUT_BOUND', startTime: start, endTime: end,
    duration: isoDuration((Date.parse(end) - Date.parse(start)) / 60_000), transfers: timed.length - 1,
    origin: timed[0]!.timedLeg!.start.stopPlaceRef, destination: timed[timed.length - 1]!.timedLeg!.end.stopPlaceRef, legs,
    summary: `${timed[0]!.timedLeg!.start.stopPlaceName} → ${timed[timed.length - 1]!.timedLeg!.end.stopPlaceName}`,
  };
}

/**
 * Trip search without a timetable: the mock has no journey planner, so it returns three direct "IR" runs
 * an hour apart from the requested time, with a travel time from the tariff distance. Plaza should send
 * the Paths trip as tripSpecifications instead; this keeps the call working.
 */
function searchTrips(q: NonNullable<OfferCollectionRequest['tripSearchCriteria']>): Trip[] | string {
  const from = stopNumberOf((q.origin as { stopPlaceRef?: string }).stopPlaceRef);
  const to = stopNumberOf((q.destination as { stopPlaceRef?: string }).stopPlaceRef);
  if (!from || !to) return 'origin and destination must be StopPlaceRefs with stop numbers';
  const t0 = q.departureTime ?? q.arrivalTime;
  if (!t0) return 'departureTime or arrivalTime is required';
  const probe = tripFromSpec(specOf(from, to, new Date(t0), 60));
  if (typeof probe === 'string') return probe;
  const km = fareFor(probe).km || 50;
  const minutes = Math.max(10, Math.round(km / 1.1));
  const base = new Date(t0);
  base.setUTCMinutes(Math.ceil(base.getUTCMinutes() / 30) * 30 + 9, 0, 0);
  const out: Trip[] = [];
  for (let i = 0; i < 3; i++) {
    const dep = new Date(base.getTime() + i * 3600_000 - (q.arrivalTime ? minutes * 60_000 + 3600_000 : 0));
    const t = tripFromSpec(specOf(from, to, dep, minutes));
    if (typeof t !== 'string') { t.summary = `${t.summary} (mock timetable)`; out.push(t); }
  }
  return out;
}

function specOf(from: string, to: string, dep: Date, minutes: number): TripSpecification {
  return {
    legs: [{
      timedLeg: {
        start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(from) } as never, serviceDeparture: { timetabledTime: dep.toISOString() } },
        end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(to) } as never, serviceArrival: { timetabledTime: new Date(dep.getTime() + minutes * 60_000).toISOString() } },
        service: { carriers: [{ ref: 'urn:x_swiss:carrier:11', name: 'SBB' }], vehicleNumbers: [], publishedServiceName: 'IR', mode: { ptMode: 'RAIL' } },
      },
    }],
  };
}

export function labelOf(trip: Trip | undefined): string {
  if (!trip) return 'a trip';
  const timed = trip.legs.filter((l) => l.timedLeg);
  if (!timed.length) return trip.summary ?? 'a trip';
  return `${timed[0]!.timedLeg!.start.stopPlaceName} → ${timed[timed.length - 1]!.timedLeg!.end.stopPlaceName}`;
}

function zurichDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function dayLabel(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
}

export type { StoredBooking };
