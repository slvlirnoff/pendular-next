/**
 * Rules in plain words, and the small editing steps the rules builder (A5) and the tier editor
 * (A3) make on them. No domain logic: what a rule means is the API's job (eligibility count,
 * rounds); this only writes and edits the `Condition` the contract defines.
 */
import { fmtDecimal, ruleAsks } from '@pareto/parking';
import { RULE_FIELDS, type Condition, type Lang, type Localized, type RankKey, type Rule, type RuleField, type RuleOp, type RuleValue } from '@pareto/parking';

export type FieldKind = 'number' | 'bool' | 'enum';

export interface FieldMeta {
  kind: FieldKind;
  unit?: 'min' | 'km' | '%' | 'y' | 'm' | 'x';
  /** For enums: the values to pick from (filled by the screen for sites and departments). */
  options?: string[];
}

export const FIELD_META: Record<RuleField, FieldMeta> = {
  carMin: { kind: 'number', unit: 'min' },
  ptMin: { kind: 'number', unit: 'min' },
  ptCarRatio: { kind: 'number', unit: 'x' },
  ptChanges: { kind: 'number' },
  parkRailExists: { kind: 'bool' },
  bikeKm: { kind: 'number', unit: 'km' },
  ebikeMin: { kind: 'number', unit: 'min' },
  bikeClimbM: { kind: 'number', unit: 'm' },
  homeKm: { kind: 'number', unit: 'km' },
  outsideExclusionZone: { kind: 'bool' },
  shiftGapMin: { kind: 'number', unit: 'min' },
  ptConnections: { kind: 'number' },
  walkMin: { kind: 'number', unit: 'min' },
  segment: { kind: 'enum', options: ['goodPt', 'cycling', 'noAlternative'] },
  siteId: { kind: 'enum' },
  department: { kind: 'enum' },
  grade: { kind: 'enum' },
  seniorityYears: { kind: 'number', unit: 'y' },
  contractPct: { kind: 'number', unit: '%' },
  onCall: { kind: 'bool' },
  shiftWork: { kind: 'bool' },
  companyCar: { kind: 'bool' },
  reducedMobility: { kind: 'bool' },
  dependants: { kind: 'number' },
  carpoolConfirmed: { kind: 'bool' },
  businessCarUse: { kind: 'bool' },
  hasPlate: { kind: 'bool' },
  drivingLicence: { kind: 'bool' },
  holdsPermit: { kind: 'bool' },
  holdsPtSubsidy: { kind: 'bool' },
  holdsBudget: { kind: 'bool' },
  isCarpoolPassenger: { kind: 'bool' },
};

export const OPS_FOR: Record<FieldKind, RuleOp[]> = {
  number: ['gte', 'gt', 'lte', 'lt', 'eq', 'between'],
  bool: ['isTrue', 'isFalse'],
  enum: ['eq', 'neq', 'in', 'notIn'],
};

export const FIELDS_BY_FAMILY = (['access', 'corporate', 'personal', 'holding'] as const).map((family) => ({
  family,
  fields: (Object.keys(RULE_FIELDS) as RuleField[]).filter((f) => RULE_FIELDS[f] === family),
}));

/** A new rule on a field, with a value that makes sense for its kind (an enum takes its first choice). */
export function newRule(field: RuleField, options?: string[]): Rule {
  const m = FIELD_META[field];
  if (m.kind === 'bool') return { field, op: 'isTrue' };
  if (m.kind === 'enum') return { field, op: 'eq', value: (options ?? m.options)?.[0] ?? '' };
  return { field, op: 'gte', value: field === 'ptCarRatio' ? 1.3 : 0 };
}

/**
 * Change the field, keeping the operator and the value when they still fit. An enum's values
 * belong to its field (a site is not a segment), so an enum field always starts again on one of
 * its own choices.
 */
export function withField(r: Rule, field: RuleField, options?: string[]): Rule {
  const was = FIELD_META[r.field].kind;
  const now = FIELD_META[field].kind;
  if (now === 'enum') return newRule(field, options);
  if (was === now) {
    const { label: _drop, ...rest } = r;
    return { ...rest, field };
  }
  return newRule(field);
}

/** Change the value; the desk's own label described the old value, so it goes. */
export function withValue(r: Rule, value: RuleValue): Rule {
  const { label: _drop, ...rest } = r;
  return { ...rest, value };
}

/** Change the operator, reshaping the value (a pair for between, a list for in). */
export function withOp(r: Rule, op: RuleOp): Rule {
  const { label: _drop, value, ...rest } = r;
  if (op === 'isTrue' || op === 'isFalse') return { ...rest, op };
  const first = Array.isArray(value) ? value[0] : value;
  if (op === 'between') {
    const a = typeof first === 'number' ? first : 0;
    return { ...rest, op, value: [a, a + 1] as [number, number] };
  }
  if (op === 'in' || op === 'notIn') return { ...rest, op, value: Array.isArray(value) ? value : first !== undefined && first !== '' ? [first as string] : [] };
  return { ...rest, op, value: (first ?? 0) as RuleValue };
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

type Words = {
  field: Record<RuleField, string>;
  op: Record<RuleOp, string>;
  /** For yes/no fields: "{field}" true, "not {field}". */
  yes: (f: string) => string;
  no: (f: string) => string;
  between: (a: string, b: string) => string;
  and: string;
  or: string;
  not: string;
  unit: Record<NonNullable<FieldMeta['unit']>, string>;
  family: Record<'access' | 'corporate' | 'personal' | 'holding', string>;
  segment: Record<string, string>;
  rank: { requestedAt: string; score: string; asc: string; desc: string; then: string; lottery: string };
  everyone: string;
};

const WORDS: Record<Lang, Words> = {
  en: {
    field: {
      carMin: 'car door to door', ptMin: 'PT door to door', ptCarRatio: 'PT/car time ratio', ptChanges: 'PT changes', parkRailExists: 'Park and Rail possible',
      bikeKm: 'bike distance', ebikeMin: 'e-bike time', bikeClimbM: 'bike climb', homeKm: 'home to site, straight line', ptConnections: 'PT connections in the arrival window', walkMin: 'walk door to door', outsideExclusionZone: 'home outside the exclusion zone', shiftGapMin: 'PT misses the shift (way in or home) by',
      segment: 'commute segment', siteId: 'site', department: 'department', grade: 'grade', seniorityYears: 'seniority', contractPct: 'contract',
      onCall: 'on call', shiftWork: 'works shifts', companyCar: 'has a company car', reducedMobility: 'reduced mobility (checked)', dependants: 'dependants',
      carpoolConfirmed: 'carpool partners confirmed', businessCarUse: 'needs the car for work', hasPlate: 'declares a car plate', drivingLicence: 'driving licence seen by the desk',
      holdsPermit: 'holds a permit', holdsPtSubsidy: 'holds the PT subsidy', holdsBudget: 'holds a mobility budget', isCarpoolPassenger: 'rides as a carpool passenger',
    },
    op: { lt: 'under', lte: 'at most', gt: 'over', gte: 'at least', eq: 'is', neq: 'is not', in: 'is one of', notIn: 'is none of', between: 'between', isTrue: 'yes', isFalse: 'no' },
    yes: (f) => f, no: (f) => `not: ${f}`, between: (a, b) => `between ${a} and ${b}`,
    and: 'and', or: 'or', not: 'not',
    unit: { min: 'min', km: 'km', '%': '%', y: 'years', m: 'm', x: '' },
    family: { access: 'Access', corporate: 'Corporate', personal: 'Personal', holding: 'Holds' },
    segment: { goodPt: 'good PT', cycling: 'cycling', noAlternative: 'no alternative' },
    rank: { requestedAt: 'request date', score: 'weighted score', asc: 'lowest first', desc: 'highest first', then: 'then', lottery: 'then a logged lottery' },
    everyone: 'Everyone',
  },
  fr: {
    field: {
      carMin: 'voiture porte à porte', ptMin: 'TP porte à porte', ptCarRatio: 'rapport de temps TP/voiture', ptChanges: 'changements en TP', parkRailExists: 'P+Rail possible',
      bikeKm: 'distance à vélo', ebikeMin: 'temps en vélo électrique', bikeClimbM: 'montée à vélo', homeKm: 'domicile–site à vol d’oiseau', ptConnections: 'correspondances TP dans la plage d’arrivée', walkMin: 'à pied de porte à porte', outsideExclusionZone: 'domicile hors de la zone d’exclusion', shiftGapMin: 'TP manquant l’horaire (aller ou retour) de',
      segment: 'segment de trajet', siteId: 'site', department: 'département', grade: 'classe', seniorityYears: 'ancienneté', contractPct: 'taux d’activité',
      onCall: 'de piquet', shiftWork: 'travaille en horaires', companyCar: 'a une voiture de service', reducedMobility: 'mobilité réduite (vérifiée)', dependants: 'enfants à charge',
      carpoolConfirmed: 'partenaires de covoiturage confirmés', businessCarUse: 'a besoin de la voiture pour le travail', hasPlate: 'déclare une plaque', drivingLicence: 'permis de conduire vu par le guichet',
      holdsPermit: 'a un abonnement de parking', holdsPtSubsidy: 'a la subvention TP', holdsBudget: 'a un budget mobilité', isCarpoolPassenger: 'passager ou passagère de covoiturage',
    },
    op: { lt: 'moins de', lte: 'au plus', gt: 'plus de', gte: 'au moins', eq: 'est', neq: 'n’est pas', in: 'est parmi', notIn: 'n’est pas parmi', between: 'entre', isTrue: 'oui', isFalse: 'non' },
    yes: (f) => f, no: (f) => `pas : ${f}`, between: (a, b) => `entre ${a} et ${b}`,
    and: 'et', or: 'ou', not: 'pas',
    unit: { min: 'min', km: 'km', '%': '%', y: 'ans', m: 'm', x: '' },
    family: { access: 'Accès', corporate: 'Entreprise', personal: 'Personnel', holding: 'Détient' },
    segment: { goodPt: 'bons TP', cycling: 'vélo', noAlternative: 'sans alternative' },
    rank: { requestedAt: 'date de la demande', score: 'score pondéré', asc: 'le plus bas d’abord', desc: 'le plus haut d’abord', then: 'puis', lottery: 'puis un tirage au sort journalisé' },
    everyone: 'Tout le monde',
  },
  de: {
    field: {
      carMin: 'Auto Tür zu Tür', ptMin: 'ÖV Tür zu Tür', ptCarRatio: 'Zeitverhältnis ÖV/Auto', ptChanges: 'Umstiege im ÖV', parkRailExists: 'P+Rail möglich',
      bikeKm: 'Velodistanz', ebikeMin: 'Zeit mit E-Bike', bikeClimbM: 'Steigung mit dem Velo', homeKm: 'Wohnort–Standort Luftlinie', ptConnections: 'ÖV-Verbindungen im Ankunftsfenster', walkMin: 'Fussweg von Tür zu Tür', outsideExclusionZone: 'Wohnort ausserhalb der Ausschlusszone', shiftGapMin: 'ÖV verpasst die Schicht (Hin- oder Rückweg) um',
      segment: 'Pendelsegment', siteId: 'Standort', department: 'Abteilung', grade: 'Stufe', seniorityYears: 'Dienstjahre', contractPct: 'Pensum',
      onCall: 'Pikett', shiftWork: 'arbeitet Schicht', companyCar: 'hat ein Geschäftsauto', reducedMobility: 'eingeschränkte Mobilität (geprüft)', dependants: 'Kinder',
      carpoolConfirmed: 'Fahrgemeinschaft bestätigt', businessCarUse: 'braucht das Auto beruflich', hasPlate: 'meldet ein Kennzeichen', drivingLicence: 'Führerausweis vom Schalter gesehen',
      holdsPermit: 'hat eine Parkbewilligung', holdsPtSubsidy: 'hat den ÖV-Beitrag', holdsBudget: 'hat ein Mobilitätsbudget', isCarpoolPassenger: 'fährt in einer Fahrgemeinschaft mit',
    },
    op: { lt: 'unter', lte: 'höchstens', gt: 'über', gte: 'mindestens', eq: 'ist', neq: 'ist nicht', in: 'ist eines von', notIn: 'ist keines von', between: 'zwischen', isTrue: 'ja', isFalse: 'nein' },
    yes: (f) => f, no: (f) => `nicht: ${f}`, between: (a, b) => `zwischen ${a} und ${b}`,
    and: 'und', or: 'oder', not: 'nicht',
    unit: { min: 'Min.', km: 'km', '%': '%', y: 'Jahre', m: 'm', x: '' },
    family: { access: 'Erreichbarkeit', corporate: 'Firma', personal: 'Persönlich', holding: 'Hat' },
    segment: { goodPt: 'guter ÖV', cycling: 'Velo', noAlternative: 'keine Alternative' },
    rank: { requestedAt: 'Antragsdatum', score: 'gewichtete Punktzahl', asc: 'tiefster zuerst', desc: 'höchster zuerst', then: 'dann', lottery: 'dann ein protokolliertes Los' },
    everyone: 'Alle',
  },
  it: {
    field: {
      carMin: 'auto porta a porta', ptMin: 'TP porta a porta', ptCarRatio: 'rapporto di tempo TP/auto', ptChanges: 'cambi in TP', parkRailExists: 'P+Rail possibile',
      bikeKm: 'distanza in bici', ebikeMin: 'tempo in e-bike', bikeClimbM: 'salita in bici', homeKm: 'casa–sede in linea d’aria', ptConnections: 'collegamenti TP nella fascia d’arrivo', walkMin: 'a piedi da porta a porta', outsideExclusionZone: 'domicilio fuori dalla zona di esclusione', shiftGapMin: 'TP che mancano il turno (andata o ritorno) di',
      segment: 'segmento di tragitto', siteId: 'sede', department: 'reparto', grade: 'classe', seniorityYears: 'anzianità', contractPct: 'grado di occupazione',
      onCall: 'di picchetto', shiftWork: 'lavora a turni', companyCar: 'ha un’auto aziendale', reducedMobility: 'mobilità ridotta (verificata)', dependants: 'figli a carico',
      carpoolConfirmed: 'partner di car pooling confermati', businessCarUse: 'usa l’auto per lavoro', hasPlate: 'dichiara una targa', drivingLicence: 'licenza di condurre vista dallo sportello',
      holdsPermit: 'ha un permesso di parcheggio', holdsPtSubsidy: 'ha il sussidio TP', holdsBudget: 'ha un budget mobilità', isCarpoolPassenger: 'passeggero di car pooling',
    },
    op: { lt: 'meno di', lte: 'al massimo', gt: 'più di', gte: 'almeno', eq: 'è', neq: 'non è', in: 'è tra', notIn: 'non è tra', between: 'tra', isTrue: 'sì', isFalse: 'no' },
    yes: (f) => f, no: (f) => `non: ${f}`, between: (a, b) => `tra ${a} e ${b}`,
    and: 'e', or: 'o', not: 'non',
    unit: { min: 'min', km: 'km', '%': '%', y: 'anni', m: 'm', x: '' },
    family: { access: 'Accesso', corporate: 'Azienda', personal: 'Personale', holding: 'Ha' },
    segment: { goodPt: 'buoni TP', cycling: 'bici', noAlternative: 'senza alternativa' },
    rank: { requestedAt: 'data della richiesta', score: 'punteggio ponderato', asc: 'il più basso prima', desc: 'il più alto prima', then: 'poi', lottery: 'poi un sorteggio registrato' },
    everyone: 'Tutti',
  },
};

export const ruleWords = (lang: Lang): Words => WORDS[lang] ?? WORDS.fr;
export const fieldLabel = (f: RuleField, lang: Lang): string => ruleWords(lang).field[f];
export const opLabel = (op: RuleOp, lang: Lang): string => ruleWords(lang).op[op];
export const familyOf = (f: RuleField) => RULE_FIELDS[f];

/** "3", "1.3", with the field's unit. Enum values get their own words where there are some. */
function valueText(field: RuleField, v: RuleValue | undefined, lang: Lang, names?: Record<string, string>): string {
  const w = ruleWords(lang);
  const unit = FIELD_META[field].unit;
  const one = (x: number | string | boolean): string => {
    if (typeof x === 'number') {
      const n = fmtDecimal(x, 2);
      return unit && w.unit[unit] ? (unit === '%' ? `${n}%` : `${n} ${w.unit[unit]}`) : n;
    }
    if (typeof x === 'string') return names?.[x] ?? w.segment[x] ?? x;
    return String(x);
  };
  if (v === undefined) return '';
  if (Array.isArray(v)) return v.map(one).join(', ');
  return one(v);
}

/** One rule in words: "PT/car time ratio at least 1.3", "holds a permit", "not: has a company car". */
export function ruleSentence(r: Rule, lang: Lang, names?: Record<string, string>): string {
  if (r.label) return r.label[lang] ?? r.label.fr;
  const w = ruleWords(lang);
  // Y7: yes/no fields and the shift rule in the words the employee reads too ("only without a parking permit", "no train or bus before the shift starts or after it ends").
  const shared = ruleAsks(r, lang, (v) => valueText(r.field, v, lang));
  if (shared) return shared;
  const f = w.field[r.field];
  if (r.op === 'isTrue') return w.yes(f);
  if (r.op === 'isFalse') return w.no(f);
  if (r.op === 'between' && Array.isArray(r.value)) return `${f} ${w.between(valueText(r.field, r.value[0], lang), valueText(r.field, r.value[1], lang))}`;
  return `${f} ${w.op[r.op]} ${valueText(r.field, r.value, lang, names)}`;
}

/** A whole condition in words; nested groups in brackets. Null: everyone. */
export function conditionSentence(c: Condition | null | undefined, lang: Lang, names?: Record<string, string>, nested = false): string {
  const w = ruleWords(lang);
  if (!c) return w.everyone;
  if ('field' in c) return ruleSentence(c, lang, names);
  if ('not' in c) return `${w.not} (${conditionSentence(c.not, lang, names, true)})`;
  const parts = 'all' in c ? c.all : c.any;
  if (parts.length === 0) return w.everyone;
  const s = parts.map((p) => conditionSentence(p, lang, names, true)).join(` ${'all' in c ? w.and : w.or} `);
  return nested && parts.length > 1 ? `(${s})` : s;
}

/** "PT/car time ratio, highest first, then seniority, highest first, then a logged lottery". */
export function rankSentence(keys: RankKey[], lang: Lang): string {
  const w = ruleWords(lang);
  const one = (k: RankKey) => `${k.field === 'requestedAt' ? w.rank.requestedAt : k.field === 'score' ? w.rank.score : w.field[k.field]}, ${w.rank[k.dir]}`;
  return [...keys.map((k, i) => (i === 0 ? one(k) : `${w.rank.then} ${one(k)}`)), w.rank.lottery].join('; ');
}

// ---------------------------------------------------------------------------------------------
// Editing a condition as the builder shows it: "all of these", each one a rule or "one of" group
// ---------------------------------------------------------------------------------------------

/** The top-level rows of a condition: the builder shows them as "all must hold". */
export function toRows(c: Condition | null | undefined): Condition[] {
  if (!c) return [];
  if ('all' in c) return c.all;
  return [c];
}

/** Rows back to a condition: none = everyone (null), one = itself, more = all of them. */
export function fromRows(rows: Condition[]): Condition | null {
  if (rows.length === 0) return null;
  if (rows.length === 1) return rows[0]!;
  return { all: rows };
}

export const isRule = (c: Condition): c is Rule => 'field' in c;
export const isAny = (c: Condition): c is { any: Condition[] } => 'any' in c;

export const replaceAt = <T>(xs: T[], i: number, x: T): T[] => xs.map((y, j) => (j === i ? x : y));
export const removeAt = <T>(xs: T[], i: number): T[] => xs.filter((_, j) => j !== i);
/** Move one item up (−1) or down (+1); unchanged at the ends. */
export function move<T>(xs: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= xs.length) return xs;
  const out = xs.slice();
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** Writes one language of a localized text; French stays the fallback and is filled first. */
export function setLocalized(t: Localized | undefined, lang: Lang, v: string): Localized {
  const base: Localized = t ? { ...t } : { fr: v };
  base[lang] = v;
  if (!base.fr) base.fr = v;
  return base;
}
