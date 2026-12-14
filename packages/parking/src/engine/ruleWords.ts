/**
 * Y7 (run 4): rules in plain words, one helper for every screen. Each condition reads as what the
 * offer asks ("Only without a parking permit") and, for a person, what they have ("you have one"),
 * met or not met. The employee's Offers and Requests, the refusal sentences and the desk's tier
 * text all use it, so "Parking permit: no" (read as "you have no permit") never shows again.
 *
 * Pure: the caller says how to read a field's value for the person (`RuleReader`), so the API
 * (rule subjects) and the mock (fixture fields) write the same sentences.
 */
import type { Condition, Lang, Localized, Rule, RuleField } from '../types.js';
import { each, type Full, L } from './text.js';

export type FieldValue = number | string | boolean | null;

/** How a rule reads one person: the value of a field, and whether a declared value waits for the desk. */
export interface RuleReader {
  value(field: RuleField): FieldValue;
  /** The person declared it, the desk has not checked it yet. */
  pending?(field: RuleField): boolean;
  /** "18 min on foot; zone: up to 30 min on foot", for the exclusion zone rule. */
  zone?: Localized | null;
  /** A field's value as the screens show it ("74 min", "2.4"). */
  format(field: RuleField, v: number | string, lang: Lang): string;
}

/** One condition of an offer or tier, for one person. */
export interface RuleCheck {
  /** What the offer asks: "Only without a parking permit", "PT/car ratio at least 2". */
  text: Localized;
  /** What the person has: "you have one", "yours: 1.4", "waiting for the mobility desk to check it". */
  yours?: Localized;
  met: boolean;
  /** A declared value the desk has not checked yet: it counts once checked. */
  pending?: boolean;
  /** `yours` is a figure ("yours: 74 min"), written in brackets after the condition. */
  figure?: boolean;
  /** "One of these": the branches, each with its own state. */
  anyOf?: RuleCheck[];
}

/** Yes/no fields: what a rule asks when it wants yes or no, and what the person has (yes, no). */
const BOOL: Partial<Record<RuleField, { need: Full; needNot: Full; yes: Full; no: Full }>> = {
  parkRailExists: {
    need: L('P+Rail possible sur le trajet', 'Park and Rail possible on the way', 'P+Rail auf dem Weg möglich', 'P+Rail possibile sul tragitto'),
    needNot: L('Pas de P+Rail sur le trajet', 'No Park and Rail on the way', 'Kein P+Rail auf dem Weg', 'Nessun P+Rail sul tragitto'),
    yes: L('il y en a un sur le vôtre', 'there is one on yours', 'auf Ihrem gibt es eines', 'sul suo ce n’è uno'),
    no: L('aucun sur le vôtre', 'there is none on yours', 'auf Ihrem gibt es keines', 'sul suo non ce n’è'),
  },
  outsideExclusionZone: {
    need: L('Domicile hors de la zone d’exclusion', 'Home outside the exclusion zone', 'Wohnort ausserhalb der Ausschlusszone', 'Domicilio fuori dalla zona di esclusione'),
    needNot: L('Domicile dans la zone d’exclusion', 'Home inside the exclusion zone', 'Wohnort innerhalb der Ausschlusszone', 'Domicilio nella zona di esclusione'),
    yes: L('le vôtre est hors de la zone', 'yours is outside it', 'Ihrer liegt ausserhalb', 'il suo è fuori'),
    no: L('le vôtre est dans la zone', 'yours is inside it', 'Ihrer liegt innerhalb', 'il suo è dentro'),
  },
  onCall: {
    need: L('Service de piquet', 'On call duty', 'Pikettdienst', 'Servizio di picchetto'),
    needNot: L('Sans service de piquet', 'No on call duty', 'Ohne Pikettdienst', 'Senza servizio di picchetto'),
    yes: L('vous êtes de piquet', 'you are on call', 'Sie leisten Pikett', 'lei è di picchetto'),
    no: L('vous n’êtes pas de piquet', 'you are not on call', 'Sie leisten kein Pikett', 'lei non è di picchetto'),
  },
  shiftWork: {
    need: L('Travail en horaires', 'Shift work', 'Schichtarbeit', 'Lavoro a turni'),
    needNot: L('Sans travail en horaires', 'No shift work', 'Keine Schichtarbeit', 'Nessun lavoro a turni'),
    yes: L('vous travaillez en horaires', 'you work shifts', 'Sie arbeiten in Schichten', 'lei lavora a turni'),
    no: L('vous ne travaillez pas en horaires', 'you do not work shifts', 'Sie arbeiten nicht in Schichten', 'lei non lavora a turni'),
  },
  companyCar: {
    need: L('Voiture de service', 'Company car', 'Geschäftsauto', 'Auto aziendale'),
    needNot: L('Sans voiture de service', 'No company car', 'Kein Geschäftsauto', 'Senza auto aziendale'),
    yes: L('vous en avez une', 'you have one', 'Sie haben eines', 'lei ne ha una'),
    no: L('vous n’en avez pas', 'you have none', 'Sie haben keines', 'lei non ne ha'),
  },
  reducedMobility: {
    need: L('Carte mobilité réduite vérifiée par le bureau', 'Reduced mobility card checked by the desk', 'Ausweis eingeschränkte Mobilität, vom Büro geprüft', 'Tessera mobilità ridotta verificata dall’ufficio'),
    needNot: L('Sans carte mobilité réduite', 'No reduced mobility card', 'Ohne Ausweis eingeschränkte Mobilität', 'Senza tessera mobilità ridotta'),
    yes: L('la vôtre est enregistrée', 'yours is on file', 'Ihrer ist erfasst', 'la sua è registrata'),
    no: L('aucune enregistrée', 'none on file', 'keiner erfasst', 'nessuna registrata'),
  },
  carpoolConfirmed: {
    need: L('Covoiturage confirmé par les partenaires', 'Carpool confirmed by the partners', 'Fahrgemeinschaft von den Partnern bestätigt', 'Car pooling confermato dai partner'),
    needNot: L('Sans covoiturage confirmé', 'No confirmed carpool', 'Ohne bestätigte Fahrgemeinschaft', 'Senza car pooling confermato'),
    yes: L('le vôtre est confirmé', 'yours is confirmed', 'Ihre ist bestätigt', 'il suo è confermato'),
    no: L('pas encore confirmé', 'not confirmed yet', 'noch nicht bestätigt', 'non ancora confermato'),
  },
  businessCarUse: {
    need: L('Voiture nécessaire pour le travail', 'Car needed for work', 'Auto für die Arbeit nötig', 'Auto necessaria per il lavoro'),
    needNot: L('Voiture pas nécessaire pour le travail', 'Car not needed for work', 'Auto für die Arbeit nicht nötig', 'Auto non necessaria per il lavoro'),
    yes: L('vous l’avez déclaré', 'you declared it', 'Sie haben es angegeben', 'lei l’ha dichiarato'),
    no: L('vous ne l’avez pas déclaré', 'you did not declare it', 'Sie haben es nicht angegeben', 'lei non l’ha dichiarato'),
  },
  hasPlate: {
    need: L('Plaque de voiture déclarée', 'Car plate declared', 'Kontrollschild angegeben', 'Targa dichiarata'),
    needNot: L('Sans plaque déclarée', 'No car plate declared', 'Kein Kontrollschild angegeben', 'Nessuna targa dichiarata'),
    yes: L('la vôtre est enregistrée', 'yours is on file', 'Ihres ist erfasst', 'la sua è registrata'),
    no: L('aucune enregistrée', 'none on file', 'keines erfasst', 'nessuna registrata'),
  },
  drivingLicence: {
    need: L('Permis de conduire vu par le bureau', 'Driving licence seen by the desk', 'Führerausweis vom Büro gesehen', 'Licenza di condurre vista dall’ufficio'),
    needNot: L('Sans permis de conduire enregistré', 'No driving licence on file', 'Kein Führerausweis erfasst', 'Nessuna licenza registrata'),
    yes: L('le vôtre est enregistré et valable', 'yours is on file and valid', 'Ihrer ist erfasst und gültig', 'la sua è registrata e valida'),
    no: L('aucun valable enregistré', 'no valid one on file', 'kein gültiger erfasst', 'nessuna valida registrata'),
  },
  holdsPermit: {
    need: L('Avec un abonnement de parking', 'Only with a parking permit', 'Nur mit einer Parkbewilligung', 'Solo con un abbonamento di parcheggio'),
    needNot: L('Seulement sans abonnement de parking', 'Only without a parking permit', 'Nur ohne Parkbewilligung', 'Solo senza abbonamento di parcheggio'),
    yes: L('vous en avez un', 'you have one', 'Sie haben eine', 'lei ne ha uno'),
    no: L('vous n’en avez pas', 'you have none', 'Sie haben keine', 'lei non ne ha'),
  },
  holdsPtSubsidy: {
    need: L('Avec la subvention TP', 'Only with the PT subsidy', 'Nur mit dem ÖV-Beitrag', 'Solo con il sussidio TP'),
    needNot: L('Seulement sans la subvention TP', 'Only without the PT subsidy', 'Nur ohne ÖV-Beitrag', 'Solo senza il sussidio TP'),
    yes: L('vous l’avez', 'you have it', 'Sie haben ihn', 'lei ce l’ha'),
    no: L('vous ne l’avez pas', 'you do not have it', 'Sie haben ihn nicht', 'lei non ce l’ha'),
  },
  holdsBudget: {
    need: L('Avec un budget mobilité', 'Only with a mobility budget', 'Nur mit einem Mobilitätsbudget', 'Solo con un budget mobilità'),
    needNot: L('Seulement sans budget mobilité', 'Only without a mobility budget', 'Nur ohne Mobilitätsbudget', 'Solo senza budget mobilità'),
    yes: L('vous en avez un', 'you have one', 'Sie haben eines', 'lei ne ha uno'),
    no: L('vous n’en avez pas', 'you have none', 'Sie haben keines', 'lei non ne ha'),
  },
  isCarpoolPassenger: {
    need: L('Passager ou passagère de covoiturage', 'Rides as a carpool passenger', 'Mitfahrend in einer Fahrgemeinschaft', 'Passeggero di car pooling'),
    needNot: L('Pas passager ou passagère de covoiturage', 'Not a carpool passenger', 'Nicht mitfahrend in einer Fahrgemeinschaft', 'Non passeggero di car pooling'),
    yes: L('vous l’êtes', 'you are one', 'Sie fahren mit', 'lei lo è'),
    no: L('vous ne l’êtes pas', 'you are not', 'Sie fahren nicht mit', 'lei non lo è'),
  },
};

/** Whether a field is a yes/no one with its own words. */
export function isBoolField(field: RuleField): boolean {
  return BOOL[field] !== undefined;
}

// Both ways (Cyprien 14 Dec): no train or bus in before the start, or none home after the end.
const SHIFT_BEFORE_PT: Full = L(
  'Pas de train ou bus avant le début de l’horaire ou après sa fin',
  'No train or bus before the shift starts or after it ends',
  'Kein Zug oder Bus vor Schichtbeginn oder nach Schichtende',
  'Nessun treno o bus prima dell’inizio del turno o dopo la fine',
);
const SHIFT_BEFORE_PT_BY: Record<Lang, (n: string) => string> = {
  fr: (n) => `Les trains et bus manquent l’horaire de plus de ${n} (aller ou retour)`,
  en: (n) => `Trains and buses miss the shift by over ${n} (way in or home)`,
  de: (n) => `Züge und Busse verpassen die Schicht um über ${n} (Hin- oder Rückweg)`,
  it: (n) => `Treni e bus mancano il turno di oltre ${n} (andata o ritorno)`,
};
const SHIFT_LATE: Record<Lang, (n: string) => string> = {
  fr: (n) => `les trains et bus manquent l’horaire de ${n}`,
  en: (n) => `trains and buses miss the shift by ${n}`,
  de: (n) => `Züge und Busse verpassen die Schicht um ${n}`,
  it: (n) => `treni e bus mancano il turno di ${n}`,
};
const SHIFT_OK: Full = L('trains et bus à l’heure, aller et retour', 'trains and buses fit, both ways', 'Züge und Busse passen, hin und zurück', 'treni e bus vanno bene, andata e ritorno');
const SHIFT_NONE: Full = L('pas d’horaire décalé', 'no shift', 'keine Schicht', 'nessun turno');

/**
 * The words a rule needs beyond "field, operator, value": yes/no fields, and the shift rule
 * ("by over 0 min" read as nothing). Null: the usual "field op value" fits. Without the leading capital.
 */
export function ruleAsks(r: Rule, lang: Lang, format: (v: number) => string = (v) => `${v} min`): string | null {
  if (r.label) return null;
  const b = BOOL[r.field];
  if (b && (r.op === 'isTrue' || r.op === 'isFalse')) return low((r.op === 'isTrue' ? b.need : b.needNot)[lang]);
  if (r.field === 'shiftGapMin' && (r.op === 'gt' || r.op === 'gte') && typeof r.value === 'number') {
    const over = r.op === 'gt' ? r.value : r.value - 1;
    return low(over <= 0 ? SHIFT_BEFORE_PT[lang] : SHIFT_BEFORE_PT_BY[lang](format(over)));
  }
  return null;
}

const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const YOURS: Record<Lang, (v: string) => string> = { fr: (v) => `vous : ${v}`, en: (v) => `yours: ${v}`, de: (v) => `bei Ihnen: ${v}`, it: (v) => `lei: ${v}` };
const NOT_COMPUTED: Full = L('pas encore calculé pour vous', 'not computed for you yet', 'für Sie noch nicht berechnet', 'non ancora calcolato per lei');
const WAITS_FOR_DESK: Full = L('en attente du contrôle du bureau mobilité', 'waiting for the mobility desk to check it', 'wartet auf die Prüfung durch das Mobilitätsbüro', "in attesa del controllo dell'ufficio mobilità");
const ONE_OF: Full = L('Une de ces conditions', 'One of these', 'Eine dieser Bedingungen', 'Una di queste condizioni');
const NOT: Full = L('Pas', 'Not', 'Nicht', 'Non');

/** The person's own value for a rule, in words ("you have one", "yours: 74 min"). */
function yoursOf(r: Rule, rd: RuleReader): { yours?: Localized; pending?: boolean; figure?: boolean } {
  if (rd.pending?.(r.field)) return { yours: WAITS_FOR_DESK, pending: true };
  if (r.field === 'outsideExclusionZone' && rd.zone) return { yours: each((l) => YOURS[l](rd.zone![l] ?? rd.zone!.fr)), figure: true };
  const v = rd.value(r.field);
  if (v === null) return { yours: NOT_COMPUTED };
  const b = BOOL[r.field];
  if (b) {
    const yes = v === true || (typeof v === 'number' && v > 0);
    return { yours: yes ? b.yes : b.no };
  }
  if (r.field === 'shiftGapMin' && typeof v === 'number') {
    const hasShift = rd.value('shiftWork') === true || v !== 0;
    if (!hasShift) return { yours: SHIFT_NONE };
    return { yours: v > 0 ? each((l) => SHIFT_LATE[l](rd.format('shiftGapMin', v, l))) : SHIFT_OK };
  }
  if (typeof v === 'boolean') return {};
  return { yours: each((l) => YOURS[l](rd.format(r.field, v, l))), figure: true };
}

/**
 * The checks of a condition for one person, top-level "all of these" flattened: one line per
 * condition, "one of these" as one line with its branches. `words` writes a rule the usual way
 * ("PT/car ratio at least 2") when `ruleAsks` has no special words for it.
 */
export function ruleChecks(c: Condition | null, rd: RuleReader, test: (c: Condition) => boolean, words: (c: Condition) => Localized): RuleCheck[] {
  if (c === null) return [];
  if ('all' in c) return c.all.flatMap((x) => ruleChecks(x, rd, test, words));
  return [checkOf(c, rd, test, words)];
}

function checkOf(c: Condition, rd: RuleReader, test: (c: Condition) => boolean, words: (c: Condition) => Localized): RuleCheck {
  const met = test(c);
  if ('field' in c) {
    const y = yoursOf(c, rd);
    return { text: requirementOf(c, words), met, ...(y.yours ? { yours: y.yours } : {}), ...(y.pending ? { pending: true } : {}), ...(y.figure ? { figure: true } : {}) };
  }
  if ('any' in c) {
    if (c.any.length === 1) return checkOf(c.any[0]!, rd, test, words);
    return { text: ONE_OF, met, anyOf: c.any.map((x) => checkOf(x, rd, test, words)) };
  }
  if ('not' in c) {
    const inner = requirementOf(c.not, words);
    return { text: each((l) => `${NOT[l]}: ${low(inner[l] ?? inner.fr)}`), met };
  }
  return { text: words(c), met };
}

function requirementOf(c: Condition, words: (c: Condition) => Localized): Localized {
  if ('field' in c) {
    const special = each((l) => ruleAsks(c, l) ?? '');
    if (special.en) return each((l) => cap(special[l]));
  }
  return words(c);
}

const NONE_MET: Full = L('Aucune condition remplie', 'None of these is met', 'Keine Bedingung erfüllt', 'Nessuna condizione soddisfatta');

/**
 * "Only without a parking permit: you have one", "PT/car ratio at least 2 (yours: 1.4)". A "one
 * of" line names its branches; unmet, it starts "None of these is met".
 */
export function checkSentence(k: RuleCheck): Localized {
  if (k.anyOf) return each((l) => `${(k.met ? k.text : NONE_MET)[l] ?? k.text.fr}: ${k.anyOf!.map((x) => low(checkSentence(x)[l] ?? '')).join('; ')}`);
  return each((l) => {
    const t = k.text[l] ?? k.text.fr;
    if (!k.yours) return t;
    const y = k.yours[l] ?? k.yours.fr;
    return k.figure ? `${t} (${y})` : `${t}: ${y}`;
  });
}
