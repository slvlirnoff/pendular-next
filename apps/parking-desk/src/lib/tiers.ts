/**
 * The tier editor's steps on a round policy (A3), and a tier in one plain sentence. The order of
 * the tiers is the order of the round: the engine (W2) reads it as it is saved.
 */
import type { Condition, Lang, Localized, PoolPurpose, RankKey, RoundPolicy, Tier } from '@pareto/parking';
import { conditionSentence, move, rankSentence, removeAt, replaceAt, ruleWords } from './rules.js';
import { plurals } from '@pareto/parking-ui';

export function newTier(policy: RoundPolicy, name: string, generalPoolId: string | undefined, generalPurpose?: PoolPurpose): Tier {
  let n = policy.tiers.length + 1;
  while (policy.tiers.some((t) => t.id === `tier-${n}`)) n++;
  return {
    id: `tier-${n}`,
    name: { fr: name },
    // Starts empty (T2, B3-04): everyone, no ranking yet; the desk adds rules rather than editing a guess.
    who: { all: [] },
    rankedBy: [],
    poolIds: generalPoolId ? [generalPoolId] : [],
    // K4: a new tier draws by purpose on every car park of the round.
    ...(generalPurpose ? { poolPurposes: [generalPurpose] } : {}),
    ifNotGranted: 'nextTier',
  };
}

export const addTier = (p: RoundPolicy, t: Tier): RoundPolicy => ({ ...p, tiers: [...p.tiers, t] });
export const removeTier = (p: RoundPolicy, i: number): RoundPolicy => ({ ...p, tiers: removeAt(p.tiers, i) });
export const moveTier = (p: RoundPolicy, i: number, by: -1 | 1): RoundPolicy => ({ ...p, tiers: move(p.tiers, i, by) });
/** Put a whole tier in place: fields it leaves out (a cleared cap) stay out. */
export const replaceTier = (p: RoundPolicy, i: number, t: Tier): RoundPolicy => ({ ...p, tiers: replaceAt(p.tiers, i, t) });
export const updateTier = (p: RoundPolicy, i: number, patch: Partial<Tier>): RoundPolicy => ({ ...p, tiers: replaceAt(p.tiers, i, { ...p.tiers[i]!, ...patch }) });

/** Drop the optional fields that were cleared, so the saved policy stays clean. */
export function setCap(t: Tier, kind: 'none' | 'spaces' | 'crews' | 'pct', n: number): Tier {
  const { cap: _old, ...rest } = t;
  return kind === 'none' ? rest : { ...rest, cap: { [kind]: n } };
}

export function setRank(keys: RankKey[], i: number, k: RankKey | null): RankKey[] {
  if (k === null) return removeAt(keys, i);
  if (i >= keys.length) return [...keys, k];
  return replaceAt(keys, i, k);
}

const CAP_WORDS: Record<Lang, { none: string; spaces: string; crews: string; pct: string }> = {
  en: { none: 'no cap', spaces: 'at most {n, plural, one {# space} other {# spaces}}', crews: 'at most {n, plural, one {# crew} other {# crews}}', pct: 'at most {n}% of the spaces' },
  fr: { none: 'sans plafond', spaces: 'au plus {n, plural, one {# place} other {# places}}', crews: 'au plus {n, plural, one {# équipage} other {# équipages}}', pct: 'au plus {n} % des places' },
  de: { none: 'ohne Obergrenze', spaces: 'höchstens {n, plural, one {# Platz} other {# Plätze}}', crews: 'höchstens {n, plural, one {# Fahrgemeinschaft} other {# Fahrgemeinschaften}}', pct: 'höchstens {n} % der Plätze' },
  it: { none: 'senza tetto', spaces: 'al massimo {n, plural, one {# posto} other {# posti}}', crews: 'al massimo {n, plural, one {# equipaggio} other {# equipaggi}}', pct: 'al massimo il {n}% dei posti' },
};

export function capSentence(t: Tier, lang: Lang): string {
  const w = CAP_WORDS[lang] ?? CAP_WORDS.fr;
  if (t.cap?.spaces !== undefined) return plurals(w.spaces, lang, { n: t.cap.spaces });
  if (t.cap?.crews !== undefined) return plurals(w.crews, lang, { n: t.cap.crews });
  if (t.cap?.pct !== undefined) return w.pct.replace('{n}', String(t.cap.pct));
  return w.none;
}

const TIER_WORDS: Record<Lang, { who: string; ranked: string; all: string; from: string; next: string; wait: string }> = {
  en: { who: 'Who: {who}.', ranked: 'Ranked by {rank}.', all: 'Everyone in it is attributed, not ranked.', from: 'Takes spaces from {pools}, {cap}.', next: 'If not attributed: falls to the next tier they qualify for.', wait: 'If not attributed: goes to the waitlist.' },
  fr: { who: 'Qui : {who}.', ranked: 'Classé par {rank}.', all: 'Tout le monde est accordé, sans classement.', from: 'Prend les places de {pools}, {cap}.', next: 'Si non accordé : passe au palier suivant où la personne remplit les conditions.', wait: 'Si non accordé : va sur la liste d’attente.' },
  de: { who: 'Wer: {who}.', ranked: 'Rangiert nach {rank}.', all: 'Alle erhalten einen Platz, ohne Rangliste.', from: 'Nimmt Plätze aus {pools}, {cap}.', next: 'Ohne Zuteilung: weiter zur nächsten Stufe, deren Bedingungen erfüllt sind.', wait: 'Ohne Zuteilung: auf die Warteliste.' },
  it: { who: 'Chi: {who}.', ranked: 'Ordinati per {rank}.', all: 'Tutti ricevono un posto, senza graduatoria.', from: 'Prende i posti da {pools}, {cap}.', next: 'Se non assegnato: passa al livello successivo per cui ha i requisiti.', wait: 'Se non assegnato: va in lista d’attesa.' },
};

/** The tier in plain sentences, as the desk reads it before saving. */
export function tierSentences(t: Tier, lang: Lang, poolName: (id: string) => string, names?: Record<string, string>, drawsFrom?: (t: Tier) => string[]): string[] {
  const w = TIER_WORDS[lang] ?? TIER_WORDS.fr;
  // K4: purposes ("carpool spaces, then yearly spaces") when the caller can name them, else pool ids.
  const list = drawsFrom ? drawsFrom(t) : t.poolIds.map(poolName);
  const pools = list.length ? list.join(`, ${ruleWords(lang).rank.then} `) : '–';
  return [
    w.who.replace('{who}', conditionSentence(t.who, lang, names)),
    t.grantAll ? w.all : w.ranked.replace('{rank}', rankSentence(t.rankedBy, lang)),
    w.from.replace('{pools}', pools).replace('{cap}', capSentence(t, lang)),
    t.ifNotGranted === 'waitlist' ? w.wait : w.next,
  ];
}

const ROW_WINDOW = 6;

/** The rows the table shows: all when short; else the top, around the cut-off, and the end. */
export function visibleRanks(n: number, cutOff: number | null, all: boolean): number[] {
  if (all || n <= 24) return Array.from({ length: n }, (_, i) => i);
  const keep = new Set<number>();
  for (let i = 0; i < Math.min(5, n); i++) keep.add(i);
  if (cutOff !== null) for (let i = Math.max(0, cutOff - ROW_WINDOW); i < Math.min(n, cutOff + ROW_WINDOW); i++) keep.add(i);
  for (let i = Math.max(0, n - 3); i < n; i++) keep.add(i);
  return [...keep].sort((a, b) => a - b);
}

/** A "who" with no rule left: everyone in the round meets it. */
export function isEveryone(c: Condition): boolean {
  return 'all' in c && c.all.every(isEveryone);
}

/**
 * The first tier before tier `i` whose "who" is everyone (R5, B3-04). People enter the round at the
 * first tier they meet, so everyone enters there: tier `i` gets nobody when that tier grants all or
 * sends the rest to the waitlist, else only the people it could not place.
 */
export function shadowedBy(policy: RoundPolicy, i: number): { index: number; nobody: boolean } | null {
  for (let j = 0; j < Math.min(i, policy.tiers.length); j++) {
    const x = policy.tiers[j]!;
    if (isEveryone(x.who)) return { index: j, nobody: !!x.grantAll || x.ifNotGranted === 'waitlist' };
  }
  return null;
}

/** The warning for a tier placed after an "Everyone" tier, or null (keys d.tiers.shadow*). */
export function shadowWords(policy: RoundPolicy, i: number, l: (x: Localized) => string, t: (k: string, v?: Record<string, string | number>) => string): string | null {
  const s = i < policy.tiers.length ? shadowedBy(policy, i) : null;
  if (!s) return null;
  return t(s.nobody ? 'd.tiers.shadowNobody' : 'd.tiers.shadowRest', { n: s.index + 1, name: l(policy.tiers[s.index]!.name) });
}
