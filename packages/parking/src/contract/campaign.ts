/**
 * P5: a yearly round's campaign (M6): dated steps (announce, reminders, close, results, appeals
 * close), the messages in every language, who has not asked, and previews of the result messages.
 * Plain data in and out; the API and the fixture API store what comes out and send the news
 * through `notify()` (notify.ts).
 *
 * - Announce and reminder steps go out by themselves on their day (the demo clock), or when the
 *   desk presses "Remind now"; results go out when the round is published, one message per outcome
 *   (decision news uses the campaign's message for the person's outcome).
 * - "Who has not asked" = people at the round's site who held the offer for the year ending, or
 *   were on its waitlist, and have asked nothing since the round opened.
 */
import type {
  CampaignDate,
  CampaignMessage,
  CampaignOutcome,
  CampaignStep,
  CarPark,
  Employee,
  EmployeeId,
  Grant,
  IsoDate,
  Lang,
  Localized,
  Offer,
  ParkingRequest,
  Round,
  RoundCampaign,
} from '../types.js';
import type { CampaignPreview, CampaignView, NotAskedSummary } from './daily.js';
import type { FirstDays, RoundDatesView, YearlyAsk } from './dto.js';
import { addDays, nextWorkingDay } from '../engine/dates.js';
import { DEFAULT_APPEAL_DAYS, appealDaysOf } from '../config.js';
import { fillCampaign, longDate, NOTIFY_LANGS, type News } from './notify.js';

export const CAMPAIGN_STEPS: CampaignStep[] = ['announce', 'reminder', 'close', 'results', 'appealsClose'];
export const CAMPAIGN_OUTCOMES: CampaignOutcome[] = ['granted', 'waitlisted', 'refused', 'otherOffer'];
/** Appeal window when the offer names none (days after the results). Q3: the offer's window is the only one. */
export { DEFAULT_APPEAL_DAYS } from '../config.js';

const L = (fr: string, en: string, de: string, it: string): Localized => ({ fr, en, de, it });

/**
 * The messages a new campaign starts with; `{offer}`, `{year}`, `{carPark}`, `{closesOn}`, `{firstName}`, `{place}`,
 * `{appealUntil}` are filled per person. B8 (Y9): no greeting, the year and the car park, never "in Pendular"
 * (the news is read inside it).
 */
export const DEFAULT_MESSAGES: Required<Pick<RoundCampaign, 'announce' | 'reminder'>> & { results: Record<Exclude<CampaignOutcome, 'otherOffer'>, CampaignMessage> } = {
  announce: {
    subject: L('{offer} : les demandes sont ouvertes', '{offer}: requests are open', '{offer}: Anträge sind offen', '{offer}: le richieste sono aperte'),
    body: L(
      'Les demandes de place pour {year} sont ouvertes jusqu’au {closesOn}. Les places sont attribuées par paliers : d’abord les besoins, puis selon vos alternatives en transports publics.',
      'Requests for a space in {year} are open until {closesOn}. Spaces are given in tiers: needs first, then by your public transport alternatives.',
      'Anträge für einen Platz {year} sind bis am {closesOn} offen. Die Plätze werden in Stufen zugeteilt: zuerst nach Bedarf, dann nach Ihren ÖV-Alternativen.',
      'Le richieste di un posto per il {year} sono aperte fino al {closesOn}. I posti sono assegnati a livelli: prima i bisogni, poi secondo le sue alternative con i trasporti pubblici.',
    ),
  },
  reminder: {
    subject: L('Rappel : {offer}, demandes jusqu’au {closesOn}', 'Reminder: {offer}, requests until {closesOn}', 'Erinnerung: {offer}, Anträge bis am {closesOn}', 'Promemoria: {offer}, richieste fino al {closesOn}'),
    body: L(
      'Pas encore de demande pour {year}. Sans demande, votre place actuelle s’arrête à la fin de l’année. Demandes jusqu’au {closesOn}.',
      'No request for {year} yet. Without a request, your current space ends at the end of the year. Requests until {closesOn}.',
      'Noch kein Antrag für {year}. Ohne Antrag endet Ihr jetziger Platz Ende Jahr. Anträge bis am {closesOn}.',
      'Ancora nessuna richiesta per il {year}. Senza richiesta, il suo posto attuale termina a fine anno. Richieste fino al {closesOn}.',
    ),
  },
  results: {
    granted: {
      subject: L('Votre place de parc : accordée', 'Your parking space: attributed', 'Ihr Parkplatz: bewilligt', 'Il suo posto auto: concesso'),
      body: L(
        '« {offer} » {year} : accordé, {carPark}. Les détails sont sous Mes attributions.',
        '"{offer}" {year}: attributed, {carPark}. The details are under My attributions.',
        '«{offer}» {year}: bewilligt, {carPark}. Die Einzelheiten stehen unter Meine Zuteilungen.',
        '«{offer}» {year}: concesso, {carPark}. I dettagli sono in Le mie assegnazioni.',
      ),
    },
    waitlisted: {
      subject: L('Votre place de parc : liste d’attente', 'Your parking space: waitlist', 'Ihr Parkplatz: Warteliste', 'Il suo posto auto: lista d’attesa'),
      body: L(
        '« {offer} » {year} : liste d’attente, place {place}. Quand une place se libère et que vous êtes premier·ère, elle vous est attribuée et vous en êtes informé·e. Recours possible jusqu’au {appealUntil}.',
        '"{offer}" {year}: waitlist, place {place}. When a space frees up and you are first in line, it is attributed to you and you are told. You can appeal until {appealUntil}.',
        '«{offer}» {year}: Warteliste, Platz {place}. Wird ein Platz frei und sind Sie zuvorderst, wird er Ihnen zugeteilt und Sie werden benachrichtigt. Einsprache bis am {appealUntil} möglich.',
        '«{offer}» {year}: lista d’attesa, posizione {place}. Quando si libera un posto ed è il suo turno, le viene assegnato e ne riceve notizia. Ricorso possibile fino al {appealUntil}.',
      ),
    },
    refused: {
      subject: L('Votre place de parc : pas accordée', 'Your parking space: not attributed', 'Ihr Parkplatz: nicht bewilligt', 'Il suo posto auto: non concesso'),
      body: L(
        '« {offer} » {year} : pas accordé. La raison et les autres offres (abonnement TP, vélo, covoiturage) sont sur la demande. Recours possible jusqu’au {appealUntil}.',
        '"{offer}" {year}: not attributed. The reason and the other offers (PT subsidy, bike, carpool) are on the request. You can appeal until {appealUntil}.',
        '«{offer}» {year}: nicht bewilligt. Der Grund und die anderen Angebote (ÖV-Beitrag, Velo, Fahrgemeinschaft) stehen beim Antrag. Einsprache bis am {appealUntil} möglich.',
        '«{offer}» {year}: non concesso. Il motivo e le altre offerte (contributo TP, bici, car pooling) sono sulla richiesta. Ricorso possibile fino al {appealUntil}.',
      ),
    },
  },
};

const dateOf = (iso: string): IsoDate => iso.slice(0, 10);

/** The campaign a round starts with when the desk has set none: its own dates and the default messages. */
export function defaultCampaign(round: Pick<Round, 'id' | 'opensAt' | 'closesAt' | 'runsAt'>): RoundCampaign {
  // sim-world-1: the desk checks the simulation before it publishes, so results are promised two working
  // days after the run (run Tue 15 -> Thu 17 Dec), not on the run day.
  const results = dateOf(round.runsAt) > dateOf(round.closesAt) ? nextWorkingDay(nextWorkingDay(dateOf(round.runsAt))) : addDays(dateOf(round.closesAt), 14);
  return {
    dates: [
      { id: `${round.id}-announce`, step: 'announce', on: dateOf(round.opensAt) },
      { id: `${round.id}-close`, step: 'close', on: dateOf(round.closesAt) },
      { id: `${round.id}-results`, step: 'results', on: results },
      { id: `${round.id}-appealsClose`, step: 'appealsClose', on: addDays(results, DEFAULT_APPEAL_DAYS) },
    ],
    announce: DEFAULT_MESSAGES.announce,
    reminder: DEFAULT_MESSAGES.reminder,
    results: DEFAULT_MESSAGES.results,
    appealWithinDays: DEFAULT_APPEAL_DAYS,
  };
}

/**
 * The round's campaign, with the default messages where the desk left one out; dates in order.
 * With the offer, the appeal window is the offer's (Q3: one window, set on the offer).
 */
export function campaignOf(round: Round, offer?: Pick<Offer, 'type' | 'appeal'>): RoundCampaign {
  const base = defaultCampaign(round);
  const c = round.campaign;
  const days = offer ? appealDaysOf(offer) : undefined;
  if (!c) return days === undefined ? base : { ...base, appealWithinDays: days };
  return {
    ...c,
    dates: sortDates(c.dates),
    announce: c.announce ?? base.announce!,
    reminder: c.reminder ?? base.reminder!,
    results: { ...base.results, ...c.results },
    appealWithinDays: days ?? c.appealWithinDays ?? base.appealWithinDays!,
  };
}

/** A round as decision news reads it: a stored campaign gets the default result messages it left out. */
export function roundForNews(round: Round | undefined): Round | undefined {
  return round?.campaign ? { ...round, campaign: campaignOf(round) } : round;
}

const STEP_ORDER = Object.fromEntries(CAMPAIGN_STEPS.map((s, i) => [s, i]));
export const sortDates = (ds: CampaignDate[]) => [...ds].sort((a, b) => a.on.localeCompare(b.on) || STEP_ORDER[a.step]! - STEP_ORDER[b.step]!);

const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isLocalized = (l: unknown) => !!l && typeof l === 'object' && typeof (l as Localized).fr === 'string' && (l as Localized).fr.trim() !== '';
const isMessage = (m: unknown) => !!m && typeof m === 'object' && isLocalized((m as CampaignMessage).subject) && isLocalized((m as CampaignMessage).body);

/**
 * Why a campaign cannot be saved, or null. A step already sent keeps its date; an announce or a
 * reminder not sent yet cannot be newly dated before today (dated today, it goes out with the save).
 */
export function campaignProblem(body: unknown, current: RoundCampaign, today: IsoDate): string | null {
  const c = body as Partial<RoundCampaign> | undefined;
  if (!c || typeof c !== 'object' || !Array.isArray(c.dates)) return 'A campaign needs its dates';
  const ids = new Set<string>();
  for (const d of c.dates) {
    if (!d || !CAMPAIGN_STEPS.includes(d.step)) return `step is one of ${CAMPAIGN_STEPS.join(', ')}`;
    if (!isDate(d.on)) return 'Dates are YYYY-MM-DD';
    if (d.audience && d.audience !== 'all' && d.audience !== 'notAsked') return 'audience is all or notAsked';
    if (d.id && ids.has(d.id)) return `Two dates share the id ${d.id}`;
    if (d.id) ids.add(d.id);
    const was = d.id ? current.dates.find((x) => x.id === d.id) : undefined;
    if (was?.sentAt && (was.on !== d.on || was.step !== d.step)) return 'A step already sent keeps its date';
    if (!was?.sentAt && (d.step === 'announce' || d.step === 'reminder') && d.on < today && was?.on !== d.on) return `The ${d.step} of ${d.on} was not sent: date it today or later, or remove it`;
  }
  for (const step of ['announce', 'close', 'results'] as const) if (c.dates.filter((d) => d.step === step).length > 1) return `One ${step} date only`;
  for (const sent of current.dates.filter((d) => d.sentAt)) if (!c.dates.some((d) => d.id === sent.id)) return 'A step already sent stays in the campaign';
  for (const k of ['announce', 'reminder'] as const) if (c[k] !== undefined && !isMessage(c[k])) return `${k}: a subject and a text in French at least`;
  if (c.results !== undefined) {
    if (typeof c.results !== 'object' || !c.results) return 'results: one message per outcome';
    for (const [k, m] of Object.entries(c.results)) {
      if (!CAMPAIGN_OUTCOMES.includes(k as CampaignOutcome)) return `results: outcome is one of ${CAMPAIGN_OUTCOMES.join(', ')}`;
      if (!isMessage(m)) return `results.${k}: a subject and a text in French at least`;
    }
  }
  return null;
}

/** The campaign as saved: sent steps keep what was sent; new dates get ids. */
export function cleanCampaign(body: RoundCampaign, current: RoundCampaign, roundId: string): RoundCampaign {
  let n = 0;
  const dates = body.dates.map((d): CampaignDate => {
    const was = d.id ? current.dates.find((x) => x.id === d.id) : undefined;
    const id = d.id || `${roundId}-${d.step}-${Date.parse(`${d.on}T00:00:00Z`) / 86_400_000}-${++n}`;
    return { id, step: d.step, on: d.on, ...(d.audience ? { audience: d.audience } : d.step === 'reminder' ? { audience: 'notAsked' as const } : {}), ...(was?.sentAt ? { sentAt: was.sentAt, reached: was.reached ?? 0 } : {}) };
  });
  return {
    dates: sortDates(dates),
    ...(body.announce ? { announce: body.announce } : current.announce ? { announce: current.announce } : {}),
    ...(body.reminder ? { reminder: body.reminder } : current.reminder ? { reminder: current.reminder } : {}),
    ...(body.results || current.results ? { results: { ...current.results, ...body.results } } : {}),
    // Q3: the appeal window is the offer's; the campaign only carries it (`current` = campaignOf(round, offer)).
    ...(current.appealWithinDays !== undefined ? { appealWithinDays: current.appealWithinDays } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Who: the site's people, and who has not asked
// ---------------------------------------------------------------------------------------------

export interface CampaignData {
  employees: Employee[];
  requests: ParkingRequest[];
  grants: Grant[];
  carParks: CarPark[];
}

/** The site of a round: its own, else its first car park's. */
export function siteOfRound(round: Pick<Round, 'siteId' | 'carParkIds'>, carParks: CarPark[]): string | undefined {
  return round.siteId ?? carParks.find((c) => c.id === round.carParkIds[0])?.siteId;
}

const employedOn = (e: Employee, d: IsoDate) => !(e.employment?.to && e.employment.to < d) && !(e.employment?.from && e.employment.from > d);

/** Everyone working at the round's site when the period starts: the announce goes to them. */
export function sitePeople(round: Round, data: CampaignData): Employee[] {
  const site = siteOfRound(round, data.carParks);
  return data.employees.filter((e) => e.siteId === site && employedOn(e, round.covers.from));
}

const live = (r: ParkingRequest) => r.status !== 'cancelled' && r.status !== 'expired';

/** People who asked something since the round opened, or are in the round. */
export function askedSet(round: Round, requests: ParkingRequest[]): Set<EmployeeId> {
  // Cyprien 15 Dec: only a request for the round's offer counts (a day booking since it opened does not).
  return new Set(requests.filter((r) => live(r) && (r.roundId === round.id || (r.offerId === round.offerId && r.createdAt >= round.opensAt))).map((r) => r.employeeId));
}

/** Holders of the round's offer whose grant ends before the new period, and last waitlist, with no request since the round opened. */
export function notAskedOf(round: Round, data: CampaignData, nameOf: (e: Employee) => string = (e) => `${e.firstName} ${e.lastName}`): NotAskedSummary {
  const people = new Map(sitePeople(round, data).map((e) => [e.id, e]));
  const asked = askedSet(round, data.requests);
  const dayBefore = addDays(round.covers.from, -1);
  const parks = new Set(round.carParkIds);
  const ends = (g: Grant) => g.endedOn ?? g.to;
  const coversNext = new Set(data.grants.filter((g) => g.offerId === round.offerId && g.from <= round.covers.from && ends(g) >= round.covers.from).map((g) => g.employeeId));
  const out: NotAskedSummary['people'] = [];
  const seen = new Set<string>();
  for (const g of data.grants) {
    if (g.offerId !== round.offerId || g.crewRole === 'passenger' || seen.has(g.employeeId)) continue;
    if (g.carParkId && parks.size && !parks.has(g.carParkId)) continue;
    if (!(g.from <= dayBefore && ends(g) >= dayBefore)) continue;
    const e = people.get(g.employeeId);
    if (!e || asked.has(e.id) || coversNext.has(e.id)) continue;
    seen.add(e.id);
    out.push({ employeeId: e.id, name: nameOf(e), why: 'holder' });
  }
  for (const r of data.requests) {
    if (r.offerId !== round.offerId || r.status !== 'waitlisted' || r.roundId === round.id || seen.has(r.employeeId)) continue;
    const e = people.get(r.employeeId);
    if (!e || asked.has(e.id) || coversNext.has(e.id)) continue;
    seen.add(e.id);
    out.push({ employeeId: e.id, name: nameOf(e), why: 'waitlisted' });
  }
  out.sort((a, b) => (a.why === b.why ? a.name.localeCompare(b.name) : a.why === 'holder' ? -1 : 1));
  return { total: out.length, holdersEnding: out.filter((p) => p.why === 'holder').length, waitlisted: out.filter((p) => p.why === 'waitlisted').length, people: out };
}

/** Who a step reaches: announce = the site; a reminder = who has not asked, or everyone at the site with no request yet. */
export function audienceOf(round: Round, d: Pick<CampaignDate, 'step' | 'audience'>, data: CampaignData): EmployeeId[] {
  if (d.step === 'announce') return sitePeople(round, data).map((e) => e.id);
  if (d.step !== 'reminder') return [];
  if ((d.audience ?? 'notAsked') === 'notAsked') return notAskedOf(round, data).people.map((p) => p.employeeId);
  const asked = askedSet(round, data.requests);
  return sitePeople(round, data).filter((e) => !asked.has(e.id)).map((e) => e.id);
}

/**
 * Announce and reminder steps whose day has come and that are not sent. Only while requests are
 * open: a step dated after the close, or left unsent past it, never goes out; none once published.
 */
export function dueSteps(round: Round, today: IsoDate): CampaignDate[] {
  if (round.kind !== 'yearly' || round.status === 'published' || !round.campaign) return [];
  const closes = dateOf(round.closesAt);
  return round.campaign.dates.filter((d) => (d.step === 'announce' || d.step === 'reminder') && !d.sentAt && d.on <= today && today <= closes && d.on <= closes);
}

/** The news of an announce or a reminder for one person. */
export function campaignNews(round: Round, step: 'announce' | 'reminder', e: Pick<Employee, 'id' | 'firstName'>, offer: Offer | undefined): News {
  const c = campaignOf(round);
  const m = fillCampaign(step === 'announce' ? c.announce! : c.reminder!, (lang) => ({ firstName: e.firstName, offer: offer ? (offer.name[lang] ?? offer.name.fr) : '', year: round.covers.from.slice(0, 4), closesOn: longDate(dateOf(round.closesAt), lang) }));
  return {
    employeeId: e.id,
    kind: step === 'announce' ? 'campaign' : 'reminder',
    title: m.subject,
    body: m.body,
    roundId: round.id,
    action: { kind: 'request', label: L('Faire ma demande', 'Make my request', 'Antrag stellen', 'Fare la mia richiesta') },
  };
}

/**
 * The campaign to store on a round that has none yet (a reminder sent now, or a first save).
 * A default campaign sends nothing, so its announce dated before today never went out; stored as
 * is, it would go out with this write, weeks late (sim T-005: "Relancer 3" sent the 1 Oct
 * announce to 921 people on the closing day). It is left out. A stored campaign is kept as is.
 */
export function firstStored(round: Pick<Round, 'id' | 'campaign'>, c: RoundCampaign, today: IsoDate): RoundCampaign {
  if (round.campaign) return c;
  return { ...c, dates: c.dates.filter((d) => !(d.id === `${round.id}-announce` && !d.sentAt && d.on < today)) };
}

/** A sent step: when and how many it reached. */
export function markSent(c: RoundCampaign, dateId: string, at: string, reached: number): RoundCampaign {
  return { ...c, dates: c.dates.map((d) => (d.id === dateId ? { ...d, sentAt: at, reached } : d)) };
}

// ---------------------------------------------------------------------------------------------
// Results: previews and the view
// ---------------------------------------------------------------------------------------------

/** Who gets which outcome: the published decisions, else the round's result as simulated. */
export function outcomesOf(round: Round, requests: ParkingRequest[]): Map<CampaignOutcome, ParkingRequest[]> {
  const mine = requests.filter((r) => r.roundId === round.id);
  const out = new Map<CampaignOutcome, ParkingRequest[]>(CAMPAIGN_OUTCOMES.map((o) => [o, []]));
  if (round.status === 'published') {
    for (const r of mine) {
      const o = r.decision?.outcome;
      if (o === 'granted' || o === 'waitlisted' || o === 'refused') out.get(o)!.push(r);
    }
    // The waitlist in its order, so the preview's sample is its first place.
    out.get('waitlisted')!.sort((a, b) => (a.placement?.rank ?? 1e9) - (b.placement?.rank ?? 1e9));
    return out;
  }
  const byId = new Map(requests.map((r) => [r.id, r]));
  const res = round.result;
  if (!res) return out;
  const placed = new Set<string>();
  for (const p of res.tiers.flatMap((t) => t.placements)) {
    const r = byId.get(p.requestId);
    if (r && p.granted && !placed.has(r.id)) {
      placed.add(r.id);
      out.get('granted')!.push({ ...r, placement: p });
    }
  }
  for (const p of [...res.waitlist, ...(res.late ?? [])]) {
    const r = byId.get(p.requestId);
    if (!r || placed.has(r.id)) continue;
    placed.add(r.id);
    out.get('waitlisted')!.push({ ...r, placement: { ...p, rank: out.get('waitlisted')!.length + 1 } });
  }
  for (const r of mine) if (!placed.has(r.id) && (r.status === 'refused' || r.decision?.outcome === 'refused')) out.get('refused')!.push(r);
  return out;
}

/** One preview per outcome with a message and per language, filled for the first person given that outcome. */
export function campaignPreviews(round: Round, c: RoundCampaign, data: CampaignData, offer: Offer | undefined, langs: Lang[] = NOTIFY_LANGS): CampaignPreview[] {
  const outcomes = outcomesOf(round, data.requests);
  const byId = new Map(data.employees.map((e) => [e.id, e]));
  const until = appealDay(round, c, offer);
  const carParkNameOf = (id?: string) => (id ? (data.carParks.find((x) => x.id === id)?.name ?? '') : '');
  const out: CampaignPreview[] = [];
  for (const o of CAMPAIGN_OUTCOMES) {
    const m = c.results?.[o];
    if (!m) continue;
    const who = outcomes.get(o) ?? [];
    const sample = who[0];
    const e = sample ? byId.get(sample.employeeId) : undefined;
    for (const lang of langs) {
      const f = fillCampaign(m, (l) => ({ firstName: e?.firstName ?? 'Camille', place: sample?.placement?.rank ?? 1, appealUntil: longDate(until, l), offer: offer ? (offer.name[l] ?? offer.name.fr) : '', year: round.covers.from.slice(0, 4), carPark: carParkNameOf(sample?.placement?.carParkId ?? sample?.carParkId ?? offer?.carParkIds[0]) }));
      out.push({ outcome: o, lang, subject: f.subject[lang] ?? f.subject.fr, body: f.body[lang] ?? f.body.fr, people: who.length });
    }
  }
  return out;
}

/** Last day to appeal: the results date (or publish day) plus the window. */
function appealDay(round: Round, c: RoundCampaign, offer: Offer | undefined): IsoDate {
  const results = round.publishedAt ? dateOf(round.publishedAt) : (c.dates.find((d) => d.step === 'results')?.on ?? dateOf(round.runsAt));
  return addDays(results, offer ? appealDaysOf(offer) : (c.appealWithinDays ?? DEFAULT_APPEAL_DAYS));
}

export function campaignView(round: Round, data: CampaignData, offer: Offer | undefined, nameOf?: (e: Employee) => string): CampaignView {
  const campaign = campaignOf(round, offer);
  return { roundId: round.id, campaign, notAsked: notAskedOf(round, data, nameOf), previews: campaignPreviews(round, campaign, data, offer) };
}

/**
 * After a publish: the results step reads sent that day, with how many people got a result, and
 * the appeals close the window's days after it (the date people read in their message).
 */
export function resultsSent(c: RoundCampaign, at: string, reached: number): RoundCampaign {
  const on = dateOf(at);
  const has = c.dates.find((d) => d.step === 'results');
  let dates = has ? c.dates.map((d) => (d.step === 'results' && !d.sentAt ? { ...d, on, sentAt: at, reached } : d)) : [...c.dates, { id: `results-${on}`, step: 'results' as const, on, sentAt: at, reached }];
  if (c.appealWithinDays !== undefined) dates = dates.map((d) => (d.step === 'appealsClose' ? { ...d, on: addDays(on, c.appealWithinDays!) } : d));
  return { ...c, dates: sortDates(dates) };
}


/**
 * U8 (Q2, Cyprien 10 Dec): why the desk cannot send a reminder now, or null. Blocked once
 * requests are closed (a request then goes to the end of the waitlist; the desk moves the close
 * date first), and once a day to the people who have not asked (a second press sent it twice).
 */
export function remindProblem(round: Round, audience: 'all' | 'notAsked', today: IsoDate): { code: 'closed' | 'alreadyToday'; message: string } | null {
  const closes = dateOf(round.closesAt);
  if (today > closes)
    return { code: 'closed', message: `Requests closed on ${closes}: a request sent now goes to the end of the waitlist. Move the close date to send a reminder.` };
  // A list the desk picked (`all`, with employee ids) may differ each time: the limit is for the whole audience.
  const sent = audience === 'notAsked' && campaignOf(round).dates.find((d) => d.step === 'reminder' && d.sentAt && d.on === today && d.audience === 'notAsked');
  if (sent) return { code: 'alreadyToday', message: 'A reminder already went to the people who have not asked today: one a day' };
  return null;
}

/**
 * U8 (Q2): the campaign's close date is the round's: moving it moves when requests close (the same
 * time of day). Undefined when unchanged. A published round keeps its close.
 */
export function movedClose(round: Round, campaign: RoundCampaign): { closesAt: string } | { problem: string } | undefined {
  const close = campaign.dates.find((d) => d.step === 'close');
  if (!close || close.on === dateOf(round.closesAt)) return undefined;
  if (round.status === 'published') return { problem: 'The round is published: its close date stays' };
  if (dateOf(round.opensAt) > close.on) return { problem: `Requests open on ${dateOf(round.opensAt)}: close on that day or later` };
  return { closesAt: `${close.on}${round.closesAt.slice(10)}` };
}

/**
 * The campaign of a round with its results step on `on` (added when missing), to send with
 * PUT /api/rounds/:id/campaign. Build it from the round as it is after its dates moved (the
 * PUT /dates answer): a campaign read before carries the old close step, and saving it moved
 * the close back (Claire, 14 Dec: "requests until" did not save the first time).
 */
export function campaignWithResults(round: Round, on: string): RoundCampaign {
  const c = campaignOf(round);
  const has = c.dates.some((x) => x.step === 'results');
  const dates = has ? c.dates.map((x) => (x.step === 'results' ? { ...x, on } : x)) : [...c.dates, { id: 'results', step: 'results' as const, on }];
  return { ...c, dates };
}

/** B1 (QW4): a round's dates as a person sees them on a request: results on the campaign's results day. */
export function roundDatesOf(round: Round): RoundDatesView {
  const results = campaignOf(round).dates.find((d) => d.step === 'results')?.on ?? dateOf(round.runsAt);
  return { id: round.id, name: round.name, status: round.status, opensAt: round.opensAt, closesAt: round.closesAt, runsAt: round.runsAt, resultsOn: results };
}

/**
 * B1 (QW4): the Today card of a person's open yearly request (the newest one), or undefined.
 * Waiting for its round, waiting for a round to exist, late, or on the waitlist (with its place).
 */
export function yearlyAskOf(
  requests: readonly ParkingRequest[],
  offers: readonly Pick<Offer, 'id' | 'name' | 'type' | 'process'>[],
  rounds: readonly Round[],
  /** R6 (N-14, N-15): the demo day, to say when results are late or the period started undecided. */
  today?: IsoDate,
  /** R6 (N-15): last year's permit carried over day by day while the round is not published. */
  carried?: { carParkName: string } | null,
): YearlyAsk | undefined {
  const byId = new Map(offers.map((o) => [o.id, o]));
  const open = requests
    .filter((r) => byId.get(r.offerId)?.process === 'tieredRound' && byId.get(r.offerId)?.type !== 'occasional' && !r.dates?.length && (r.status === 'submitted' || r.status === 'needsCheck' || r.status === 'waitlisted'))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!open) return undefined;
  const o = byId.get(open.offerId)!;
  const round = open.roundId ? rounds.find((x) => x.id === open.roundId) : undefined;
  const base = { requestId: open.id, offer: { id: o.id, name: o.name }, ...(round ? { round: roundDatesOf(round) } : {}) };
  if (open.status === 'waitlisted') return { ...base, state: 'waitlisted', ...(open.placement && !open.placement.granted ? { position: open.placement.rank } : {}) };
  if (!round) return { ...base, state: 'noRound' };
  // R6 (N-15): a proof still to check after the round published: the round left the request out.
  if (round.status === 'published') return { ...base, state: 'proofWait' };
  // R6 (N-15): the period started and the round is still not published.
  if (today && today >= round.covers.from) return { ...base, state: 'notDecided', year: round.covers.from.slice(0, 4), ...(carried ? { carried } : {}) };
  // R6 (N-14): past the results day the date is not repeated: the results are late.
  if (today && today > roundDatesOf(round).resultsOn) return { ...base, state: 'resultsLate' };
  if (open.late || Date.parse(open.createdAt) > Date.parse(round.closesAt)) return { ...base, state: 'late' };
  return { ...base, state: 'round' };
}

/**
 * B1 (QW4): the first-days card of a new joiner: from two weeks before their first day to two
 * weeks after it, while they have no space of their own. Names the day offer to book on those
 * days and their yearly request, if any.
 */
export function firstDaysOf(x: {
  employment?: { from?: IsoDate } | undefined;
  today: IsoDate;
  hasSpace: boolean;
  dayOffer?: Pick<Offer, 'id' | 'name' | 'process' | 'price'>;
  yearlyRequestId?: string;
}): FirstDays | undefined {
  const from = x.employment?.from;
  if (!from || x.hasSpace) return undefined;
  if (from < addDays(x.today, -14) || from > addDays(x.today, 14)) return undefined;
  const o = x.dayOffer;
  return {
    from,
    ...(o ? { dayOffer: { id: o.id, name: o.name, priceChf: o.price?.chf ?? null, firstCome: o.process !== 'tieredRound' } } : {}),
    ...(x.yearlyRequestId ? { yearlyRequestId: x.yearlyRequestId } : {}),
  };
}
