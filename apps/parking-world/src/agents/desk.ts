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
import type { IsoDate, Round } from '@pareto/parking';
import type { Tool } from '../api.js';
import type { World } from '../model.js';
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
  constructor(
    private readonly w: World,
    private readonly leave: Set<string> = new Set(),
    private readonly user = 'desk-mobility',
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
      const r = stream(this.w.seed, 'desk', it.requestId, today);
      // A day or two before an answer.
      if (first === today && !it.reasons.includes('quota') && r.chance(0.7)) {
        bump('waiting');
        continue;
      }
      const choice = this.choose(it, r);
      if (!choice) {
        bump('open');
        continue;
      }
      const res = await tool.call<{ rejected: { why: string }[] }>('POST', '/api/desk/decide', this.user, { requestIds: [it.requestId], ...choice });
      if (res.status === 200 && !res.body.rejected.length) bump(choice.decision);
      else bump('refused');
    }
    return done;
  }

  private choose(it: Item, r: ReturnType<typeof stream>): { decision: string; reason?: string; document?: string; days?: IsoDate[] } | null {
    const can = new Set(it.expectedActions ?? []);
    const why = new Set(it.reasons);
    if (why.has('proofToCheck') && can.has('proofValid')) return r.chance(0.9) ? { decision: 'proofValid' } : { decision: 'askDocument', document: 'other', reason: 'The document is not readable' };
    if (why.has('spotCheck') && can.has('receiptOk')) {
      // W2: the world knows whether the pass bought covers the priced one (most do).
      return r.chance(0.94) ? { decision: 'receiptOk' } : null;
    }
    if (why.has('appeal') && can.has('rejectAppeal')) return r.chance(0.75) ? { decision: 'rejectAppeal', reason: 'No new fact in the appeal' } : { decision: 'upholdAppeal' };
    if (why.has('quota') && can.has('allowOverQuota')) return r.chance(0.7) ? { decision: 'allowOverQuota' } : { decision: 'refuseDays', reason: 'Quota reached this month' };
    if (why.has('carpoolPartner') && can.has('remindPartner')) return { decision: 'remindPartner' };
    if ((why.has('manualProcess') || why.has('tieAtCutOff')) && can.has('grant')) return r.chance(0.6) ? { decision: 'grant' } : { decision: 'waitlist' };
    return null;
  }
}
