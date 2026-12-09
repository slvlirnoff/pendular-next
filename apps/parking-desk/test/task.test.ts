import { describe, expect, it } from 'vitest';
import { ACTIONS_BY_REASON, CHECK_LINES, type AskedSummary } from '@pareto/parking/contract';
import type { InboxReason } from '@pareto/parking';
import { translator } from '@pareto/parking-ui';
import { T1 } from '../src/i18n/t1.js';
import { DICTS } from '../src/i18n.js';
import { actionHint, askedLine, bulkActions, cardOrder, dueState, OTHER_DECISIONS, tr } from '../src/lib/task.js';

const REASONS: InboxReason[] = ['manualProcess', 'proofToCheck', 'tieAtCutOff', 'addressFailed', 'appeal', 'carpoolPartner', 'quota', 'spotCheck'];
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('T1 words', () => {
  it('has the same keys and placeholders in the four languages', () => {
    const en = Object.keys(T1.en).sort();
    for (const l of ['fr', 'de', 'it'] as const) {
      expect(Object.keys(T1[l]).sort()).toEqual(en);
      for (const k of en) expect(params(T1[l][k]!), `${l} ${k}`).toEqual(params(T1.en[k]!));
    }
  });
  it('translates every key the API sends: why, checklist, standing, done, and every action', () => {
    const keys = [
      ...REASONS.map((r) => `inbox.why.${r}`),
      ...REASONS.flatMap((r) => Array.from({ length: CHECK_LINES[r] }, (_, i) => `inbox.check.${r}.${i + 1}`)),
      ...['tier', 'tierCut', 'waitlist', 'instant', 'firstCome', 'deskReview', 'pending'].map((k) => `inbox.standing.${k}`),
      ...['proofValid.round', 'proofValid.granted', 'proofValid.decide', 'proofValid.stays', 'proofInvalid.round', 'proofInvalid.refused', 'receiptOk', 'withdraw', 'upholdAppeal.reserve', 'upholdAppeal.waitlist', 'upholdAppeal.granted', 'upholdAppeal.held', 'rejectAppeal', 'allowOverQuota', 'allowOverQuota.partly', 'refuseDays', 'refuseDays.partly', 'refuseDays.refused', 'remindPartner', 'fixAddress.round', 'fixAddress.decide', 'fixAddress.stays', 'grant', 'refuse', 'waitlist', 'askDocument'].map((k) => `desk.done.${k}`),
      ...[...new Set([...Object.values(ACTIONS_BY_REASON).flat(), ...OTHER_DECISIONS])].map((a) => `d.act.${a}`),
    ];
    for (const k of keys) for (const l of ['fr', 'en', 'de', 'it'] as const) expect(DICTS[l][k], `${l} ${k}`).toBeTruthy();
  });
  it('falls back to the English the API sent for an unknown key', () => {
    const t = translator('de', DICTS);
    expect(tr(t, { key: 'inbox.standing.waitlist', params: { rank: 4 }, fallback: 'waitlist 4' })).toBe('Warteliste, Rang 4');
    expect(tr(t, { key: 'inbox.why.somethingNew', fallback: 'New reason' })).toBe('New reason');
  });
});

describe('task logic', () => {
  const t = translator('en', DICTS);
  it('says what was asked in one line', () => {
    const a: AskedSummary = { offerType: 'occasional', dates: ['2026-12-10', '2026-12-11'], part: 'am', carParkId: 'lhq-garage', partners: [{ employeeId: 'E-0006', name: 'Léo Barbey', confirmed: false, declined: false }] };
    const s = askedLine(a, t, 'en', () => 'Lausanne HQ garage', (n) => `CHF ${n}`);
    expect(s).toContain('Lausanne HQ garage');
    expect(s).toContain('Léo Barbey');
    expect(s.split(' · ')).toHaveLength(4);
  });
  it('offers in bulk only shared actions, never the address pin', () => {
    expect(bulkActions([{ expectedActions: ['receiptOk', 'withdraw', 'askDocument'] }, { expectedActions: ['proofValid', 'proofInvalid', 'askDocument'] }])).toEqual(['askDocument']);
    expect(bulkActions([{ expectedActions: ['fixAddress'] }, { expectedActions: ['fixAddress'] }])).toEqual([]);
  });
  it('says on the uphold button what it gives', () => {
    const task = { asked: { offerType: 'yearlyPermit' as const }, appealCapacity: { reserveFree: 2, carParkId: 'lhq-garage', waitlistLength: 30 } };
    expect(actionHint('upholdAppeal', { inOpenRound: false, permitOffer: true, task, carParkName: 'Garage' })).toEqual({ key: 'd.actHint.upholdAppeal.reserve', params: { n: 2, carPark: 'Garage' } });
    expect(actionHint('upholdAppeal', { inOpenRound: false, permitOffer: true, task: { ...task, appealCapacity: { ...task.appealCapacity, reserveFree: 0 } } })).toEqual({ key: 'd.actHint.upholdAppeal.waitlist', params: { n: 31 } });
    expect(actionHint('proofValid', { inOpenRound: true, permitOffer: true })!.key).toBe('d.actHint.proofValid.round');
    expect(actionHint('proofValid', { inOpenRound: false, permitOffer: false })!.key).toBe('d.actHint.proofValid.grant');
  });
  it('highlights due dates two days ahead and late ones', () => {
    expect(dueState('2026-12-11', '2026-12-09')).toBe('soon');
    expect(dueState('2026-12-08', '2026-12-09')).toBe('late');
    expect(dueState('2026-12-20', '2026-12-09')).toBeNull();
  });
  it('puts the proofs first for a proof, the appeal first for an appeal', () => {
    expect(cardOrder('proofToCheck')[0]).toBe('proofs');
    expect(cardOrder('spotCheck')[0]).toBe('proofs');
    expect(cardOrder('appeal')[0]).toBe('appeal');
    for (const r of REASONS) expect(new Set(cardOrder(r)).size).toBe(cardOrder(r).length);
  });
});
