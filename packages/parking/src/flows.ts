/**
 * Process flows (PF0, Cyprien 11 Dec): every process of the tool as a diagram, built from the tool's
 * rules (request routes, round engine, grant actions, appeals) and the company's configuration
 * (offers, tier policies, quotas, exclusivity groups, company settings, travel policy). The desk's
 * "How it works" page and each offer's Process tab draw them (apps/parking-desk FlowDiagram).
 *
 * A flow is a grid: nodes sit at a column and a row; edges say how they are routed. Texts are
 * `TextRef`s (keys `flow.*`, English fallback filled), so the desk shows them in its language.
 * Each flow lists the settings it read and where they are set.
 *
 * When a rule changes in the engine, the flow that draws it changes here too: the per-edge tests
 * (packages/parking/test/flows.test.ts) check the drawing against the rules it names.
 */
import type { CarPark, CompanyConfig, CompanyModules, Condition, ExclusivityGroup, Lang, Localized, Offer, RoundPolicy, Site, TextRef, Tier } from './types.js';
import type { TravelPolicy } from './fleet/types.js';
import { appealOf, appealDaysOf, proofTimingOf, quotaRuleOf, travelPolicyOf, modulesOf } from './config.js';
import { isDayOffer } from './sites.js';
import { routeOf } from './engine/routing.js';
import { policyIdOf, policyKindOf } from './policies.js';
import { isTemporaryOffer } from './engine/temporary.js';

export type FlowNodeKind = 'start' | 'step' | 'cfg' | 'dec' | 'ok' | 'wait' | 'end' | 'desk' | 'emp';
export type FlowRoute = 'h' | 'v' | 'hv' | 'vh' | 'vhv' | 'hvh' | 'R' | 'L' | 'B' | 'T';

export interface FlowNode {
  id: string;
  /** Grid column and row; `w` columns wide. */
  c: number;
  r: number;
  w?: number;
  kind: FlowNodeKind;
  text: TextRef;
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: TextRef;
  via?: FlowRoute;
  dashed?: boolean;
  /** Port offsets along the start and end sides, in px. */
  so?: number;
  eo?: number;
  /** Shift of the middle segment of an hvh / vhv route, in px. */
  mx?: number;
}

export interface FlowSetting {
  label: TextRef;
  value: TextRef;
  /** Offer, policy, company configuration, travel policy, or tool rule. */
  where: 'offer' | 'policy' | 'company' | 'travel' | 'tool';
}

export type FlowGroup = 'offers' | 'rounds' | 'grants' | 'people' | 'travel';

export interface Flow {
  id: string;
  group: FlowGroup;
  title: TextRef;
  offerId?: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  settings: FlowSetting[];
}

export interface FlowInput {
  lang: Lang;
  offers: Offer[];
  groups: ExclusivityGroup[];
  policies: RoundPolicy[];
  config: CompanyConfig;
  sites: Pick<Site, 'id' | 'name'>[];
  carParks: Pick<CarPark, 'id' | 'name' | 'siteId'>[];
  modules?: Partial<CompanyModules>;
}

// ---------------------------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------------------------

const fill = (s: string, p?: Record<string, string | number>) => (p ? s.replace(/\{(\w+)\}/g, (_, k: string) => (k in p ? String(p[k]) : `{${k}}`)) : s);

/** A flow text: key `flow.<key>`, the English fallback filled with its params. */
export function ft(key: string, en: string, params?: Record<string, string | number>): TextRef {
  return { key: `flow.${key}`, fallback: fill(en, params), ...(params ? { params } : {}) };
}

const n = (id: string, c: number, r: number, kind: FlowNodeKind, text: TextRef, w?: number): FlowNode => ({ id, c, r, kind, text, ...(w ? { w } : {}) });
const e = (from: string, to: string, label?: TextRef, via?: FlowRoute, x: Partial<FlowEdge> = {}): FlowEdge => ({ from, to, ...(label ? { label } : {}), ...(via ? { via } : {}), ...x });
const set = (label: TextRef, value: TextRef, where: FlowSetting['where']): FlowSetting => ({ label, value, where });

const YES = ft('yes', 'yes');
const NO = ft('no', 'no');

/** Leaf conditions of a rule (for "meets the offer's {n} rules"). */
export function ruleCount(c: Condition | null | undefined): number {
  if (!c) return 0;
  if ('all' in c) return c.all.reduce((a, x) => a + ruleCount(x), 0);
  if ('any' in c) return c.any.reduce((a, x) => a + ruleCount(x), 0);
  if ('not' in c) return ruleCount(c.not);
  return 1;
}

const outcomeText = (o: ReturnType<typeof appealOf>['onUphold']): TextRef =>
  o === 'reserveSpace' ? ft('uphold.reserveSpace', 'a reserve space, else top of the waitlist') : o === 'topOfWaitlist' ? ft('uphold.topOfWaitlist', 'top of the waitlist') : o === 'subsidy' ? ft('uphold.subsidy', 'the subsidy') : ft('uphold.grant', 'granted');

const UNIT_EN: Record<string, string> = { month: 'a month', day: 'a day', year: 'a year', oneOff: 'once', purchase: 'a purchase' };

const priceText = (o: Offer): TextRef => {
  const p = o.price;
  if (o.subsidy) {
    const s = o.subsidy;
    if (s.pct) return ft('price.subsidyPct', '{pct} % of the pass, at most CHF {cap}', { pct: s.pct, cap: s.capChf ?? 0 });
    const per = s.per ?? 'year';
    if (s.fixedChf) return ft(`price.subsidyFixed.${per}`, `CHF {chf} ${UNIT_EN[per] ?? ''}`.trim(), { chf: s.fixedChf });
    if (s.capChf) return ft('price.subsidyCap', 'up to CHF {chf}', { chf: s.capChf });
  }
  if (!p || p.unit === 'free') return ft('price.free', 'free');
  const byPark = !!p.byCarPark && Object.keys(p.byCarPark).length > 0;
  return ft(`price.${byPark ? 'byCarPark' : 'plain'}.${p.unit}`, `CHF {chf} ${UNIT_EN[p.unit] ?? ''}${byPark ? ' (by car park)' : ''}`, { chf: p.chf });
};

// ---------------------------------------------------------------------------------------------
// One offer: checks, path, outcomes, appeal
// ---------------------------------------------------------------------------------------------

/** The flow of one offer, from its settings and the rules that apply to its kind. */
export function offerFlow(o: Offer, x: FlowInput): Flow {
  const l = (v: Localized | undefined) => (v ? (v[x.lang] ?? v.fr ?? v.en ?? '') : '');
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const settings: FlowSetting[] = [];
  const day = isDayOffer(o);
  const route = routeOf(o);
  nodes.push(n('ask', 0, 0, 'start', day ? ft('o.askDays', 'Employee books days (or the desk for them)') : ft('o.ask', 'Employee asks (or the desk for them)')));
  let prev = 'ask';
  let row = 1;
  const check = (id: string, q: TextRef, no: TextRef, kind: FlowNodeKind = 'end', noLabel = NO) => {
    nodes.push(n(id, 0, row, 'dec', q), n(`${id}-x`, 1, row, kind, no));
    edges.push(e(prev, id, prev === 'ask' ? undefined : YES, 'v'), e(id, `${id}-x`, noLabel, 'h'));
    prev = id;
    row++;
  };
  // Tool rule: own site only (visitor days: any site).
  if (o.type !== 'visitor') check('site', ft('o.site', 'Car park at their site?'), ft('o.otherSite', 'Refused: other site'));
  const rules = ruleCount(o.eligibility);
  if (rules) check('rules', ft('o.rules', 'Meets the offer’s rules ({n})?', { n: rules }), ft('o.notEligible', 'Refused: the failing rule is shown'));
  if (isTemporaryOffer(o)) check('stay', ft('o.stay', 'Stay up to {n} days?', { n: o.maxStayDays! }), ft('o.tooLong', 'Refused: too long'));
  const group = o.exclusivityGroupId ? x.groups.find((g) => g.id === o.exclusivityGroupId) : undefined;
  if (group) {
    nodes.push(n('grp', 0, row, 'cfg', ft('o.group', 'One of “{group}”: another offer of it ends the day before', { group: l(group.name) })));
    edges.push(e(prev, 'grp', prev === 'ask' ? undefined : YES, 'v'));
    prev = 'grp';
    row++;
  }
  const q = quotaRuleOf(o, x.config);
  if (q.perMonth !== null) {
    check('quota', ft('o.quota', 'Within {n} days a month?', { n: q.perMonth }), q.overQuota === 'strict' ? ft('o.overStrict', 'Refused: over the quota') : ft('o.overDesk', 'Desk decides the extra days'), q.overQuota === 'strict' ? 'end' : 'desk');
  }
  if (o.requiresSurvey || x.config.surveyRequired) check('survey', ft('o.survey', 'Commute survey answered?'), ft('o.surveyFirst', 'Asked to answer the survey first'), 'emp');

  // The path the offer's process and documents give (routeOf).
  const R = row;
  const down = (id: string) => edges.push(e(prev, id, prev === 'ask' ? undefined : YES, 'v'));
  const policy = x.policies.find((p) => p.id === policyIdOf(o));
  const appeal = appealOf(o);
  let refusedId: string | undefined;
  let waitId: string | undefined;
  if (route === 'round' && day) {
    const runs = policy?.runsAt ?? x.config.dailyRoundAt;
    const left = policy?.leftoversUntil ?? x.config.leftoversUntil;
    nodes.push(
      n('before', 0, R, 'dec', ft('o.beforeRound', 'Asked before {time} the day before?', { time: runs })),
      n('round', 1, R, 'cfg', ft('o.dailyRound', 'Daily round at {time}: tiers of “{policy}”', { time: runs, policy: l(policy?.name) })),
      n('left', 1, R + 2, 'cfg', ft('o.leftovers', 'Spaces left: first come until {time}', { time: left })),
      n('dayok', 3, R, 'ok', ft('o.dayGranted', 'Day attributed (charged)')),
      n('daywait', 3, R + 1, 'wait', ft('o.dayWaitlist', 'Day waitlist')),
      n('late', 1, R + 3, 'end', ft('o.tooLate', 'After {time}: refused', { time: left })),
      // ST1 (Cyprien 15 Dec): the day's waiting list closes before the day starts.
      n('dayclosed', 3, R + 2, 'end', waitlistCloseText(x.config.waitlistClosesAt)),
    );
    down('before');
    edges.push(
      e('before', 'round', YES, 'h'),
      e('before', 'left', NO, 'vh'),
      e('round', 'dayok', undefined, 'h'),
      e('round', 'daywait', ft('o.notGranted', 'not attributed'), 'hvh', { mx: -14 }),
      e('left', 'dayok', ft('o.free', 'space free'), 'hvh', { so: -8, eo: 8, mx: 14 }),
      e('left', 'daywait', undefined, 'hv', { so: 8 }),
      e('left', 'late', ft('o.tooLateShort', 'too late'), 'v'),
      e('daywait', 'dayok', ft('o.freedBefore', 'space freed before it closes'), 'R'),
      e('daywait', 'dayclosed', ft('o.noneFreed', 'none freed'), 'v'),
    );
    waitId = 'daywait';
  } else if (route === 'round') {
    nodes.push(
      n('wait', 0, R, 'wait', ft('o.waitsRound', 'Waits for the yearly round of its site')),
      n('tiers', 1, R, 'cfg', ft('o.tiers', 'Tiers of “{policy}”', { policy: l(policy?.name) })),
      n('ok', 2, R, 'ok', ft('o.granted', 'Attributed')),
      n('wl', 2, R + 1, 'wait', ft('o.waitlist', 'Waitlist')),
      n('no', 2, R + 2, 'end', ft('o.refusedRules', 'Refused: not eligible')),
      // Cyprien 13 Dec: after publish, a free space goes to a late request at once; or the desk decides (policy).
      n('late', 0, R + 1, 'wait', policy?.lateRequests === 'desk' ? ft('o.lateDesk', 'Asked after the round: the desk attributes a free space or waitlists it (top, ranked or end)') : ft('o.lateEnd', 'Asked after the round closed: end of the waitlist')),
      n('pub', 1, R + 1, 'desk', ft('o.publish', 'Desk publishes the confirmed simulation')),
    );
    down('wait');
    edges.push(e('wait', 'tiers', undefined, 'h'), e('tiers', 'pub', undefined, 'v'), e('pub', 'ok', undefined, 'hvh', { so: -8 }), e('pub', 'wl', undefined, 'h', { so: 8, eo: 8 }), e('late', 'pub', undefined, 'h', { dashed: true }), e('pub', 'no', undefined, 'vh'), e('wl', 'ok', ft('o.promoted', 'space freed: first in line is attributed'), 'R'));
    waitId = 'wl';
    refusedId = 'no';
  } else if (route === 'partners') {
    nodes.push(
      n('inv', 0, R, 'emp', ft('o.invite', 'Driver invites colleagues from their matches')),
      n('wait', 1, R, 'wait', ft('o.waitPassenger', 'Waits for one passenger to confirm')),
      n('free', 2, R, 'dec', ft('o.spaceFree', 'Space free?')),
      n('ok', 3, R, 'ok', ft('o.carpoolGranted', 'Carpool space; passengers get a passenger attribution')),
      n('wl', 2, R + 1, 'wait', ft('o.waitlist', 'Waitlist')),
    );
    down('inv');
    edges.push(e('inv', 'wait', undefined, 'h'), e('wait', 'free', undefined, 'h'), e('free', 'ok', YES, 'h'), e('free', 'wl', NO, 'v'), e('wl', 'ok', ft('o.freedShort', 'space freed'), 'hv'));
    waitId = 'wl';
  } else if (route === 'firstCome') {
    nodes.push(n('free', 0, R, 'dec', ft('o.spaceFree', 'Space free?')), n('ok', 1, R, 'ok', day ? ft('o.dayGranted', 'Day attributed (charged)') : ft('o.granted', 'Attributed')), n('wl', 0, R + 1, 'wait', day ? ft('o.dayWaitlist', 'Day waitlist') : ft('o.waitlist', 'Waitlist')));
    down('free');
    edges.push(e('free', 'ok', YES, 'h'), e('free', 'wl', NO, 'v'), e('wl', 'ok', ft('o.freedShort', 'space freed'), 'hv'));
    waitId = 'wl';
  } else if (route === 'instant') {
    nodes.push(n('ok', 0, R, 'ok', ft('o.instant', 'Attributed at once')));
    down('ok');
  } else if (route === 'instantSpotCheck') {
    nodes.push(n('ok', 0, R, 'ok', ft('o.instant', 'Attributed at once')), n('spot', 1, R, 'desk', ft('o.spotCheck', 'Desk may check the document after')), n('wd', 2, R, 'end', ft('o.withdrawn', 'Not valid: withdrawn from that day')));
    down('ok');
    edges.push(e('ok', 'spot', undefined, 'h', { dashed: true }), e('spot', 'wd', undefined, 'h', { dashed: true }));
  } else if (route === 'deskChecksFirst') {
    nodes.push(n('chk', 0, R, 'desk', ft('o.checkFirst', 'Desk checks the document first')), n('ok', 1, R, 'ok', ft('o.granted', 'Attributed')), n('no', 1, R + 1, 'end', ft('o.refused', 'Refused')));
    down('chk');
    edges.push(e('chk', 'ok', ft('o.valid', 'valid'), 'h'), e('chk', 'no', ft('o.notValid', 'not valid'), 'vh'));
    refusedId = 'no';
  } else {
    nodes.push(n('desk', 0, R, 'desk', ft('o.deskDecides', 'Desk decides within {n} working days', { n: x.config.deskReviewWorkingDays })), n('ok', 1, R, 'ok', ft('o.granted', 'Attributed')), n('no', 1, R + 1, 'end', ft('o.refused', 'Refused')));
    down('desk');
    edges.push(e('desk', 'ok', undefined, 'h'), e('desk', 'no', undefined, 'vh'));
    refusedId = 'no';
    if (isTemporaryOffer(o)) {
      nodes.push(n('ext', 2, R, 'emp', ft('o.extend', 'Reminded 5 days before the end; may ask to extend')));
      edges.push(e('ok', 'ext', undefined, 'h', { dashed: true }));
    }
  }
  // Appeal (Q3: the offer's window; Q4: also against the desk ending or moving a permit).
  if (appeal.allowed && (refusedId || waitId)) {
    const at = nodes.find((z) => z.id === (refusedId ?? waitId))!;
    nodes.push(n('appeal', at.c + 1, at.r, 'desk', ft(`o.appeal.${appeal.onUphold}`, `Appeal within {days} days: upheld gives ${outcomeTextFallback(appeal.onUphold)}`, { days: appealDaysOf(o) })));
    edges.push(e(at.id, 'appeal', undefined, 'h', { dashed: true }));
    if (refusedId && waitId) edges.push(e(waitId, 'appeal', undefined, 'hv', { dashed: true }));
  }
  settings.push(set(ft('s.process', 'Process'), ft(`process.${o.process}`, PROCESS_EN[o.process]), 'offer'));
  settings.push(set(ft('s.price', 'Price'), priceText(o), 'offer'));
  if (rules) settings.push(set(ft('s.rules', 'Rules'), ft('s.nRules', '{n} conditions', { n: rules }), 'offer'));
  if (group) settings.push(set(ft('s.group', 'Exclusivity group'), ft('s.raw', '{v}', { v: l(group.name) }), 'company'));
  if (q.perMonth !== null) settings.push(set(ft('s.quota', 'Quota'), ft(q.overQuota === 'strict' ? 's.quotaStrict' : 's.quotaDesk', q.overQuota === 'strict' ? '{n} days a month, no more' : '{n} days a month, the desk decides beyond', { n: q.perMonth }), q.source === 'group' ? 'company' : 'offer'));
  if (o.documents.length) settings.push(set(ft('s.documents', 'Documents'), ft(proofTimingOf(o) === 'before' ? 's.docBefore' : 's.docAfter', proofTimingOf(o) === 'before' ? '{n} to send, checked before the attribution' : '{n} to send, may be checked after', { n: o.documents.length }), 'offer'));
  if (policy) settings.push(set(ft('s.policy', 'Tier policy'), ft('s.raw', '{v}', { v: l(policy.name) }), 'policy'));
  const exempt = q.perMonth !== null && policy ? quotaExemptText(policy, l) : undefined;
  if (exempt) settings.push(set(ft('s.quotaExempt', 'No quota'), exempt, 'policy'));
  settings.push(set(ft('s.appeal', 'Appeal'), appeal.allowed ? ft(`s.appealYes.${appeal.onUphold}`, `{days} days, upheld gives ${outcomeTextFallback(appeal.onUphold)}`, { days: appealDaysOf(o) }) : ft('s.appealNo', 'none: ask again'), 'offer'));
  if (o.requiresSurvey || x.config.surveyRequired) settings.push(set(ft('s.survey', 'Survey first'), ft('yes', 'yes'), o.requiresSurvey ? 'offer' : 'company'));
  return { id: `offer-${o.id}`, group: 'offers', title: ft('s.raw', '{v}', { v: l(o.name) }), offerId: o.id, nodes, edges, settings };
}

const PROCESS_EN: Record<Offer['process'], string> = { instant: 'Instant', firstCome: 'First come', tieredRound: 'Tiered round', deskReview: 'Desk review' };

function outcomeTextFallback(o: ReturnType<typeof appealOf>['onUphold']): string {
  return outcomeText(o).fallback!;
}

// ---------------------------------------------------------------------------------------------
// Rounds: the tiers of each policy
// ---------------------------------------------------------------------------------------------

function tierText(t: Tier, i: number, l: (v: Localized) => string): TextRef {
  const cap = t.cap?.spaces ?? t.cap?.pct ?? t.cap?.crews;
  const capKind = t.cap?.spaces ? 'Spaces' : t.cap?.pct ? 'Pct' : t.cap?.crews ? 'Crews' : '';
  const capEn = { Spaces: ', at most {cap} spaces', Pct: ', at most {cap} %', Crews: ', at most {cap} crews', '': '' }[capKind];
  const how = t.grantAll ? 'all' : t.score ? 'score' : 'ranked';
  const howEn = { all: 'everyone first, then the waitlist', score: 'ranked by score, cut at the spaces left', ranked: 'ranked, cut at the spaces left' }[how];
  return ft(`tier.${how}${capKind}`, `T{i} {name}: ${howEn}${capEn}`, { i: i + 1, name: l(t.name), ...(cap !== undefined ? { cap } : {}) });
}

/** Cyprien 14 Dec: "T1 to T3 (Shift): no monthly quota", when the daily policy names a quota-exempt tier. */
function quotaExemptText(p: RoundPolicy, l: (v: Localized | undefined) => string): TextRef | undefined {
  const i = p.quotaExemptUpToTierId ? p.tiers.findIndex((t) => t.id === p.quotaExemptUpToTierId) : -1;
  if (i < 0) return undefined;
  return ft('s.quotaExemptTiers', 'T1 to T{i} ({name}): no monthly quota, they wait on the waitlist', { i: i + 1, name: l(p.tiers[i]!.name) });
}

/** A round policy: tiers in order, who is granted, what follows. */
export function policyFlow(p: RoundPolicy, x: FlowInput): Flow {
  const l = (v: Localized | undefined) => (v ? (v[x.lang] ?? v.fr ?? v.en ?? '') : '');
  const daily = policyKindOf(p, x.offers) === 'daily';
  const nodes: FlowNode[] = [n('reqs', 0, 0, 'start', daily ? ft('r.dailyReqs', 'Days asked before the round') : ft('r.yearlyReqs', 'Requests of the round (eligible)'))];
  const edges: FlowEdge[] = [];
  p.tiers.forEach((t, i) => {
    nodes.push(n(`t${i}`, 1, i, t.grantAll ? 'ok' : 'cfg', tierText(t, i, l), 2));
    edges.push(i === 0 ? e('reqs', 't0', undefined, 'h') : e(`t${i - 1}`, `t${i}`, p.tiers[i - 1]!.ifNotGranted === 'nextTier' ? ft('r.next', 'not in it, or not attributed') : ft('r.notIn', 'not in it'), 'v'));
    edges.push(e(`t${i}`, 'ok', undefined, 'hv', { so: 0 }));
  });
  const last = p.tiers.length;
  nodes.push(
    n('ok', 4, 0, 'ok', daily ? ft('o.dayGranted', 'Day attributed (charged)') : ft('o.granted', 'Attributed')),
    n('wl', 1, last, 'wait', ft('r.waitlist', 'Waitlist, ranked as the tiers'), 2),
    n('tie', 4, last, 'cfg', ft(`r.tie.${p.tieBreak ?? x.config.tieBreak}`, (p.tieBreak ?? x.config.tieBreak) === 'seniority' ? 'Ties: seniority, then a seeded lottery' : 'Ties: seeded lottery')),
  );
  edges.push(e(`t${last - 1}`, 'wl', ft('r.notGranted', 'not attributed'), 'v'));
  if (!daily) {
    nodes.push(n('pub', 4, last + 1, 'desk', ft('r.publish', 'Desk confirms the simulation and publishes; appeals untouched')));
    edges.push(e('tie', 'pub', undefined, 'v', { dashed: true }));
  } else {
    nodes.push(n('left', 1, last + 1, 'cfg', ft('o.leftovers', 'Spaces left: first come until {time}', { time: p.leftoversUntil ?? x.config.leftoversUntil }), 2));
    edges.push(e('wl', 'left', undefined, 'v', { dashed: true }));
  }
  const settings: FlowSetting[] = [
    set(ft('s.tiers', 'Tiers'), ft('s.nTiers', '{n} tiers, {all} not ranked', { n: p.tiers.length, all: p.tiers.filter((t) => t.grantAll).length }), 'policy'),
    set(ft('s.tieBreak', 'Ties'), ft(`r.tie.${p.tieBreak ?? x.config.tieBreak}`, (p.tieBreak ?? x.config.tieBreak) === 'seniority' ? 'Ties: seniority, then a seeded lottery' : 'Ties: seeded lottery'), p.tieBreak ? 'policy' : 'company'),
  ];
  const ex = quotaExemptText(p, l);
  if (daily && ex) settings.push(set(ft('s.quotaExempt', 'No quota'), ex, 'policy'));
  if (daily) settings.push(set(ft('s.waitlistCloses', 'Waiting list closes'), x.config.waitlistClosesAt ? ft('s.closesDayBefore', 'at {time} the day before', { time: x.config.waitlistClosesAt }) : ft('s.closesSlotStart', 'when the slot starts'), 'company'));
  if (daily) settings.push(set(ft('s.dailyAt', 'Daily round'), ft('s.dailyTimes', 'at {at} the day before, leftovers until {until}', { at: p.runsAt ?? x.config.dailyRoundAt, until: p.leftoversUntil ?? x.config.leftoversUntil }), p.runsAt ? 'policy' : 'company'));
  return { id: `policy-${p.id}`, group: 'rounds', title: ft('s.raw', '{v}', { v: l(p.name) }), nodes, edges, settings };
}

// ---------------------------------------------------------------------------------------------
// Tool processes read with the company's settings
// ---------------------------------------------------------------------------------------------

function grantFlow(x: FlowInput): Flow {
  return {
    id: 'grant',
    group: 'grants',
    title: ft('g.title', 'A space or subsidy over time'),
    nodes: [
      n('start', 0, 1, 'start', ft('g.starting', 'Starting (from a future date)')),
      n('act', 1, 1, 'ok', ft('g.active', 'Active')),
      n('sus', 1, 2, 'wait', ft('g.suspended', 'Suspended: leave, carpool ride (no fee)')),
      n('ren', 1, 0, 'step', ft('g.renewed', 'Next period: renewed, or the next round')),
      n('desk', 2, 2, 'desk', ft('g.deskActions', 'Desk: vehicle, move, suspend, end, terms, review date')),
      n('end', 3, 1, 'end', ft('g.ended', 'Ended: period over, switched, returned, leaver, moved, condition unmet, withdrawn'), 2),
      n('ap', 3, 2, 'desk', ft('g.appeal', 'Desk ended or moved it: appeal within the offer’s days; upheld = reverted')),
    ],
    edges: [e('start', 'act', undefined, 'h'), e('act', 'sus', ft('g.suspendResume', 'suspend, resume'), 'v', { so: 20, eo: 20 }), e('sus', 'act', undefined, 'v', { so: -20, eo: -20 }), e('act', 'ren', undefined, 'v'), e('act', 'end', undefined, 'h'), e('desk', 'ap', undefined, 'h', { dashed: true }), e('ap', 'act', ft('g.reverted', 'upheld'), 'vhv', { dashed: true })],
    settings: [set(ft('s.appealDefault', 'Appeal window when the offer names none'), ft('s.days', '{n} days', { n: 14 }), 'tool')],
  };
}

function releaseFlow(x: FlowInput): Flow {
  const c = x.config.releaseCredit;
  return {
    id: 'release',
    group: 'grants',
    title: ft('rel.title', 'Releasing a day'),
    nodes: [
      n('h', 0, 0, 'start', ft('rel.holder', 'Space holder releases a day')),
      n('cr', 1, 0, 'cfg', c.onlyWhenRebooked ? ft('rel.creditRebooked', 'Credit CHF {chf} if someone parks there', { chf: c.chf }) : ft('rel.credit', 'Credit CHF {chf} on release', { chf: c.chf })),
      n('pool', 2, 0, 'step', ft('rel.pool', 'Day goes to the occasional pool, given out last')),
      n('undo', 1, 1, 'emp', ft('rel.undo', 'Undo while nobody took it')),
    ],
    edges: [e('h', 'cr', undefined, 'h'), e('cr', 'pool', undefined, 'h'), e('h', 'undo', undefined, 'vh', { dashed: true })],
    settings: [set(ft('s.credit', 'Release credit'), ft('s.chf', 'CHF {chf}', { chf: c.chf }), 'company'), set(ft('s.onlyRebooked', 'Only when rebooked'), c.onlyWhenRebooked ? YES : NO, 'company')],
  };
}

function deskOfferFlow(x: FlowInput): Flow {
  const d = x.config.acceptWithinDays;
  return {
    id: 'deskOffer',
    group: 'grants',
    title: ft('do.title', 'A space the desk offers'),
    nodes: [
      n('d', 0, 0, 'desk', ft('do.offers', 'Desk offers a car park (and days) on a request')),
      n('a', 1, 0, 'dec', ft('do.answer', 'Answered within {n} days?', { n: d })),
      n('ok', 2, 0, 'ok', ft('do.accepted', 'Accepted: attributed')),
      n('back', 2, 1, 'desk', ft('do.back', 'Declined or not answered: back to the desk')),
    ],
    edges: [e('d', 'a', undefined, 'h'), e('a', 'ok', ft('do.yesAccept', 'accepted'), 'h'), e('a', 'back', ft('do.noAnswer', 'declined, or no answer'), 'vh')],
    settings: [set(ft('s.accept', 'Days to answer a space offered'), ft('s.days', '{n} days', { n: d }), 'company')],
  };
}

function carpoolFlow(x: FlowInput): Flow {
  const c = x.config.carpool;
  return {
    id: 'crew',
    group: 'grants',
    title: ft('cp.title', 'A carpool crew'),
    nodes: [
      n('f', 0, 0, 'wait', ft('cp.forming', 'Forming: driver invited passengers')),
      n('a', 2, 0, 'ok', ft('cp.active', 'Riding: carpool rate, from {min} people', { min: c.crewMin })),
      n('g', 4, 0, 'wait', ft('cp.grace', 'Driver alone: {n} days at the carpool rate', { n: c.graceDays })),
      n('s', 4, 1, 'end', ft('cp.standard', 'Standard price to 31 December, not renewed')),
      n('r', 2, 1, 'step', ft('cp.renew', 'Renewed each 1 January while someone rides')),
      n('p', 0, 1, 'emp', ft('cp.passenger', 'Passenger’s own space on leave while riding')),
    ],
    edges: [e('f', 'a', ft('cp.confirms', 'a passenger confirms'), 'h'), e('a', 'g', ft('cp.lastLeaves', 'last passenger leaves'), 'h'), e('g', 's', ft('cp.graceOver', 'grace over'), 'v'), e('g', 'a', ft('cp.newPassenger', 'new passenger'), 'T'), e('a', 'r', undefined, 'v', { dashed: true })],
    settings: [set(ft('s.crewMin', 'Crew size from'), ft('s.raw', '{v}', { v: c.crewMin }), 'company'), set(ft('s.grace', 'Grace days'), ft('s.days', '{n} days', { n: c.graceDays }), 'company')],
  };
}

function appealFlow(x: FlowInput): Flow {
  void x;
  return {
    id: 'appeal',
    group: 'grants',
    title: ft('ap.title', 'Appeals'),
    nodes: [
      n('p', 0, 0, 'step', ft('ap.published', 'Published decision: refused or waitlisted')),
      n('g', 0, 1, 'step', ft('ap.deskChange', 'Desk ended or moved a space')),
      n('a', 1, 0, 'emp', ft('ap.appeals', 'Employee appeals within the offer’s days (with documents, or a wrong address)'), 1),
      n('d', 2, 0, 'dec', ft('ap.desk', 'Desk decides')),
      n('up', 3, 0, 'ok', ft('ap.upheld', 'Upheld: what the offer gives (attribution, subsidy, reserve space, top of the waitlist) or the change reverted')),
      n('rj', 3, 1, 'end', ft('ap.rejected', 'Rejected: the decision stands')),
      // Cyprien 11 Dec: a request the desk refused before its round ran goes back in that round.
      n('pr', 0, 2, 'step', ft('ap.beforeRound', 'Desk refused it before the round ran')),
      n('ro', 3, 2, 'ok', ft('ap.backInRound', 'Upheld before the round runs: back in the round, ranked like the others')),
    ],
    edges: [e('p', 'a', undefined, 'h'), e('g', 'a', undefined, 'hv'), e('pr', 'a', undefined, 'hv'), e('a', 'd', undefined, 'h'), e('d', 'up', undefined, 'h'), e('d', 'rj', undefined, 'vh'), e('d', 'ro', undefined, 'vh')],
    settings: [set(ft('s.late', 'A request made after the round'), ft('s.noAppealLate', 'end of the waitlist, no appeal'), 'tool')],
  };
}

function addressFlow(x: FlowInput): Flow {
  void x;
  return {
    id: 'address',
    group: 'people',
    title: ft('ad.title', 'Addresses'),
    nodes: [
      n('fix', 0, 0, 'emp', ft('ad.fix', 'Employee: “my address on record is wrong”')),
      n('src', 0, 1, 'step', ft('ad.sources', 'Appeal with an address, HR file, doubtful geocode')),
      n('chk', 1, 0, 'desk', ft('ad.check', 'Desk: address to check (ask the employee or HR)')),
      n('set', 2, 0, 'ok', ft('ad.set', 'Desk sets the address: commute computed again')),
      n('keep', 2, 1, 'end', ft('ad.keep', 'Kept as is, with a reason')),
      n('mv', 0, 2, 'emp', ft('ad.move', 'Employee reports a move with its date')),
      n('ap', 1, 2, 'desk', ft('ad.approve', 'Desk approves')),
      n('on', 2, 2, 'step', ft('ad.onDate', 'New home on the move date; rounds read the home on their first day')),
      n('re', 3, 2, 'desk', ft('ad.recheck', 'Requests and spaces whose rules no longer pass go to the desk')),
    ],
    edges: [e('fix', 'chk', undefined, 'h'), e('src', 'chk', undefined, 'hv'), e('chk', 'set', undefined, 'h'), e('chk', 'keep', undefined, 'vh', { so: 20 }), e('mv', 'ap', undefined, 'h'), e('ap', 'on', undefined, 'h'), e('on', 're', undefined, 'h')],
    settings: [set(ft('s.subsidyKept', 'Subsidies after an address change'), ft('s.notRecomputed', 'not computed again'), 'tool')],
  };
}

function claimFlow(t: TravelPolicy): Flow {
  return {
    id: 'claim',
    group: 'travel',
    title: ft('cl.title', 'A travel claim'),
    nodes: [
      n('trip', 0, 0, 'start', ft('cl.trip', 'Business trip planned (policy mode shown first)')),
      n('send', 1, 0, 'dec', ft('cl.within', 'Sent within {n} days?', { n: t.claims.withinDays })),
      n('ref', 2, 0, 'dec', ft('cl.ref', 'Within {pct} % of the route planner price?', { pct: t.claims.autoApproveWithinPct })),
      n('ok', 3, 0, 'ok', ft('cl.ok', 'Approved on sending, paid with the salary')),
      n('desk', 3, 1, 'desk', ft('cl.desk', 'Desk decides each item')),
      n('late', 1, 1, 'end', ft('cl.late', 'Late: the desk decides')),
    ],
    edges: [e('trip', 'send', undefined, 'h'), e('send', 'ref', YES, 'h'), e('ref', 'ok', YES, 'h'), e('ref', 'desk', NO, 'vh'), e('send', 'late', NO, 'v')],
    settings: [set(ft('s.claimDays', 'Claims within'), ft('s.days', '{n} days', { n: t.claims.withinDays }), 'travel'), set(ft('s.autoPct', 'Approved on sending within'), ft('s.pct', '{n} %', { n: t.claims.autoApproveWithinPct }), 'travel')],
  };
}

function fleetFlow(t: TravelPolicy): Flow {
  // Licence check at pick-up (Cyprien 14 Dec): anyone books; the desk sees the licence before the key is handed over.
  const lc = t.fleet.licenceCheck ?? { recheckMonths: 12, deadline: { workingDaysBefore: 1, at: '17:00' } };
  return {
    id: 'fleet',
    group: 'travel',
    title: ft('fl.title', 'A fleet vehicle booking'),
    nodes: [
      n('ok', 0, 0, 'ok', ft('fl.confirmed', 'Confirmed (up to {n} days)', { n: t.fleet.maxBookingDays })),
      n('lic', 1, 0, 'dec', ft('fl.licenceChecked', 'Licence seen by the desk in the last {n} months, not expired?', { n: lc.recheckMonths })),
      n('show', 1, 1, 'dec', ft('fl.licenceShown', 'Licence shown to the desk before pick-up?')),
      n('none', 1, 2, 'end', ft('fl.notPickedUp', 'No key: not picked up, nothing charged')),
      n('out', 2, 0, 'step', ft('fl.out', 'Check-out: km, energy')),
      n('back', 3, 0, 'step', ft('fl.back', 'Returned')),
      n('dmg', 3, 1, 'desk', ft('fl.damage', 'Damage reported: the desk follows up')),
      n('blk', 0, 1, 'desk', ft('fl.block', 'Vehicle blocked: booking moved or cancelled')),
    ],
    edges: [e('ok', 'lic', undefined, 'h'), e('lic', 'out', YES, 'h'), e('lic', 'show', NO, 'v'), e('show', 'out', YES, 'hv'), e('show', 'none', NO, 'v'), e('out', 'back', undefined, 'h'), e('back', 'dmg', undefined, 'v', { dashed: true }), e('blk', 'ok', undefined, 'v', { dashed: true })],
    settings: [
      set(ft('s.maxDays', 'Longest booking'), ft('s.days', '{n} days', { n: t.fleet.maxBookingDays }), 'travel'),
      set(ft('s.licenceRecheck', 'Licence seen again after'), ft('s.months', '{n} months', { n: lc.recheckMonths }), 'travel'),
      set(ft('s.licenceBy', 'Licence to show by'), ft('s.workingDaysAt', '{n} working days before, {at}', { n: lc.deadline.workingDaysBefore, at: lc.deadline.at }), 'travel'),
    ],
  };
}

/** Every flow of the company: one per active offer, one per round policy, then the tool processes it uses. */
export function processFlows(x: FlowInput): Flow[] {
  const out: Flow[] = [];
  for (const o of x.offers) if (o.active) out.push(offerFlow(o, x));
  for (const p of x.policies) if (x.offers.some((o) => o.active && (o.roundPolicyId === p.id || Object.values(o.roundPolicyBySite ?? {}).includes(p.id)))) out.push(policyFlow(p, x));
  out.push(grantFlow(x), deskOfferFlow(x));
  if (x.offers.some((o) => o.active && o.type === 'release')) out.push(releaseFlow(x));
  if (x.offers.some((o) => o.active && o.type === 'carpool')) out.push(carpoolFlow(x));
  out.push(appealFlow(x), addressFlow(x));
  const travel = travelPolicyOf(x.config);
  const mods = { ...modulesOf(x.config), ...x.modules };
  if (mods.travelExpense) out.push(claimFlow(travel));
  if (mods.fleet) out.push(fleetFlow(travel));
  return out;
}

/** ST1: the end of a day's waiting list, as the flow reads it. */
function waitlistCloseText(closesAt: string | null | undefined) {
  return closesAt ? ft('o.closedDayBefore', 'Closed at {time} the day before: no space', { time: closesAt }) : ft('o.closedSlotStart', 'Closed when the slot starts: no space');
}
