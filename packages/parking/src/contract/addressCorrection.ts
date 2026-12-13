/**
 * AG0-AG5 (Cyprien 10 Dec, review "Fixing badly placed home addresses"): a correction of the
 * address on record, apart from a move.
 *
 * - A move is true from its date (T8, PR 93/94). A correction was always true: it applies at once
 *   and rounds not yet published read it.
 * - An employee's correction is taken at once unless a rule, tier or round result changes, the
 *   building register does not find the house, or the pin was moved more than
 *   `CORRECTION_PIN_MAX_M` from the register's point: then the mobility desk confirms (Q1).
 * - HR and the mobility manager correct directly (Q2); a published round is never run again: a
 *   result that would differ goes to the desk as `addressCorrected` (Q3).
 * - The desk or HR may ask the employee to confirm their home (AG3): one reminder after
 *   `ADDRESS_ASK_WORKING_DAYS` working days, then it stays under "Waiting on employee" (Q7).
 *
 * Pure helpers shared by the parking API and the fixture API.
 */
import type { AddressAsk, AddressChangeRequest, AddressDoubt, CorrectionCheck, EmployeeId, HomeAddress, IsoDate, Lang, LatLon, Localized } from '../types.js';
import type { News } from './notify.js';

/** An employee may move the pin this far from the register's point without the desk (Q1). */
export const CORRECTION_PIN_MAX_M = 200;
/** Working days an employee has to answer an ask before the one reminder (Q7). */
export const ADDRESS_ASK_WORKING_DAYS = 5;
/**
 * Sim run 3 (Claire, R-01027): the answer date of an ask, `ADDRESS_ASK_WORKING_DAYS` working days
 * away, but never after the run of a round the person's open request waits for (its round, or for a
 * request held back by its address, the open round of its offer and site that covers its period):
 * the day before the round runs (never before today), so the address is in before the round reads it.
 */
export function askDueOn(
  workingDaysDue: IsoDate,
  today: IsoDate,
  requests: readonly { employeeId: string; status: string; offerId: string; roundId?: string; period?: { from: string } }[],
  rounds: readonly { id: string; status: string; offerId: string; siteId?: string; runsAt?: string; covers: { from: string; to: string } }[],
  employee: { id: string; siteId: string },
): IsoDate {
  let due = workingDaysDue;
  for (const r of requests) {
    if (r.employeeId !== employee.id || (r.status !== 'submitted' && r.status !== 'needsCheck')) continue;
    const round = r.roundId
      ? rounds.find((x) => x.id === r.roundId)
      : rounds.find((x) => x.offerId === r.offerId && x.siteId === employee.siteId && (x.status === 'open' || x.status === 'closed') && (!r.period || (r.period.from >= x.covers.from && r.period.from <= x.covers.to)));
    if (!round?.runsAt || (round.status !== 'open' && round.status !== 'closed')) continue;
    const runDay = round.runsAt.slice(0, 10);
    if (runDay <= today) continue;
    const before = new Date(`${runDay}T12:00:00Z`);
    before.setUTCDate(before.getUTCDate() - 1);
    const dayBefore = before.toISOString().slice(0, 10);
    if (dayBefore < due) due = dayBefore < today ? today : dayBefore;
  }
  return due;
}

/** A point further than this from its postcode's town is doubtful (`farFromTown`). */
export const FAR_FROM_TOWN_M = 8000;

/** Metres between two points (haversine). */
export function distanceM(a: LatLon, b: LatLon): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(x)));
}

/**
 * How sure the pin is, in one word the screens translate: `house` (register match on the house),
 * `street`, `town` (only the town), `notFound` (no pin), `doubtful` (placed, but a check speaks
 * against it). A confirmed home reads `confirmed`.
 */
export type PinLevel = 'confirmed' | 'house' | 'street' | 'town' | 'notFound' | 'doubtful';

export function pinLevel(home: Pick<HomeAddress, 'quality' | 'doubts' | 'confirmed' | 'location' | 'farFromTownKm'>): PinLevel {
  if (!home.location || home.quality === 'failed') return 'notFound';
  // Cyprien 11 Dec: an employee's word about their own home is a statement, not a check.
  if (home.confirmed && home.confirmed.by !== 'employee') return 'confirmed';
  if (home.doubts?.length || home.farFromTownKm) return 'doubtful';
  return home.quality === 'exact' ? 'house' : home.quality === 'street' ? 'street' : 'town';
}

/** A home someone should check: not confirmed, and not a clean house match (AG4 list). */
export function homeToCheck(home: Pick<HomeAddress, 'quality' | 'doubts' | 'confirmed' | 'location' | 'farFromTownKm'>): boolean {
  const l = pinLevel(home);
  return l !== 'confirmed' && l !== 'house';
}

/** The doubts in the order the screens list them. */
export const DOUBT_ORDER: AddressDoubt[] = ['abroad', 'poBox', 'nearSite', 'farFromTown', 'postcode', 'street', 'houseNumber', 'noNumber', 'ambiguous', 'fallback'];

/** Why an employee's correction waits for the desk; empty = taken at once (Q1). */
export function correctionChecks(x: { resultsChange: boolean; registerHouse: boolean; pinMovedM: number | null }): CorrectionCheck[] {
  const out: CorrectionCheck[] = [];
  if (x.resultsChange) out.push('resultsChange');
  if (!x.registerHouse) out.push('notInRegister');
  if (x.pinMovedM !== null && x.pinMovedM > CORRECTION_PIN_MAX_M) out.push('pinMoved');
  return out;
}

/** A correction (not a move). Changes made before AG0 have no kind: moves. */
export const isCorrection = (a: Pick<AddressChangeRequest, 'kind'>): boolean => a.kind === 'correction';

/** An ask to the employee (not a question to HR about them). */
export const toEmployee = (a: Pick<AddressAsk, 'to'>): boolean => (a.to ?? 'employee') === 'employee';

/** The person's open ask, if any (one at a time). Questions to HR are not the person's. */
export function openAsk(asks: readonly AddressAsk[], employeeId: EmployeeId): AddressAsk | undefined {
  return asks.find((a) => a.employeeId === employeeId && a.status === 'open' && toEmployee(a));
}

/** The open question to HR about a person's address (Ask HR, 11 Dec), if any. */
export function openHrAsk(asks: readonly AddressAsk[], employeeId: EmployeeId): AddressAsk | undefined {
  return asks.find((a) => a.employeeId === employeeId && a.status === 'open' && a.to === 'hr');
}

/** Open asks past their answer date and not reminded yet: each gets the one reminder (Q7). */
export function asksToRemind(asks: AddressAsk[], today: IsoDate): AddressAsk[] {
  return asks.filter((a) => a.status === 'open' && toEmployee(a) && !a.remindedAt && a.dueOn < today);
}

/** The text of an address on one line. */
export const homeLine = (h: Pick<HomeAddress, 'address' | 'postcode' | 'town'>): string => [h.address, `${h.postcode} ${h.town}`.trim()].filter(Boolean).join(', ');

const each = (f: (l: Lang) => string): Localized => ({ fr: f('fr'), en: f('en'), de: f('de'), it: f('it') });
const day = (d: IsoDate, l: Lang) => new Intl.DateTimeFormat(`${l}-CH`, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)).replace(/,/g, '');
const SEE: Localized = { fr: 'Voir', en: 'See it', de: 'Ansehen', it: 'Vedere' };
const CHECK: Localized = { fr: 'Vérifier mon adresse', en: 'Check my address', de: 'Meine Adresse prüfen', it: 'Verificare il mio indirizzo' };

/** The note on a request sent to the desk after a correction (the employee reads it on the request). */
export function correctedSentence(failing: Localized[]): Localized {
  const pick = (k: Lang) => failing.map((f) => f[k] ?? f.fr).join('; ');
  return {
    en: `Your address on record was corrected. From it, this offer's rules no longer pass (${pick('en')}): the mobility desk checks it; nothing changes until it decides.`,
    fr: `Votre adresse enregistrée a été corrigée. Depuis celle-ci, les règles de cette offre ne sont plus remplies (${pick('fr')}) : le bureau de la mobilité vérifie ; rien ne change avant sa décision.`,
    de: `Ihre erfasste Adresse wurde berichtigt. Von dort sind die Regeln dieses Angebots nicht mehr erfüllt (${pick('de')}): die Mobilitätsstelle prüft; bis zu ihrem Entscheid ändert sich nichts.`,
    it: `Il suo indirizzo registrato è stato corretto. Da lì, le regole di questa offerta non sono più rispettate (${pick('it')}): l’ufficio mobilità verifica; nulla cambia prima della sua decisione.`,
  };
}

/** Sim run 5 (T-007): the history line of a request whose missing address the desk saved. */
export function addressSetSentence(h: Pick<HomeAddress, 'address' | 'postcode' | 'town'>): Localized {
  const line = homeLine(h);
  return { en: `Address saved: ${line}.`, fr: `Adresse enregistrée : ${line}.`, de: `Adresse gespeichert: ${line}.`, it: `Indirizzo registrato: ${line}.` };
}

/** The note on a published result the desk reviews after a correction (AG4). */
export function reviewSentence(): Localized {
  return {
    en: 'Your address on record was corrected. From it, the round might have given you a different result: the mobility desk looks at it again.',
    fr: 'Votre adresse enregistrée a été corrigée. Depuis celle-ci, le tour aurait pu donner un autre résultat : le bureau de la mobilité le revoit.',
    de: 'Ihre erfasste Adresse wurde berichtigt. Von dort hätte die Runde ein anderes Ergebnis geben können: die Mobilitätsstelle prüft es erneut.',
    it: 'Il suo indirizzo registrato è stato corretto. Da lì, il turno avrebbe potuto dare un altro risultato: l’ufficio mobilità lo riesamina.',
  };
}

/** Who corrected, in the employee's words. */
const WHO: Record<'self' | 'desk' | 'hr', Localized> = {
  self: { fr: 'Vous avez corrigé', en: 'You corrected', de: 'Sie haben berichtigt', it: 'Ha corretto' },
  desk: { fr: 'Le bureau de la mobilité a corrigé', en: 'The mobility desk corrected', de: 'Die Mobilitätsstelle hat berichtigt', it: 'L’ufficio mobilità ha corretto' },
  hr: { fr: 'Les RH ont corrigé', en: 'HR corrected', de: 'Die Personalabteilung hat berichtigt', it: 'Le risorse umane hanno corretto' },
};

/** News: the address on record was corrected (by the employee, the desk or HR), or the desk did not take it. */
export function correctionNews(employeeId: EmployeeId, by: 'self' | 'desk' | 'hr', address: string, opts: { refused?: string; reviews?: number } = {}): News {
  if (opts.refused !== undefined) {
    return {
      employeeId,
      kind: 'deskAction',
      title: { fr: 'Correction d’adresse non retenue', en: 'Address correction not taken', de: 'Adresskorrektur nicht übernommen', it: 'Correzione dell’indirizzo non accolta' },
      body: each((l) => {
        const why = opts.refused ? { fr: ` Raison : ${opts.refused}`, en: ` Reason: ${opts.refused}`, de: ` Grund: ${opts.refused}`, it: ` Motivo: ${opts.refused}` }[l] : '';
        return { fr: `${address} n’est pas enregistrée ; votre adresse actuelle reste.${why}`, en: `${address} is not on file; your address stays as it was.${why}`, de: `${address} wird nicht übernommen; Ihre Adresse bleibt.${why}`, it: `${address} non è registrato; il suo indirizzo resta quello di prima.${why}` }[l];
      }),
      action: { kind: 'open', label: SEE },
    };
  }
  return {
    employeeId,
    kind: 'deskAction',
    title: { fr: 'Adresse corrigée', en: 'Address corrected', de: 'Adresse berichtigt', it: 'Indirizzo corretto' },
    body: each((l) => {
      const review = opts.reviews ? { fr: ' Le bureau revoit un résultat de tour depuis cette adresse.', en: ' The desk looks again at a round result from this address.', de: ' Die Stelle prüft ein Rundenergebnis von dieser Adresse aus erneut.', it: ' L’ufficio riesamina un risultato di turno da questo indirizzo.' }[l] : '';
      return `${WHO[by][l]} ${{ fr: 'votre adresse enregistrée', en: 'your address on record', de: 'Ihre erfasste Adresse', it: 'il suo indirizzo registrato' }[l]}: ${address}.${{ fr: ' Vos trajets sont recalculés.', en: ' Your trips are worked out again.', de: ' Ihre Wege werden neu berechnet.', it: ' I suoi tragitti sono ricalcolati.' }[l]}${review}`;
    }),
    action: { kind: 'open', label: SEE },
  };
}

/** News: please check your home on the map (AG3), or the one reminder. */
export function askNews(a: Pick<AddressAsk, 'employeeId' | 'dueOn' | 'text'>, reminder = false): News {
  return {
    employeeId: a.employeeId,
    kind: 'deskAction',
    title: reminder
      ? { fr: 'Rappel : vérifiez votre adresse', en: 'Reminder: check your address', de: 'Erinnerung: Adresse prüfen', it: 'Promemoria: verifichi il suo indirizzo' }
      : { fr: 'Vérifiez votre adresse', en: 'Please check your address', de: 'Bitte prüfen Sie Ihre Adresse', it: 'Verifichi il suo indirizzo' },
    body: each((l) => {
      const asked = { fr: `Le bureau de la mobilité vous demande de vérifier où se trouve votre domicile sur la carte, d’ici au ${day(a.dueOn, l)}.`, en: `The mobility desk asks you to check where your home is on the map, by ${day(a.dueOn, l)}.`, de: `Die Mobilitätsstelle bittet Sie, bis ${day(a.dueOn, l)} zu prüfen, wo Ihr Wohnort auf der Karte liegt.`, it: `L’ufficio mobilità le chiede di verificare dove si trova la sua abitazione sulla carta, entro ${day(a.dueOn, l)}.` }[l];
      const wrote = a.text ? { fr: ` Message : « ${a.text} »`, en: ` Message: “${a.text}”`, de: ` Nachricht: «${a.text}»`, it: ` Messaggio: «${a.text}»` }[l] : '';
      return `${asked}${wrote}`;
    }),
    action: { kind: 'open', label: CHECK },
  };
}

// ---- AG6: the HR file versus the address on record -------------------------------------------

const ABBREV: [RegExp, string][] = [
  [/\bav\b/g, 'avenue'], [/\bave\b/g, 'avenue'], [/\brte\b/g, 'route'], [/\bch\b/g, 'chemin'], [/\bpl\b/g, 'place'], [/\bbd\b/g, 'boulevard'],
  [/\bimp\b/g, 'impasse'], [/\bstr\b/g, 'strasse'], [/\bv\b/g, 'via'], [/\bst\b/g, 'saint'], [/\bste\b/g, 'sainte'],
];

/** Lower case, no accents or punctuation, abbreviations spelled out, ß/ss and "strasse" joined. */
export function normAddress(s: string): string {
  let t = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[.,;'’`"()/-]/g, ' ');
  for (const [re, to] of ABBREV) t = t.replace(re, to);
  return t.replace(/\s+strasse\b/g, 'strasse').replace(/\s+/g, ' ').trim();
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(up + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length]!;
}

const numbersOf = (s: string) => (s.match(/\d+\s*[a-z]?\b/g) ?? []).map((n) => n.replace(/\s/g, '')).join(' ');
const wordsOf = (s: string) => s.replace(/\d+\s*[a-z]?\b/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * AG6 (Q5): the same place written two ways ("Rue du Lacc 99" / "Rue du Lac 99", "Av. de Cour" /
 * "Avenue de Cour"): same postcode, same house numbers, street and town at most 2 letters apart.
 */
export function sameAddressText(a: Pick<HomeAddress, 'address' | 'postcode' | 'town'>, b: Pick<HomeAddress, 'address' | 'postcode' | 'town'>): boolean {
  if (a.postcode.trim() !== b.postcode.trim()) return false;
  const x = normAddress(a.address);
  const y = normAddress(b.address);
  if (numbersOf(x) !== numbersOf(y)) return false;
  const sx = wordsOf(x);
  const sy = wordsOf(y);
  const tx = normAddress(a.town);
  const ty = normAddress(b.town);
  return editDistance(sx, sy) <= Math.min(2, Math.floor(Math.max(sx.length, sy.length) / 4)) && (tx === ty || editDistance(tx, ty) <= 2 || tx.startsWith(ty) || ty.startsWith(tx));
}

/** R1 (D-07b): why a person's home may change their place in a round, for the pre-publish check; null when nothing. */
export function homeDoubtOf(home: Pick<HomeAddress, 'quality' | 'doubts' | 'confirmed' | 'location' | 'farFromTownKm'> | undefined, changes: readonly AddressChangeRequest[]): 'doubtfulHome' | 'pendingMove' | 'pendingCorrection' | null {
  const pending = changes.filter((c) => c.status === 'pending');
  if (pending.some(isCorrection)) return 'pendingCorrection';
  if (pending.some((c) => !isCorrection(c))) return 'pendingMove';
  return home && homeToCheck(home) ? 'doubtfulHome' : null;
}

/** R1 (E-22): a pin this close to the one on record has not moved. */
export const PIN_SAME_M = 25;

/**
 * R1 (E-22): a correction that only changes how the address is written (case, spaces, punctuation,
 * abbreviations) and does not move the pin: taken at once, the pin on record kept.
 */
export function textOnlyCorrection(current: Pick<HomeAddress, 'address' | 'postcode' | 'town' | 'location'>, next: Pick<HomeAddress, 'address' | 'postcode' | 'town'>, pin?: LatLon): boolean {
  if (!current.location) return false;
  if (pin && distanceM(pin, current.location) > PIN_SAME_M) return false;
  const pc = next.postcode.trim();
  return normAddress(current.address) === normAddress(next.address) && (!pc || pc === current.postcode.trim()) && normAddress(current.town) === normAddress(next.town);
}

/** AG6 (Q6): corrections applied since a date, as rows for HR's export (API and mock). */
/** R2 (run 5 C-04): `whoName` names the desk user who corrected ("Claire Dubois", not "desk-mobility"). */
export function correctionRows(changes: AddressChangeRequest[], nameOf: (id: EmployeeId) => string, since: IsoDate, whoName: (id: string) => string | undefined = () => undefined): { on: IsoDate; employeeId: EmployeeId; name: string; before: string; address: string; postcode: string; town: string; lat: number | null; lon: number | null; by: string; origin: string }[] {
  return changes
    .filter((a) => isCorrection(a) && a.status === 'approved' && (a.appliedOn ?? a.effectiveOn) >= since)
    .map((a) => ({ on: a.appliedOn ?? a.effectiveOn, employeeId: a.employeeId, name: nameOf(a.employeeId), before: homeLine(a.current), address: a.requested.address, postcode: a.requested.postcode, town: a.requested.town, lat: a.requested.location?.lat ?? null, lon: a.requested.location?.lon ?? null, by: whoName(a.decidedBy ?? a.employeeId) ?? nameOf(a.decidedBy ?? a.employeeId), origin: a.origin ?? 'employee' }));
}
