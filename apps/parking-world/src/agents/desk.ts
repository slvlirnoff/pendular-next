/**
 * W2: the mobility desk by rules, 08:30 each working day. It works the to-do list of the Dashboard
 * (GET /api/desk/inbox) the way the user guide says, through POST /api/desk/decide.
 *
 * - Items already there when the world starts are the demo's stories: they stay for people (or the
 *   LLM actors of a hybrid run) to handle. `leave` adds more people to keep out.
 * - A new item waits a working day or two (a desk is not a robot), then gets the usual answer:
 *   proofs mostly valid, spot checks mostly fine, appeals mostly rejected, over-quota days mostly allowed.
 * - Anything the rules cannot answer stays open and is counted (`open`): that is what a person would do.
 */
import type { Grant, IsoDate, ParkingRequest, Round, SpacePool } from '@pareto/parking';
import { freePermitPool } from '@pareto/parking/contract';
import { parkOf } from './commuters.js';
import type { Tool } from '../api.js';
import type { Person, World } from '../model.js';
import { stream } from '../rng.js';

interface Item {
  requestId: string;
  employee: { id: string };
  reasons: string[];
  expectedActions?: string[];
  days?: IsoDate[];
}

export class Desk {
  /** Request id + reasons -> the day the desk first saw it. */
  private seen = new Map<string, IsoDate>();
  private start = new Set<string>();
  /** Documents asked for: the request's proof count then. The desk checks again only once a new one came. */
  private askedDoc = new Map<string, number>();
  constructor(
    private readonly w: World,
    private readonly leave: Set<string> = new Set(),
    private readonly user = 'desk-mobility',
    /** From this day new items stay open (the demo morning has work waiting); days over quota still get an answer. */
    private readonly quietFrom?: IsoDate,
  ) {}

  /** Remember what the demo had before the world started. */
  async init(tool: Tool): Promise<void> {
    for (const it of await this.items(tool)) this.start.add(it.requestId);
    // A yearly round already simulated before the world starts is the demo's draft: left to people.
    for (const r of tool.db.all('rounds') as Round[]) if (r.kind === 'yearly' && r.status === 'simulated') this.start.add(r.id);
  }

  private async items(tool: Tool): Promise<Item[]> {
    const r = await tool.call<{ items: Item[] }>('GET', '/api/desk/inbox', this.user);
    return r.status === 200 ? r.body.items : [];
  }

  /** `quotaOnly`: the 14:00 pass, days over quota asked for tomorrow, answered before the 15:00 round. */
  async work(tool: Tool, today: IsoDate, quotaOnly = false): Promise<Record<string, number>> {
    const done: Record<string, number> = { open: 0 };
    const bump = (k: string) => (done[k] = (done[k] ?? 0) + 1);
    // A yearly round that ran: simulate again, read the check, publish (the guide's steps).
    for (const round of quotaOnly ? [] : (tool.db.all('rounds') as Round[])) {
      if (round.kind !== 'yearly' || round.status !== 'simulated' || this.start.has(round.id) || Date.parse(round.runsAt) > Date.parse(tool.now)) continue;
      const sim = await tool.call<Round>('POST', `/api/rounds/${round.id}/run`, this.user);
      const simulationId = sim.body?.result?.simulationId;
      if (sim.status !== 200 || !simulationId) {
        bump('publishFailed');
        continue;
      }
      await tool.call('GET', `/api/rounds/${round.id}/prepublish`, this.user);
      const pub = await tool.call('POST', `/api/rounds/${round.id}/publish`, this.user, { simulationId, confirmOpenItems: true });
      bump(pub.status === 200 ? 'published' : 'publishFailed');
    }
    for (const it of await this.items(tool)) {
      if (quotaOnly && !it.reasons.includes('quota')) continue;
      if (this.start.has(it.requestId) || this.leave.has(it.employee.id)) {
        bump('kept');
        continue;
      }
      const key = `${it.requestId}|${it.reasons.join(',')}`;
      const first = this.seen.get(key) ?? (this.seen.set(key, today), today);
      if (this.quietFrom && first >= this.quietFrom && !it.reasons.includes('quota')) {
        bump('open');
        continue;
      }
      const r = stream(this.w.seed, 'desk', it.requestId, today);
      // A day or two before an answer.
      if (first === today && !it.reasons.includes('quota') && r.chance(0.7)) {
        bump('waiting');
        continue;
      }
      const asked = this.askedDoc.get(it.requestId);
      const nProofs = (tool.db.get('requests', it.requestId) as { proofs?: unknown[] } | undefined)?.proofs?.length ?? 0;
      if (asked !== undefined && nProofs <= asked) {
        bump('waitingDocument');
        continue;
      }
      const choice = this.choose(it, r, tool, asked !== undefined);
      if (!choice) {
        bump('open');
        continue;
      }
      const res = await tool.call<{ rejected: { why: string }[] }>('POST', '/api/desk/decide', this.user, { requestIds: [it.requestId], ...choice });
      if (res.status === 200 && !res.body.rejected.length) {
        bump(choice.decision);
        if (choice.decision === 'askDocument') this.askedDoc.set(it.requestId, nProofs);
        else this.askedDoc.delete(it.requestId);
      }
      else if (choice.decision === 'grant' && it.reasons.includes('lateRequest')) {
        // No space free after all: the waitlist, by rank.
        const again = await tool.call<{ rejected: unknown[] }>('POST', '/api/desk/decide', this.user, { requestIds: [it.requestId], decision: 'waitlist', waitlistAt: 'ranked' });
        bump(again.status === 200 && !again.body.rejected.length ? 'waitlist' : 'refused');
      } else {
        bump('refused');
        const why = res.status === 200 ? (res.body.rejected[0] as { why?: string } | undefined)?.why ?? '' : String(res.status);
        if (tool.log.refusals.filter((x) => x.route === `decide ${choice.decision}`).length < 3) tool.log.refusals.push({ at: tool.now, who: this.user, route: `decide ${choice.decision}`, status: res.status, error: why });
      }
    }
    return done;
  }

  private choose(it: Item, r: ReturnType<typeof stream>, tool: Tool, resent = false): Record<string, unknown> & { decision: string } | null {
    const can = new Set(it.expectedActions ?? []);
    const why = new Set(it.reasons);
    const req = tool.db.get('requests', it.requestId) as { offerId: string } | undefined;
    const p = this.w.people.get(it.employee.id);
    // A medical permit with its certificate: granted once the proof is read.
    if (req?.offerId === 'temporary-medical' && !why.has('proofToCheck') && can.has('grant')) return { decision: 'grant' };
    // The home could not be placed: the desk finds it (the world knows where the person lives).
    if (why.has('addressFailed') && can.has('fixAddress') && p?.home.location) return { decision: 'fixAddress', location: p.home.location, address: { address: p.home.street, postcode: p.home.postcode, town: p.home.town } };
    // A move that no longer meets the permit's rule: most keep it to the end of the period.
    if (why.has('addressChange') && can.has('keepAfterMove')) return r.chance(0.85) ? { decision: 'keepAfterMove' } : { decision: 'refuse', reason: 'Your new home is within the zone where the permit is not offered' };
    if (why.has('addressCorrected') && can.has('keepResult')) return { decision: 'keepResult' };
    // Asked after the round (a joiner, a move): a free space if there is one, else the waitlist by rank.
    // The desk keeps the reserve for appeals and needs: it grants only a space the round left free.
    if (why.has('lateRequest')) {
      const lr = req as ParkingRequest | undefined;
      const cp = lr?.carParkId ?? (p ? parkOf(p) : undefined);
      const from = lr?.period?.from && lr.period.from > tool.service.today() ? lr.period.from : tool.service.today();
      const free = cp && lr?.period ? freePermitPool(tool.db.all('pools') as SpacePool[], tool.db.all('grants') as Grant[], `${cp}-yearly`, cp, from, lr.period.to) === `${cp}-yearly` : false;
      return free && can.has('grant') ? { decision: 'grant', reason: 'A space the round left free' } : { decision: 'waitlist', waitlistAt: r.chance(0.7) ? 'ranked' : 'end' };
    }
    if (why.has('proofToCheck') && can.has('proofValid')) {
      const proofs = (req as { proofs?: { kind: string }[] } | undefined)?.proofs ?? [];
      // Nothing to read yet: ask for it. A document sent again after an ask is fine.
      if (!proofs.length) return { decision: 'askDocument', document: 'other', reason: 'Please add the document' };
      return resent || r.chance(0.9) ? { decision: 'proofValid' } : { decision: 'askDocument', document: proofs[0]!.kind, reason: 'The document is not readable' };
    }
    if (why.has('spotCheck') && can.has('receiptOk')) {
      const proofs = (req as { proofs?: { kind: string }[] } | undefined)?.proofs ?? [];
      if (!proofs.some((x) => x.kind === 'ptReceipt')) return { decision: 'askDocument', document: 'ptReceipt', reason: 'Please send the receipt of your pass' };
      // W2: the world knows whether the pass bought covers the priced one (most do).
      return r.chance(0.94) ? { decision: 'receiptOk' } : null;
    }
    if (why.has('appeal') && can.has('rejectAppeal')) return appealDecision(req as ParkingRequest | undefined, p);
    if (why.has('quota') && can.has('allowOverQuota')) return r.chance(0.7) ? { decision: 'allowOverQuota' } : { decision: 'refuseDays', reason: 'Quota reached this month' };
    if (why.has('carpoolPartner') && can.has('remindPartner')) return { decision: 'remindPartner' };
    if ((why.has('manualProcess') || why.has('tieAtCutOff')) && can.has('grant')) return r.chance(0.6) ? { decision: 'grant' } : { decision: 'waitlist' };
    return null;
  }
}

/**
 * Cyprien 13 Dec: the desk upholds an appeal only for a fact the round did not know, and says which.
 * Here that is children left off the form when, with them, the request meets the dependants tier
 * (PT 1.5 to 2 times the car time); everything else was already counted, and the reason says so.
 */
export function appealDecision(req: ParkingRequest | undefined, p: Person | undefined): { decision: string; reason: string } {
  const pt = p?.commute?.modes.pt?.minutes ?? 0;
  const car = p?.commute?.modes.car?.minutes ?? 0;
  const ratio = car ? pt / car : 0;
  const kids = !!p?.household.dependants && !(req?.declared?.dependants ?? 0);
  if (kids && ratio >= 1.5 && ratio <= 2) return { decision: 'upholdAppeal', reason: `Children not declared in the request. With them, the request meets the tier "Weak PT with dependants" (PT ${pt} min, car ${car} min).` };
  if (kids) return { decision: 'rejectAppeal', reason: `Children noted. With PT ${pt} min against ${car} min by car, the request still meets no need tier.` };
  if (p?.shift) return { decision: 'rejectAppeal', reason: 'The round already used your shift start from your work schedule.' };
  return { decision: 'rejectAppeal', reason: `The round already ranked your PT time (${pt} min against ${car} min by car). No new fact in the appeal.` };
}
