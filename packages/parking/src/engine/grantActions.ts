/**
 * Grant terms and grant actions (P3, mockup M4). Pure: the API (`routes/grants.ts`, the desk's
 * decide) and the fixture API both call these, then save what comes back and hand freed spaces to
 * the waitlist with their own `promote`.
 *
 * - Terms when granting: car park, pool and space (a pinned one, else the first free named space
 *   that fits, K1 style), from, until, review date and a condition (a document by a date, and what
 *   happens if it never comes).
 * - Actions on a running grant, each from a date: change vehicle (the gate list reads `plateOn`),
 *   move (the grant ends the day before and a new grant runs at the new car park), suspend and
 *   resume (no fee, the space goes to the occasional pool: occupancy and the ledger read
 *   `suspendedOn`), end early (the fee is prorated, the space goes to the waitlist), review date,
 *   condition met, terms (until, review, condition).
 * - Every action adds a `GrantChange`; its text and the effects are `TextRef`s whose words are
 *   `GRANT_WORDS` below (four languages), so the desk, the person page and the employee read the
 *   same sentence (`grantText`).
 */
import { fmtChf, fmtDate } from '../format.js';
import type { CarParkId, DocumentKind, Grant, ParkingRequest, GrantActionKind, GrantChange, GrantCondition, GrantSuspension, IsoDate, IsoDateTime, Lang, Localized, PoolId, SpaceFeature, SpacePool, TextRef } from '../types.js';
import type { GrantActionBody, GrantPreview, GrantTerms } from '../contract/daily.js';
import { isPermit } from './common.js';
import { addDays, daysInMonth, firstOfMonth, monthOf, overlapDays } from './dates.js';
import { featuresOf, legacyFeatureOf, slotsOf } from './spaces.js';
import { LANGS, type Full } from './text.js';

// --- reading a grant on a date --------------------------------------------------------------------

/** The suspension a grant is in on a date, if any (last days inclusive). */
export function suspensionOn(g: Pick<Grant, 'suspensions'>, d: IsoDate): GrantSuspension | undefined {
  return (g.suspensions ?? []).find((s) => s.from <= d && d <= s.to);
}

/** The grant is suspended that day: no fee, nobody at the gate, the space in the occasional pool. */
export function suspendedOn(g: Pick<Grant, 'suspensions'>, d: IsoDate): boolean {
  return !!suspensionOn(g, d);
}

/** Days of [from, to] the grant is suspended. */
export function suspendedDays(g: Pick<Grant, 'suspensions'>, from: IsoDate, to: IsoDate): number {
  return (g.suspensions ?? []).reduce((n, s) => n + overlapDays(s.from, s.to, from, to), 0);
}

/** The plate the gate list shows for a grant on a date: a vehicle change counts from its date. Undefined = the person's own. */
export function plateOn(g: Pick<Grant, 'plate' | 'changes'>, d: IsoDate): string | undefined {
  let plate = g.plate;
  for (const c of [...(g.changes ?? [])].reverse()) {
    if (c.action !== 'changeVehicle' || d >= c.from) continue;
    const before = c.before?.plate;
    plate = typeof before === 'string' && before ? before : undefined;
  }
  return plate;
}

/** The last day the grant runs (an early end, else its planned end). */
export const grantLastDay = (g: Pick<Grant, 'to' | 'endedOn'>): IsoDate => g.endedOn ?? g.to;

/** What the desk can still change on a grant (M4's actions). */
export function grantActionsOf(g: Grant, today: IsoDate): GrantActionKind[] {
  // Days, visitor and quota grants change through their days and their request, not these actions.
  if (g.kind === 'days' || g.kind === 'visitor' || g.kind === 'quota') return [];
  const end = grantLastDay(g);
  if (end < today || end < g.from) return [];
  const out: GrantActionKind[] = [];
  const passenger = g.crewRole === 'passenger';
  if (isPermit(g)) out.push('changeVehicle', 'move');
  if (!passenger) out.push('suspend');
  if ((g.suspensions ?? []).some((s) => s.to >= today)) out.push('resume');
  out.push('end', 'review', 'terms');
  if (g.condition && !g.condition.metAt) out.push('conditionMet');
  return out;
}

/**
 * U2: the grants that carry this one on without a gap (next year's permit or subsidy of the same
 * person and offer, starting the day after it ends), in order. Suspend and end run over them.
 */
export function renewalsOf(g: Grant, grants: Grant[]): Grant[] {
  const out: Grant[] = [];
  let cur = g;
  for (;;) {
    const after = addDays(grantLastDay(cur), 1);
    const next = grants.find((x) => x.id !== cur.id && x.employeeId === g.employeeId && x.offerId === g.offerId && x.kind === g.kind && (x.crewRole ?? null) === (g.crewRole ?? null) && x.from === after && grantLastDay(x) >= x.from);
    if (!next || next.id === g.id || out.some((x) => x.id === next.id)) return out;
    out.push(next);
    cur = next;
  }
}

/**
 * B5 (Y5): a new grant carries a long leave that ran past the person's previous grant of the same
 * kind (`GrantSuspension.carriesTo`): the days of the leave that fall in it are suspended too.
 * The grant unchanged when nothing carries.
 */
export function carrySuspensions(g: Grant, grants: Grant[]): Grant {
  const carried: GrantSuspension[] = [];
  for (const p of grants) {
    if (p.id === g.id || p.employeeId !== g.employeeId || p.kind !== g.kind || (p.crewRole ?? null) !== (g.crewRole ?? null) || grantLastDay(p) >= g.from) continue;
    for (const s of p.suspensions ?? []) {
      if (!s.carriesTo || s.carriesTo < g.from) continue;
      const end = grantLastDay(g);
      const from = s.from > g.from ? s.from : g.from;
      if (from > end) continue;
      if ((g.suspensions ?? []).some((x) => x.from <= s.carriesTo! && from <= x.to)) continue;
      carried.push({ from, to: s.carriesTo < end ? s.carriesTo : end, reason: s.reason, at: s.at, by: s.by, ...(s.carriesTo > end ? { carriesTo: s.carriesTo } : {}), ...(s.requestId ? { requestId: s.requestId } : {}) });
    }
  }
  if (!carried.length) return g;
  return { ...g, suspensions: [...(g.suspensions ?? []), ...carried].sort((x, y) => x.from.localeCompare(y.from)) };
}

/** The last day of a grant and its renewals. */
export const chainLastDay = (g: Grant, renewals: Grant[]): IsoDate => grantLastDay(renewals.at(-1) ?? g);

/** U2: a date an action asks for, first and last day allowed (the desk's date fields show it before Check). */
export interface DateRange {
  min: IsoDate;
  max?: IsoDate;
}

/**
 * U2: the dates each action accepts on a grant (`from` for vehicle, move, suspend and resume; the
 * suspension's last day `to`; the last day of an early end; the review date; the terms' new end).
 * The same bounds `grantActionProblem` checks.
 */
export function grantDateRanges(g: Grant, today: IsoDate, grants: Grant[] = []): Partial<Record<GrantActionKind | 'suspendTo', DateRange>> {
  const end = grantLastDay(g);
  const chainEnd = chainLastDay(g, renewalsOf(g, grants));
  const start = g.from > today ? g.from : today;
  const out: Partial<Record<GrantActionKind | 'suspendTo', DateRange>> = {};
  for (const a of grantActionsOf(g, today)) {
    if (a === 'changeVehicle' || a === 'move') out[a] = { min: today, max: end };
    else if (a === 'suspend') {
      out.suspend = { min: today, max: end };
      // B5 (Y5): a long leave may run past the last grant held (maternity leave over New Year): the
      // next grant carries the rest (`carrySuspensions`). Two years at most.
      out.suspendTo = { min: start, max: addDays(start, 730) > chainEnd ? addDays(start, 730) : chainEnd };
    } else if (a === 'resume') out.resume = { min: today, max: (g.suspensions ?? []).reduce((m, s) => (s.to > m ? s.to : m), today) };
    else if (a === 'end') out.end = { min: addDays(today, -1), max: addDays(chainEnd, -1) };
    else if (a === 'review') out.review = { min: today, max: end };
    else if (a === 'terms') out.terms = { min: addDays(today, -1) > addDays(g.from, -1) ? addDays(today, -1) : addDays(g.from, -1) };
  }
  return out;
}

// --- words ---------------------------------------------------------------------------------------

const DOCS: Record<DocumentKind, Full> = {
  disabilityCard: { fr: 'la carte de handicap', en: 'the disability card', de: 'den Behindertenausweis', it: 'la tessera di disabilità' },
  ptReceipt: { fr: 'la quittance d’abonnement', en: 'the PT pass receipt', de: 'die ÖV-Abo-Quittung', it: 'la ricevuta dell’abbonamento' },
  bikeInvoice: { fr: 'la facture du vélo', en: 'the bike invoice', de: 'die Velorechnung', it: 'la fattura della bici' },
  shiftSchedule: { fr: 'le planning des horaires', en: 'the shift schedule', de: 'den Schichtplan', it: 'il piano dei turni' },
  medicalCertificate: { fr: 'le certificat médical', en: 'the medical certificate', de: 'das Arztzeugnis', it: 'il certificato medico' },
  other: { fr: 'le document demandé', en: 'the document asked for', de: 'das verlangte Dokument', it: 'il documento richiesto' },
};

/**
 * Words of the P3 texts, `{name}` placeholders. Date params (`from`, `to`, `lastDay`, `by`,
 * `reviewOn`, `endOn`, `back`) are written as dates, `*Chf` params as amounts, `document` as the
 * document's name, `where` is a car park name (with its space).
 */
export const GRANT_WORDS: Record<string, Full> = {
  // Changes (person page history, the employee's card)
  'grant.change.changeVehicle': { fr: 'Véhicule {plate} dès le {from}.', en: 'Vehicle {plate} from {from}.', de: 'Fahrzeug {plate} ab {from}.', it: 'Veicolo {plate} dal {from}.' },
  'grant.change.move': { fr: 'Déplacé vers {where} dès le {from}.', en: 'Moved to {where} from {from}.', de: 'Verschoben nach {where} ab {from}.', it: 'Spostato a {where} dal {from}.' },
  'grant.change.suspend': { fr: 'Suspendu du {from} au {to} ({reason}).', en: 'Suspended {from} to {to} ({reason}).', de: 'Ausgesetzt vom {from} bis {to} ({reason}).', it: 'Sospeso dal {from} al {to} ({reason}).' },
  'grant.change.resume': { fr: 'Reprise dès le {from}.', en: 'Back from {from}.', de: 'Wieder ab {from}.', it: 'Ripresa dal {from}.' },
  'grant.change.end': { fr: 'Se termine le {lastDay} ({reason}).', en: 'Ends on {lastDay} ({reason}).', de: 'Endet am {lastDay} ({reason}).', it: 'Termina il {lastDay} ({reason}).' },
  'grant.change.endReverted': { fr: 'Fin annulée après recours : court jusqu’au {to}.', en: 'End cancelled on appeal: runs to {to}.', de: 'Ende nach Einsprache aufgehoben: läuft bis {to}.', it: 'Fine annullata dopo ricorso: vale fino al {to}.' },
  'grant.change.review': { fr: 'Réexamen le {reviewOn}.', en: 'Review on {reviewOn}.', de: 'Überprüfung am {reviewOn}.', it: 'Riesame il {reviewOn}.' },
  'grant.change.reviewOff': { fr: 'Plus de date de réexamen.', en: 'No review date any more.', de: 'Kein Überprüfungsdatum mehr.', it: 'Nessuna data di riesame.' },
  'grant.change.conditionMet': { fr: 'Document reçu : {document}.', en: 'Document received: {document}.', de: 'Dokument erhalten: {document}.', it: 'Documento ricevuto: {document}.' },
  'grant.change.terms': { fr: 'Conditions modifiées : jusqu’au {to}.', en: 'Terms changed: until {to}.', de: 'Bedingungen geändert: bis {to}.', it: 'Condizioni modificate: fino al {to}.' },
  'grant.change.amount': { fr: 'Montant fixé à {afterChf} d’après la quittance vérifiée.', en: 'Amount set to {afterChf} from the checked receipt.', de: 'Betrag auf {afterChf} festgelegt (geprüfte Quittung).', it: 'Importo fissato a {afterChf} in base alla ricevuta verificata.' },
  'grant.change.extended': { fr: 'Prolongé jusqu’au {to} (nouveau certificat).', en: 'Extended to {to} (new certificate).', de: 'Verlängert bis {to} (neues Zeugnis).', it: 'Prorogato fino al {to} (nuovo certificato).' },
  'grant.change.granted': { fr: 'Attribué : {where}, du {from} au {to}.', en: 'Granted: {where}, {from} to {to}.', de: 'Zugeteilt: {where}, {from} bis {to}.', it: 'Assegnato: {where}, dal {from} al {to}.' },
  // Effects (what the desk reads before and after)
  'grant.effect.gate': { fr: 'La liste de l’entrée affiche {plate} dès le {from}.', en: 'The gate list shows {plate} from {from}.', de: 'Die Einfahrtsliste zeigt {plate} ab {from}.', it: 'La lista dell’ingresso mostra {plate} dal {from}.' },
  'grant.effect.priceChange': { fr: 'Tarif {beforeChf} → {afterChf} dès le {from}.', en: 'Fee {beforeChf} → {afterChf} from {from}.', de: 'Gebühr {beforeChf} → {afterChf} ab {from}.', it: 'Tariffa {beforeChf} → {afterChf} dal {from}.' },
  'grant.effect.priceSame': { fr: 'Même tarif ({afterChf}).', en: 'Same fee ({afterChf}).', de: 'Gleiche Gebühr ({afterChf}).', it: 'Stessa tariffa ({afterChf}).' },
  'grant.effect.noFee': { fr: 'Pas de tarif du {from} au {to} ({days} jours) ; la place est gardée.', en: 'No fee {from} to {to} ({days} days); the place is kept.', de: 'Keine Gebühr vom {from} bis {to} ({days} Tage); der Platz bleibt.', it: 'Nessuna tariffa dal {from} al {to} ({days} giorni); il posto resta.' },
  'grant.effect.noSubsidy': { fr: 'Pas de subvention du {from} au {to} ({days} jours).', en: 'No subsidy {from} to {to} ({days} days).', de: 'Kein Beitrag vom {from} bis {to} ({days} Tage).', it: 'Nessun sussidio dal {from} al {to} ({days} giorni).' },
  'grant.effect.occasional': { fr: 'La place va aux réservations occasionnelles pour ces dates.', en: 'The space goes to occasional bookings for those dates.', de: 'Der Platz geht für diese Tage an Gelegenheitsbuchungen.', it: 'Il posto va alle prenotazioni occasionali per quelle date.' },
  'grant.effect.feeFrom': { fr: 'Le tarif reprend dès le {from}.', en: 'The fee runs again from {from}.', de: 'Die Gebühr läuft wieder ab {from}.', it: 'La tariffa riprende dal {from}.' },
  'grant.effect.prorated': { fr: 'Tarif au prorata : {days} jours sur {of} en {month}.', en: 'Fee prorated: {days} of {of} days in {month}.', de: 'Gebühr anteilig: {days} von {of} Tagen im {month}.', it: 'Tariffa pro rata: {days} giorni su {of} in {month}.' },
  'grant.effect.subsidyEnds': { fr: 'La subvention s’arrête après le {lastDay}.', en: 'The subsidy stops after {lastDay}.', de: 'Der Beitrag endet nach dem {lastDay}.', it: 'Il sussidio termina dopo il {lastDay}.' },
  'grant.effect.waitlist': { fr: 'La place va au premier de la liste d’attente dès le {from}.', en: 'The space goes to the first on the waitlist from {from}.', de: 'Der Platz geht ab {from} an die erste Person der Warteliste.', it: 'Il posto va al primo in lista d’attesa dal {from}.' },
  'grant.effect.review': { fr: 'Arrive dans la boîte « à échéance » le {reviewOn}.', en: 'Comes up in the inbox as due on {reviewOn}.', de: 'Erscheint am {reviewOn} als fällig im Eingang.', it: 'Compare in arrivo come in scadenza il {reviewOn}.' },
  'grant.effect.until': { fr: 'Se termine d’elle-même le {to}.', en: 'Ends by itself on {to}.', de: 'Endet von selbst am {to}.', it: 'Termina da sé il {to}.' },
  'grant.effect.condition': { fr: 'Demande {document} d’ici le {by} (message à la personne).', en: 'Asks for {document} by {by} (a message to the person).', de: 'Verlangt {document} bis {by} (Nachricht an die Person).', it: 'Chiede {document} entro il {by} (messaggio alla persona).' },
  'grant.effect.conditionEnd': { fr: 'Sans document, la place se termine le {endOn}.', en: 'Without it, the grant ends on {endOn}.', de: 'Ohne Dokument endet die Zuteilung am {endOn}.', it: 'Senza documento, l’assegnazione termina il {endOn}.' },
  'grant.effect.priceOf': { fr: 'Tarif {afterChf} (selon l’offre).', en: 'Fee {afterChf} (from the offer).', de: 'Gebühr {afterChf} (gemäss Angebot).', it: 'Tariffa {afterChf} (secondo l’offerta).' },
  'grant.effect.space': { fr: 'Place {space} attribuée.', en: 'Space {space} given.', de: 'Platz {space} zugeteilt.', it: 'Posto {space} assegnato.' },
  'grant.effect.carriesOn': { fr: 'Le reste du congé, du {from} au {to}, suspend aussi l’abonnement suivant dès qu’il est accordé.', en: 'The rest of the leave, {from} to {to}, also suspends the next permit as soon as it is granted.', de: 'Der Rest des Urlaubs, vom {from} bis {to}, setzt auch die nächste Zuteilung aus, sobald sie bewilligt ist.', it: 'Il resto del congedo, dal {from} al {to}, sospende anche il permesso successivo appena concesso.' },
  'grant.news.renewal': { fr: 'Aussi du {from} au {to} sur votre abonnement suivant.', en: 'Also from {from} to {to} on your next permit.', de: 'Auch vom {from} bis {to} auf Ihrer nächsten Bewilligung.', it: 'Anche dal {from} al {to} sul suo permesso successivo.' },
  'grant.news.carriesOn': { fr: 'Aussi du {from} au {to} sur votre abonnement suivant, dès qu’il est accordé.', en: 'Also from {from} to {to} on your next permit, once it is granted.', de: 'Auch vom {from} bis {to} auf Ihrer nächsten Bewilligung, sobald sie bewilligt ist.', it: 'Anche dal {from} al {to} sul suo permesso successivo, appena concesso.' },
  'grant.effect.renewalSuspended': { fr: 'Aussi suspendu sur la suite du {from} au {to}.', en: 'Also suspended on the renewal, {from} to {to}.', de: 'Auch auf der Verlängerung ausgesetzt, {from} bis {to}.', it: 'Sospeso anche sul rinnovo, dal {from} al {to}.' },
  'grant.effect.renewalEnds': { fr: 'La suite ({from} au {to}) se termine le {lastDay}.', en: 'The renewal ({from} to {to}) ends on {lastDay}.', de: 'Die Verlängerung ({from} bis {to}) endet am {lastDay}.', it: 'Il rinnovo (dal {from} al {to}) termina il {lastDay}.' },
  'grant.effect.renewalNeverRuns': { fr: 'La suite ({from} au {to}) ne commence pas.', en: 'The renewal ({from} to {to}) does not start.', de: 'Die Verlängerung ({from} bis {to}) beginnt nicht.', it: 'Il rinnovo (dal {from} al {to}) non inizia.' },
  'grant.effect.anySpace': { fr: 'Place selon les règles du parking.', en: 'A space by the car park’s rules.', de: 'Platz nach den Regeln des Parkings.', it: 'Posto secondo le regole del parcheggio.' },
};

const DATE_PARAMS = new Set(['from', 'to', 'lastDay', 'by', 'reviewOn', 'endOn', 'back']);
const MONTHS: Record<Lang, string> = { fr: 'fr-CH', en: 'en-CH', de: 'de-CH', it: 'it-CH' };

function param(name: string, v: string | number, lang: Lang, today: IsoDate): string {
  if (DATE_PARAMS.has(name) && typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) return fmtDate(v, lang, { weekday: 'short', today });
  if (name.endsWith('Chf') && typeof v === 'number') return fmtChf(v);
  if (name === 'document' && typeof v === 'string' && v in DOCS) return DOCS[v as DocumentKind][lang];
  if (name === 'month' && typeof v === 'string' && /^\d{4}-\d\d$/.test(v)) return new Date(`${v}-15T12:00:00Z`).toLocaleDateString(MONTHS[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return String(v);
}

/** A P3 `TextRef` in the four languages (unknown keys keep their fallback). `today` decides when a date shows its year. */
export function grantText(ref: TextRef, today: IsoDate): Full {
  const words = GRANT_WORDS[ref.key];
  const out = {} as Full;
  for (const lang of LANGS) {
    const tpl = words?.[lang] ?? ref.fallback ?? ref.key;
    // An abbreviated month ends with a dot ("déc."): no double dot at the end of a sentence.
    out[lang] = tpl.replace(/\{(\w+)\}/g, (_, k: string) => (ref.params && k in ref.params ? param(k, ref.params[k]!, lang, today) : `{${k}}`)).replace(/\.\./g, '.');
  }
  return out;
}

const ref = (key: string, params: Record<string, string | number> = {}): TextRef => {
  const words = GRANT_WORDS[key];
  const fallback = words ? words.en.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`)) : key;
  return { key, params, fallback };
};

/** "HQ garage, 12" */
export const whereText = (carParkName: string, space?: string) => (space ? `${carParkName}, ${space}` : carParkName);

// --- terms when granting -------------------------------------------------------------------------

export interface TermsEnv {
  today: IsoDate;
  now: IsoDateTime;
  /** Car parks the desk may pick (the company's), with names. */
  carParks: { id: CarParkId; name: string }[];
  pools: SpacePool[];
  /** Every grant (to keep a pinned space for one person). */
  grants: Grant[];
  /** The offer's price at a car park (the request's offer version), for the preview. */
  priceFor(carParkId: CarParkId | undefined): number | undefined;
}

/** Why the terms cannot be used, or null. */
export function termsProblem(t: GrantTerms | undefined, base: { from: IsoDate; to: IsoDate; carParkId?: CarParkId; employeeId: string; id?: string }, env: TermsEnv): string | null {
  if (!t) return null;
  const from = t.from ?? base.from;
  const to = t.to ?? base.to;
  if (t.from && t.from < env.today) return 'terms.from cannot be before today';
  if (to < from) return 'terms.to is before terms.from';
  if (t.subsidyChf !== undefined && !(Number.isFinite(t.subsidyChf) && t.subsidyChf >= 0)) return 'terms.subsidyChf must be a positive amount';
  if (t.carParkId && !env.carParks.some((c) => c.id === t.carParkId)) return `No car park ${t.carParkId}`;
  const cp = t.carParkId ?? base.carParkId;
  if (t.poolId && !env.pools.some((p) => p.id === t.poolId && (!cp || p.carParkId === cp))) return `No pool ${t.poolId} at ${cp}`;
  if (t.space) {
    const pool = poolFor(env.pools, cp, t.poolId, t.space);
    if (!pool) return `No space ${t.space} at ${cp}`;
    const holder = env.grants.find((g) => g.employeeId !== base.employeeId && g.id !== base.id && g.poolId === pool.id && g.space === t.space && g.from <= to && grantLastDay(g) >= from && isPermit(g));
    if (holder) return `Space ${t.space} is held by someone else over those dates`;
  }
  if (t.reviewOn && (t.reviewOn < env.today || t.reviewOn > to)) return 'terms.reviewOn must fall between today and the end';
  const c = t.condition;
  if (c) {
    if (!c.by || c.by < env.today) return 'terms.condition.by must be today or later';
    if (!['remind', 'remindThenEnd', 'askDesk'].includes(c.ifMissing)) return 'terms.condition.ifMissing is remind, remindThenEnd or askDesk';
    if (c.ifMissing === 'remindThenEnd' && (!c.endOn || c.endOn < c.by)) return 'terms.condition.endOn must be on or after the deadline';
  }
  return null;
}

/** The pool a grant goes in at a car park: the one asked, the one naming the space, else the same category as before, else yearly. */
export function poolFor(pools: SpacePool[], carParkId: CarParkId | undefined, poolId?: PoolId, space?: string, category?: SpacePool['category']): SpacePool | undefined {
  const here = pools.filter((p) => p.carParkId === carParkId);
  if (poolId) return here.find((p) => p.id === poolId);
  if (space) return here.find((p) => p.namedSpaces?.includes(space));
  return (category ? here.find((p) => p.category === category) : undefined) ?? here.find((p) => p.category === 'yearly') ?? here[0];
}

/** The first named space of the pool free over [from, to] (accessible ones only for who needs them). */
export function pickSpace(pool: SpacePool, grants: Grant[], from: IsoDate, to: IsoDate, needsAccessible = false, except?: string): string | undefined {
  const taken = new Set(grants.filter((g) => g.id !== except && g.poolId === pool.id && g.space && g.from <= to && grantLastDay(g) >= from && isPermit(g)).map((g) => `${pool.id}|${g.space}`));
  const free = slotsOf(pool, taken).filter((s) => s.space);
  const fit = needsAccessible ? free.find((s) => s.features.includes('accessible')) : free.find((s) => !s.keptFor);
  return (fit ?? free[0])?.space;
}

/** The features of a pool's space: the named space's, else accessible when the person needs it and the pool has accessible spaces. */
function spaceFeatures(pool: SpacePool, space: string | undefined, needsAccessible = false): SpaceFeature[] {
  if (legacyFeatureOf(pool)) return [];
  const named = space ? slotsOf(pool).find((s) => s.space === space) : undefined;
  if (named) return named.features.filter((f) => f === 'accessible' || f === 'ev');
  return needsAccessible && featuresOf(pool).some((f) => f.feature === 'accessible' && f.spaces > 0) ? ['accessible'] : [];
}

/**
 * A grant with the desk's terms: where (car park, pool, space), the dates, the review date and the
 * condition. The price follows the car park (the offer's price there).
 */
export function withTerms(g: Grant, t: GrantTerms | undefined, env: TermsEnv, opts: { needsAccessible?: boolean; by?: string; messageId?: string } = {}): Grant {
  if (!t) return g;
  const permit = isPermit(g);
  const from = t.from ?? g.from;
  const to = t.to ?? g.to;
  let next: Grant = { ...g, from, to };
  if (permit) {
    const cp = t.carParkId ?? g.carParkId;
    const movedCp = cp !== g.carParkId;
    const before = env.pools.find((p) => p.id === g.poolId);
    // Who needs an accessible space goes in the car park's reduced-mobility pool when it has one.
    const rm = opts.needsAccessible ? env.pools.find((p) => p.carParkId === cp && p.category === 'reducedMobility')?.id : undefined;
    const pool = poolFor(env.pools, cp, t.poolId ?? rm ?? (movedCp ? undefined : g.poolId), t.space, before?.category);
    const space = t.space ?? (pool ? pickSpace(pool, env.grants, from, to, opts.needsAccessible, g.id) : undefined);
    const price = movedCp || g.priceChf === undefined ? env.priceFor(cp) : g.priceChf;
    // What the space is (10 Dec: accessible spaces are a feature of the yearly pool, no pool of their own).
    const same = pool?.id === g.poolId && space === g.space;
    const features = same && g.features ? g.features : pool ? spaceFeatures(pool, space, opts.needsAccessible) : [];
    const { space: _s, poolId: _p, priceChf: _c, features: _f, ...rest } = next;
    next = { ...rest, ...(cp ? { carParkId: cp } : {}), ...(pool ? { poolId: pool.id } : {}), ...(space ? { space } : {}), ...(features.length ? { features } : {}), ...(price !== undefined ? { priceChf: price } : {}) };
  }
  if (!permit && t.subsidyChf !== undefined && t.subsidyChf >= 0) next.subsidyChf = t.subsidyChf;
  if (t.reviewOn) next.reviewOn = t.reviewOn;
  if (t.condition) next.condition = { ...t.condition, ...(t.condition.ifMissing !== 'remindThenEnd' ? { endOn: undefined } : {}), ...(opts.messageId ? { messageId: opts.messageId } : {}) } as GrantCondition;
  if (next.condition && next.condition.endOn === undefined) delete next.condition.endOn;
  return next;
}

/**
 * What the person reads when granted with terms (M4): "You have a space in the HQ garage, 12, from
 * Mon 14 Dec to Fri 22 Jan 2027. Please send the medical certificate by Fri 18 Dec."
 */
export function termsSentence(g: Grant, carParkName: string | undefined, offerName: Localized, today: IsoDate): Full {
  const d = (x: IsoDate, lang: Lang) => fmtDate(x, lang, { weekday: 'short', today });
  const where = carParkName ? whereText(carParkName, g.space) : undefined;
  const c = g.condition && !g.condition.metAt ? g.condition : undefined;
  const out = {} as Full;
  for (const lang of LANGS) {
    const amount = !isPermit(g) && g.subsidyChf ? ` (${fmtChf(g.subsidyChf)})` : '';
    const name = `${offerName[lang] ?? offerName.fr ?? ''}${amount}`;
    const head = isPermit(g) && where
      ? { fr: `Vous avez une place au ${where}, du ${d(g.from, lang)} au ${d(g.to, lang)}.`, en: `You have a space in the ${where}, from ${d(g.from, lang)} to ${d(g.to, lang)}.`, de: `Sie haben einen Platz im ${where}, vom ${d(g.from, lang)} bis ${d(g.to, lang)}.`, it: `Ha un posto nel ${where}, dal ${d(g.from, lang)} al ${d(g.to, lang)}.` }[lang]
      : { fr: `${name} vous est attribué du ${d(g.from, lang)} au ${d(g.to, lang)}.`, en: `${name} is yours from ${d(g.from, lang)} to ${d(g.to, lang)}.`, de: `${name} gehört Ihnen vom ${d(g.from, lang)} bis ${d(g.to, lang)}.`, it: `${name} le è assegnato dal ${d(g.from, lang)} al ${d(g.to, lang)}.` }[lang];
    const { ask, end } = c ? askParts(c, lang, today) : { ask: '', end: '' };
    out[lang] = `${head}${ask}${end}`.replace(/\.\./g, '.');
  }
  return out;
}

/** " Please send X by date." and " Without it, the space ends on date." in one language. */
function askParts(c: GrantCondition, lang: Lang, today: IsoDate): { ask: string; end: string } {
  const d = (x: IsoDate) => fmtDate(x, lang, { weekday: 'short', today });
  const doc = c.text?.trim() ? c.text.trim() : DOCS[c.document][lang];
  const ask = { fr: ` Merci d’envoyer ${doc} d’ici le ${d(c.by)}.`, en: ` Please send ${doc} by ${d(c.by)}.`, de: ` Bitte senden Sie ${doc} bis ${d(c.by)}.`, it: ` La preghiamo di inviare ${doc} entro il ${d(c.by)}.` }[lang];
  const end =
    c.ifMissing === 'remindThenEnd' && c.endOn
      ? { fr: ` Sans ce document, la place se termine le ${d(c.endOn)}.`, en: ` Without it, the space ends on ${d(c.endOn)}.`, de: ` Ohne dieses Dokument endet der Platz am ${d(c.endOn)}.`, it: ` Senza questo documento, il posto termina il ${d(c.endOn)}.` }[lang]
      : // U5: the person always reads what happens if the document does not come.
        c.ifMissing === 'askDesk'
        ? { fr: ' Sans ce document, le bureau de la mobilité réexamine votre place.', en: ' Without it, the mobility desk looks at your space again.', de: ' Ohne dieses Dokument prüft das Mobilitätsbüro Ihren Platz erneut.', it: ' Senza questo documento, l’ufficio mobilità riesamina il suo posto.' }[lang]
        : { fr: ' Sans ce document, vous recevez un rappel ; la place reste.', en: ' Without it, you get a reminder; the space stays.', de: ' Ohne dieses Dokument erhalten Sie eine Erinnerung; der Platz bleibt.', it: ' Senza questo documento, riceve un promemoria; il posto resta.' }[lang];
  return { ask, end };
}

/** The effects the desk reads under the preview of a grant with terms. */
export function termsEffects(g: Grant, t: GrantTerms | undefined): TextRef[] {
  const out: TextRef[] = [];
  if (isPermit(g)) {
    if (g.priceChf !== undefined) out.push(ref('grant.effect.priceOf', { afterChf: g.priceChf }));
    out.push(g.space ? ref('grant.effect.space', { space: g.space }) : ref('grant.effect.anySpace'));
  }
  if (t?.to) out.push(ref('grant.effect.until', { to: g.to }));
  if (g.reviewOn) out.push(ref('grant.effect.review', { reviewOn: g.reviewOn }));
  if (g.condition) {
    out.push(ref('grant.effect.condition', { document: g.condition.text?.trim() || g.condition.document, by: g.condition.by }));
    if (g.condition.ifMissing === 'remindThenEnd' && g.condition.endOn) out.push(ref('grant.effect.conditionEnd', { endOn: g.condition.endOn }));
  }
  return out;
}

/** The change line written when a grant is made with terms (the first line of its history). */
export function grantedChange(g: Grant, by: string, now: IsoDateTime, carParkName: string | undefined): GrantChange {
  return { at: now, by, action: 'terms', from: g.from, text: ref('grant.change.granted', { where: carParkName ? whereText(carParkName, g.space) : g.offerId, from: g.from, to: g.to }) };
}

// --- actions on a grant ---------------------------------------------------------------------------

export interface ActionEnv extends TermsEnv {
  by: string;
  /** Offer name, for subsidy sentences. */
  offerName: Localized;
}

export interface ActionOutcome {
  /** Grants to save: the one changed, and for a move from a later date the new one. */
  save: Grant[];
  /** The grant the person holds after the action (the new one after a move). */
  grant: Grant;
  change: GrantChange;
  effects: TextRef[];
  sentence: Full;
  /** A space handed back from a date: the caller gives it to the waitlist. */
  freed?: { carParkId: CarParkId; poolId?: PoolId; from: IsoDate };
}

const cpName = (env: TermsEnv, id: CarParkId | undefined) => env.carParks.find((c) => c.id === id)?.name ?? id ?? '';

/** Why the action cannot be done on this grant, or null. */
export function grantActionProblem(g: Grant, b: GrantActionBody, env: TermsEnv): string | null {
  const today = env.today;
  const actions = grantActionsOf(g, today);
  if (!b || typeof b !== 'object' || !('action' in b)) return 'action is required';
  if (!actions.includes(b.action)) return `${b.action} is not possible on this grant (${actions.join(', ') || 'it has ended'})`;
  const end = grantLastDay(g);
  const renewals = renewalsOf(g, env.grants);
  const chainEnd = chainLastDay(g, renewals);
  const fromOk = (from: IsoDate | undefined) => !!from && /^\d{4}-\d\d-\d\d$/.test(from) && from >= today && from <= end;
  switch (b.action) {
    case 'changeVehicle':
      if (!b.plate?.trim()) return 'plate is required';
      if (!fromOk(b.from)) return 'from must be between today and the end of the grant';
      return null;
    case 'move': {
      if (!fromOk(b.from)) return 'from must be between today and the end of the grant';
      const t: GrantTerms = { carParkId: b.carParkId, ...(b.poolId ? { poolId: b.poolId } : {}), ...(b.space ? { space: b.space } : {}) };
      if (!b.carParkId) return 'carParkId is required';
      if (b.carParkId === g.carParkId && (!b.space || b.space === g.space) && (!b.poolId || b.poolId === g.poolId)) return 'That is where the grant already is';
      return termsProblem(t, { from: b.from, to: g.to, carParkId: g.carParkId, employeeId: g.employeeId, id: g.id }, env);
    }
    case 'suspend':
      if (!b.reason?.trim()) return 'reason is required';
      if (!fromOk(b.from) || !b.to || b.to < b.from) return 'from must be between today and the end of the grant, and to on or after from';
      if (b.to > addDays(b.from, 730) && b.to > chainEnd) return 'A long leave is two years at most';
      if ([g, ...renewals].some((x) => (x.suspensions ?? []).some((s) => s.from <= b.to && b.from <= s.to))) return 'It is already suspended over some of those days';
      return null;
    case 'resume':
      if (!b.from || b.from < today) return 'from must be today or later';
      if (!(g.suspensions ?? []).some((s) => s.to >= b.from)) return 'No suspension runs on or after that day';
      return null;
    case 'end':
      if (!b.reason?.trim()) return 'reason is required';
      if (!b.lastDay || b.lastDay < addDays(today, -1) || b.lastDay >= chainEnd) return 'lastDay must be from yesterday to the day before the current end';
      return null;
    case 'review':
      if (b.reviewOn !== null && (!b.reviewOn || b.reviewOn < today || b.reviewOn > end)) return 'reviewOn must fall between today and the end (or null)';
      return null;
    case 'terms':
      if (b.to !== undefined && (b.to < addDays(today, -1) || b.to < addDays(g.from, -1))) return 'to cannot be before yesterday';
      return termsProblem({ ...(b.to ? { to: b.to } : {}), ...(b.reviewOn ? { reviewOn: b.reviewOn } : {}), ...(b.condition ? { condition: b.condition } : {}) }, { from: g.from, to: b.to ?? g.to, carParkId: g.carParkId, employeeId: g.employeeId, id: g.id }, env);
    case 'conditionMet':
      return null;
  }
  return 'Unknown action';
}

/** Applies one action (already checked by `grantActionProblem`). Nothing is saved: the caller saves `save` and promotes `freed`. */
export function applyGrantAction(g: Grant, b: GrantActionBody, env: ActionEnv): ActionOutcome {
  const { today, now, by } = env;
  const change = (action: GrantActionKind, from: IsoDate, text: TextRef, before?: GrantChange['before']): GrantChange => ({ at: now, by, action, from, text, ...(before ? { before } : {}) });
  const withChange = (x: Grant, c: GrantChange): Grant => ({ ...x, changes: [...(x.changes ?? []), c] });
  const say = (r: TextRef): Full => grantText(r, today);
  const permit = isPermit(g);
  const end = grantLastDay(g);
  switch (b.action) {
    case 'changeVehicle': {
      const plate = b.plate.trim().toUpperCase();
      const c = change('changeVehicle', b.from, ref('grant.change.changeVehicle', { plate, from: b.from }), { plate: plateOn(g, b.from) ?? null });
      const next = withChange({ ...g, plate }, c);
      return { save: [next], grant: next, change: c, effects: [ref('grant.effect.gate', { plate, from: b.from })], sentence: say(c.text) };
    }
    case 'move': {
      const before = env.pools.find((p) => p.id === g.poolId);
      const pool = poolFor(env.pools, b.carParkId, b.poolId, b.space, before?.category);
      const space = b.space ?? (pool ? pickSpace(pool, env.grants, b.from, g.to, (g.features ?? []).includes('accessible'), g.id) : undefined);
      const price = env.priceFor(b.carParkId);
      const where = whereText(cpName(env, b.carParkId), space);
      const c = change('move', b.from, ref('grant.change.move', { where, from: b.from }), { carParkId: g.carParkId ?? null, poolId: g.poolId ?? null, space: g.space ?? null, priceChf: g.priceChf ?? null, endedOn: g.endedOn ?? null });
      const effects: TextRef[] = [];
      if (price !== undefined && g.priceChf !== undefined && price !== g.priceChf) effects.push(ref('grant.effect.priceChange', { beforeChf: g.priceChf, afterChf: price, from: b.from }));
      else if (price !== undefined) effects.push(ref('grant.effect.priceSame', { afterChf: price }));
      if (g.carParkId) effects.push(ref('grant.effect.waitlist', { from: b.from }));
      const { space: _s, poolId: _p, priceChf: _c, ...rest } = g;
      const moved: Grant = { ...rest, carParkId: b.carParkId, ...(pool ? { poolId: pool.id } : {}), ...(space ? { space } : {}), ...(price !== undefined ? { priceChf: price } : g.priceChf !== undefined ? { priceChf: g.priceChf } : {}) };
      const freed = g.carParkId ? { carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}), from: b.from } : undefined;
      if (b.from <= g.from) {
        // Not started yet: the grant itself moves.
        const next = withChange(moved, c);
        return { save: [next], grant: next, change: c, effects, sentence: say(c.text), ...(freed ? { freed } : {}) };
      }
      // Running: it ends the day before, a new grant runs from the date, with what is still to come.
      const n = (g.changes ?? []).filter((x) => x.action === 'move').length + 1;
      const old = withChange({ ...g, endedOn: addDays(b.from, -1), endReason: 'moved', endedAt: now, replacedBy: `${g.id}-m${n}`, suspensions: clip(g.suspensions, g.from, addDays(b.from, -1)) }, c);
      if (!old.suspensions?.length) delete old.suspensions;
      const { replacedBy: _rb, ...carried } = moved;
      const fresh: Grant = withChange({ ...carried, id: `${g.id}-m${n}`, from: b.from, ...(g.endedOn ? { endedOn: g.endedOn } : {}), ...(g.changes ? { changes: g.changes } : {}) }, c);
      const later = clip(g.suspensions, b.from, end);
      if (later.length) fresh.suspensions = later;
      else delete fresh.suspensions;
      return { save: [old, fresh], grant: fresh, change: c, effects, sentence: say(c.text), ...(freed ? { freed } : {}) };
    }
    case 'suspend': {
      // U2: a suspension past the end runs on into the renewal (2026 then 2027), up to the last renewal's end.
      const renewals = renewalsOf(g, env.grants);
      const chainEnd = chainLastDay(g, renewals);
      const to = b.to < chainEnd ? b.to : chainEnd;
      const reason = b.reason.trim();
      // B5 (Y5): past the last grant held, the rest waits for the next grant (`carriesTo`).
      const carries = b.to > chainEnd ? b.to : undefined;
      const s: GrantSuspension = { from: b.from, to: to < end ? to : end, reason, at: now, by, ...(carries && !renewals.length ? { carriesTo: carries } : {}) };
      const c = change('suspend', b.from, ref('grant.change.suspend', { from: b.from, to, reason }));
      const next = withChange({ ...g, suspensions: [...(g.suspensions ?? []), s].sort((x, y) => x.from.localeCompare(y.from)) }, c);
      const days = overlapDays(b.from, to, b.from, to);
      const effects = permit ? [ref('grant.effect.noFee', { from: b.from, to, days }), ref('grant.effect.occasional')] : [ref('grant.effect.noSubsidy', { from: b.from, to, days })];
      const save = [next];
      for (const r of renewals) {
        if (r.from > to) break;
        const rs: GrantSuspension = { from: r.from > b.from ? r.from : b.from, to: to < grantLastDay(r) ? to : grantLastDay(r), reason, at: now, by };
        if (carries && r === renewals.at(-1)) rs.carriesTo = carries;
        save.push(withChange({ ...r, suspensions: [...(r.suspensions ?? []), rs].sort((x, y) => x.from.localeCompare(y.from)) }, { ...c, from: rs.from }));
        effects.push(ref('grant.effect.renewalSuspended', { from: rs.from, to: rs.to }));
      }
      if (carries) effects.push(ref('grant.effect.carriesOn', { from: addDays(chainEnd, 1), to: carries }));
      return { save, grant: next, change: c, effects, sentence: say(c.text) };
    }
    case 'resume': {
      const before = (g.suspensions ?? []).map((s) => `${s.from}..${s.to}`).join(', ');
      const suspensions = (g.suspensions ?? []).flatMap((s) => (s.to < b.from ? [s] : s.from >= b.from ? [] : [{ ...s, to: addDays(b.from, -1) }]));
      const c = change('resume', b.from, ref('grant.change.resume', { from: b.from }), { suspensions: before });
      const next = withChange({ ...g, suspensions }, c);
      if (!suspensions.length) delete next.suspensions;
      return { save: [next], grant: next, change: c, effects: [ref('grant.effect.feeFrom', { from: b.from })], sentence: say(c.text) };
    }
    case 'end': {
      // U2: the last day may fall in a renewal (a 2027 grant carrying on a 2026 one): the renewal
      // holding it ends then, and renewals after the last day never start.
      const renewals = renewalsOf(g, env.grants);
      if (renewals.length) {
        const chain = [g, ...renewals];
        const c0 = change('end', addDays(b.lastDay, 1), ref('grant.change.end', { lastDay: b.lastDay, reason: b.reason.trim() }));
        const save: Grant[] = [];
        const effects: TextRef[] = [];
        let main: Grant | undefined;
        for (const x of chain) {
          const xEnd = grantLastDay(x);
          if (xEnd <= b.lastDay) continue;
          const endedOn = b.lastDay < x.from ? addDays(x.from, -1) : b.lastDay;
          const next = withChange({ ...x, endedOn, endReason: 'withdrawn', endedAt: now, suspensions: clip(x.suspensions, x.from, endedOn) }, { ...c0, before: { endedOn: x.endedOn ?? null } });
          if (!next.suspensions?.length) delete next.suspensions;
          save.push(next);
          main ??= next;
          if (x.id !== g.id) effects.push(ref(endedOn < x.from ? 'grant.effect.renewalNeverRuns' : 'grant.effect.renewalEnds', { from: x.from, to: xEnd, lastDay: endedOn }));
        }
        const last = save[0]!;
        if (permit && last.carParkId) effects.push(ref('grant.effect.waitlist', { from: addDays(b.lastDay, 1) }));
        else if (!permit) effects.unshift(ref('grant.effect.subsidyEnds', { lastDay: b.lastDay }));
        const after = addDays(b.lastDay, 1);
        const freed = permit && last.carParkId ? { carParkId: last.carParkId, ...(last.poolId ? { poolId: last.poolId } : {}), from: after > today ? after : today } : undefined;
        const c = save.find((x) => x.id === g.id)?.changes?.at(-1) ?? c0;
        return { save, grant: save.find((x) => x.id === g.id) ?? main!, change: c, effects, sentence: say(c0.text), ...(freed ? { freed } : {}) };
      }
      const c = change('end', addDays(b.lastDay, 1), ref('grant.change.end', { lastDay: b.lastDay, reason: b.reason.trim() }), { endedOn: g.endedOn ?? null }); // P7 grantsAsOf rewinds by `before`
      // Before it started: it never runs (the day before its start, as T5's endedOn rule).
      const endedOn = b.lastDay < g.from ? addDays(g.from, -1) : b.lastDay;
      const next = withChange({ ...g, endedOn, endReason: 'withdrawn', endedAt: now, suspensions: clip(g.suspensions, g.from, endedOn) }, c);
      if (!next.suspensions?.length) delete next.suspensions;
      const effects: TextRef[] = [];
      const month = monthOf(endedOn);
      const start = g.from > firstOfMonth(month) ? g.from : firstOfMonth(month);
      if (permit) {
        if (g.priceChf && endedOn >= g.from) effects.push(ref('grant.effect.prorated', { days: overlapDays(start, endedOn, start, endedOn) - suspendedDays(next, start, endedOn), of: daysInMonth(month), month }));
        if (g.carParkId) effects.push(ref('grant.effect.waitlist', { from: addDays(endedOn, 1) }));
      } else effects.push(ref('grant.effect.subsidyEnds', { lastDay: endedOn }));
      const freed = permit && g.carParkId ? { carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}), from: addDays(endedOn, 1) > today ? addDays(endedOn, 1) : today } : undefined;
      return { save: [next], grant: next, change: c, effects, sentence: say(c.text), ...(freed ? { freed } : {}) };
    }
    case 'review': {
      const c = b.reviewOn ? change('review', today, ref('grant.change.review', { reviewOn: b.reviewOn }), { reviewOn: g.reviewOn ?? null }) : change('review', today, ref('grant.change.reviewOff'), { reviewOn: g.reviewOn ?? null });
      const next = withChange({ ...g, ...(b.reviewOn ? { reviewOn: b.reviewOn } : {}) }, c);
      if (!b.reviewOn) delete next.reviewOn;
      return { save: [next], grant: next, change: c, effects: b.reviewOn ? [ref('grant.effect.review', { reviewOn: b.reviewOn })] : [], sentence: say(c.text) };
    }
    case 'conditionMet': {
      const cond = g.condition!;
      const c = change('conditionMet', today, ref('grant.change.conditionMet', { document: cond.text?.trim() || cond.document }));
      const next = withChange({ ...g, condition: { ...cond, metAt: now } }, c);
      return { save: [next], grant: next, change: c, effects: [], sentence: say(c.text) };
    }
    case 'terms': {
      const to = b.to ?? g.to;
      const c = change('terms', today, ref('grant.change.terms', { to }), { to: g.to, reviewOn: g.reviewOn ?? null, condition: g.condition ? `${g.condition.document} by ${g.condition.by}` : null });
      let next: Grant = { ...g, to };
      if (b.reviewOn !== undefined) {
        if (b.reviewOn) next.reviewOn = b.reviewOn;
        else delete next.reviewOn;
      }
      if (b.condition !== undefined) {
        if (b.condition) next.condition = withTerms(g, { condition: b.condition }, env).condition!;
        else delete next.condition;
      }
      // Shorter than an early end already set: the new end wins.
      if (next.endedOn && next.endedOn > to) delete next.endedOn;
      next = withChange(next, c);
      const effects: TextRef[] = [ref('grant.effect.until', { to })];
      if (next.reviewOn && b.reviewOn) effects.push(ref('grant.effect.review', { reviewOn: next.reviewOn }));
      if (next.condition && b.condition) effects.push(ref('grant.effect.condition', { document: next.condition.document, by: next.condition.by }));
      const shorter = to < end;
      if (shorter && permit && g.carParkId) effects.push(ref('grant.effect.waitlist', { from: addDays(to, 1) }));
      const freed = shorter && permit && g.carParkId ? { carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}), from: addDays(to, 1) > today ? addDays(to, 1) : today } : undefined;
      return { save: [next], grant: next, change: c, effects, sentence: say(c.text), ...(freed ? { freed } : {}) };
    }
  }
}

/** Suspensions cut to [from, to]. */
function clip(xs: GrantSuspension[] | undefined, from: IsoDate, to: IsoDate): GrantSuspension[] {
  return (xs ?? []).filter((s) => s.to >= from && s.from <= to).map((s) => ({ ...s, from: s.from < from ? from : s.from, to: s.to > to ? to : s.to }));
}

/**
 * Q4 (process flows, Cyprien 11 Dec): an upheld appeal against the desk ending a permit. Every grant
 * the same end touched (renewals too) runs again to the end it had; when the end has passed, the
 * permit runs again from today (`<id>-r`, same car park, pool and price). Nothing is saved here.
 */
export function revertEnd(g: Grant, grants: Grant[], env: { today: IsoDate; now: IsoDateTime; by: string }): { save: Grant[]; grant: Grant; sentence: Full } {
  const c = [...(g.changes ?? [])].reverse().find((x) => x.action === 'end');
  const touched = c ? grants.filter((x) => x.endReason === 'withdrawn' && (x.changes ?? []).some((y) => y.action === 'end' && y.at === c.at)) : [];
  if (!touched.some((x) => x.id === g.id)) touched.unshift(g);
  const save: Grant[] = [];
  let main: Grant | undefined;
  for (const x of touched) {
    const xc = [...(x.changes ?? [])].reverse().find((y) => y.action === 'end');
    const was = xc?.before?.endedOn;
    const to = typeof was === 'string' ? was : x.to;
    // Its own period is over by now: nothing to run again.
    if (to < env.today) continue;
    const change: GrantChange = { at: env.now, by: env.by, action: 'end', from: env.today, text: ref('grant.change.endReverted', { to }), before: { endedOn: x.endedOn ?? null } };
    const { endedOn: _e, endReason: _r, endedAt: _a, ...rest } = x;
    if (!x.endedOn || x.endedOn >= env.today || x.from > env.today) {
      const next: Grant = { ...rest, ...(typeof was === 'string' ? { endedOn: was } : {}), changes: [...(x.changes ?? []), change] };
      save.push(next);
      if (x.id === g.id) main = next;
      continue;
    }
    // Ended already: it stays ended, and runs again from today.
    const { changes: _c, replacedBy: _rb, suspensions: _s, ...carried } = rest;
    const again: Grant = { ...carried, id: `${x.id}-r`, from: env.today, ...(typeof was === 'string' ? { endedOn: was } : {}), changes: [change] };
    save.push(again);
    if (x.id === g.id) main = again;
  }
  // Nothing saved: the period is over; the caller says so.
  const grant = main ?? save[0] ?? g;
  return { save, grant, sentence: grantText(save.length ? grant.changes!.at(-1)!.text : ref('grant.change.endReverted', { to: g.to }), env.today) };
}

/** Conditions whose `endOn` has come without the document: the grants end then (ifMissing remindThenEnd). */
export function conditionsDue(grants: Grant[], today: IsoDate): Grant[] {
  return grants.filter((g) => g.condition && !g.condition.metAt && g.condition.ifMissing === 'remindThenEnd' && g.condition.endOn && g.condition.endOn <= today && grantLastDay(g) > g.condition.endOn);
}

/**
 * R1 (D-16): the terms an extension takes. The same grant runs on (B6), so it keeps its first day,
 * car park and space; only Until, review and condition come from the terms.
 */
export function extensionTerms(r: Pick<ParkingRequest, 'extendsGrantId'>, t: GrantTerms | undefined): GrantTerms | undefined {
  if (!t || !r.extendsGrantId) return t;
  const { from: _f, carParkId: _c, poolId: _p, space: _s, ...rest } = t;
  return rest;
}

/** The request as the desk's terms ask it granted: car park and period (what the desk's grant reads). */
export function requestWithTerms(r: ParkingRequest, t: GrantTerms | undefined, today: IsoDate): ParkingRequest {
  if (!t) return r;
  const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
  return { ...r, ...(t.carParkId ? { carParkId: t.carParkId } : {}), ...(t.from || t.to ? { period: { from: t.from ?? period.from, to: t.to ?? period.to } } : {}) };
}

/** The body of the T18 "ask for a document" message that carries a grant's condition, in the person's language. */
export function conditionMessage(g: Grant, lang: Lang, today: IsoDate): string {
  const { ask, end } = askParts(g.condition!, lang, today);
  return `${ask}${end}`.trim().replace(/\.\./g, '.');
}

/** The decide preview of one request (M4): what the person would read, and what follows. Nothing saved. */
export function grantPreviewOf(requestId: string, g: Grant | undefined, t: GrantTerms | undefined, carParkName: string | undefined, offerName: Localized, today: IsoDate): GrantPreview {
  if (!g) return { requestId, sentence: { fr: 'Accordé.', en: 'Granted.', de: 'Bewilligt.', it: 'Concesso.' }, effects: [] };
  return {
    requestId,
    sentence: termsSentence(g, carParkName, offerName, today),
    ...(g.carParkId ? { carParkId: g.carParkId } : {}),
    ...(g.space ? { space: g.space } : {}),
    ...(g.priceChf !== undefined ? { priceChf: g.priceChf } : {}),
    ...(g.subsidyChf !== undefined ? { subsidyChf: g.subsidyChf } : {}),
    effects: termsEffects(g, t),
  };
}

/**
 * The news a grant action gives its holder (P5 `notify()`): the same sentence the desk read, under
 * "Your parking changed". None for a review date (the desk's own). No names in it.
 */
export function grantNews(
  g: Grant,
  action: GrantActionKind,
  sentence: Full,
  opts: { byDesk?: boolean; effects?: TextRef[]; today?: IsoDate } = {},
): { employeeId: string; kind: 'grantChange'; from?: 'desk' | 'pendular'; title: Full; body: Full; requestId: string; grantId: string; action: { kind: 'open'; requestId: string; label: Full } } | null {
  if (action === 'review') return null;
  // R1 (D-12): a suspension that runs on into the next permit says so in the news.
  const more = (opts.effects ?? []).filter((e) => e.key === 'grant.effect.renewalSuspended' || e.key === 'grant.effect.carriesOn').map((e) => grantText({ ...e, key: e.key === 'grant.effect.carriesOn' ? 'grant.news.carriesOn' : 'grant.news.renewal' }, opts.today ?? g.from));
  const body = more.length ? (Object.fromEntries(LANGS.map((l) => [l, [sentence[l], ...more.map((m) => m[l])].join(' ')])) as Full) : sentence;
  return {
    employeeId: g.employeeId,
    kind: 'grantChange',
    // R1 (D-12, K-02b): a desk user acted: the news is from the mobility desk.
    ...(opts.byDesk ? { from: 'desk' as const } : {}),
    title: { fr: 'Votre stationnement change', en: 'Your parking changed', de: 'Ihr Parkplatz ändert sich', it: 'Il suo parcheggio cambia' },
    body,
    requestId: g.requestId,
    grantId: g.id,
    action: { kind: 'open', requestId: g.requestId, label: { fr: 'Voir', en: 'See it', de: 'Ansehen', it: 'Vedere' } },
  };
}
