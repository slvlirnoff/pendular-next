/**
 * W0: the day loop. The world moves the tool's clock through the day and lets each group act at
 * its hour. The tool runs its own rounds and jobs as the clock passes them (daily round at 15:00).
 *
 *   07:30  arrive      people come (or not), cars fill the car parks
 *   08:30  desk        the desk works its to-do list (W2)
 *   09:00  trips       business trips, pool cars, visitors (W3)
 *   10:00  plan        releases and day requests for the next working day
 *   14:00  desk2       days over quota for tomorrow, before the 15:00 round
 *   17:30  evening     returns, claims (W3)
 */
import { shape } from './company.js';
import { addDays } from '@pareto/parking/dates';
import { tzOffset, workCalendar, type Booking, type IsoDate } from '@pareto/parking';
import type { Tool } from './api.js';
import type { World } from './model.js';
import { arrive, plan, usageOn, type DayStats, type ParkUsage } from './agents/commuters.js';
import { Desk } from './agents/desk.js';
import { ask } from './agents/requests.js';
import { Travel } from './agents/trips.js';
import { Life } from './agents/life.js';

export interface Step {
  at: string;
  name: string;
  run: (tool: Tool, w: World, day: IsoDate) => Promise<Record<string, unknown> | void>;
  /** Only on the company's working days (default). */
  always?: boolean;
}

export interface DayLog {
  date: IsoDate;
  working: boolean;
  arrive?: DayStats;
  /** The day's own bookings (not visitors) by status, at 07:30. */
  bookings?: Record<string, number>;
  /** Per car park at 07:30. */
  usage?: Record<string, ParkUsage>;
  steps: Record<string, Record<string, unknown>>;
  ran: string[];
}

/** The usual day. `desk` keeps who it saw when, so build the steps once per run. */
export async function defaultSteps(tool: Tool, w: World, leave = new Set<string>(), span?: { from: IsoDate; to: IsoDate; quietFrom?: IsoDate }): Promise<Step[]> {
  const desk = new Desk(w, leave, 'desk-mobility', span?.quietFrom);
  await desk.init(tool);
  const travel = new Travel(w, leave);
  const life = new Life(w, leave, span ?? { from: tool.now.slice(0, 10), to: addDays(tool.now.slice(0, 10), 30) });
  const steps: Step[] = [
    { at: '07:30', name: 'arrive', run: async () => undefined },
    { at: '08:00', name: 'go', run: (t, _w, d) => travel.go(t, d) },
    { at: '08:30', name: 'desk', run: (t, _w, d) => desk.work(t, d) },
    { at: '08:45', name: 'travelDesk', run: (t, _w, d) => travel.desk(t, d) },
    { at: '09:00', name: 'trips', run: (t, _w, d) => travel.plan(t, d) },
    { at: '09:15', name: 'deskLife', run: (t, _w, d) => life.desk(t, d) },
    { at: '09:20', name: 'facilities', run: (t, _w, d) => life.contractors(t, d) },
    { at: '09:30', name: 'go2', run: (t, _w, d) => travel.go(t, d) },
    { at: '10:00', name: 'plan', run: (t, w2, d) => plan(t, w2, d, leave) },
    { at: '11:00', name: 'ask', run: (t, w2, d) => ask(t, w2, d, leave) },
    { at: '11:30', name: 'life', run: (t, _w, d) => life.people(t, d) },
    { at: '12:30', name: 'go3', run: (t, _w, d) => travel.go(t, d) },
    { at: '14:00', name: 'desk2', run: (t, _w, d) => desk.work(t, d, true) },
    // HR closes last month's payroll on the first working day from the 5th (when the tool lets it).
    { at: '16:00', name: 'payroll', run: (t, _w, d) => closePayroll(t, d) },
    { at: '17:30', name: 'back', run: (t, _w, d) => travel.back(t, d) },
  ];
  // A company without the parking module (travel or fleet only): nobody books, releases or asks for a permit.
  return shape.parking ? steps : steps.filter((s) => s.name !== 'plan' && s.name !== 'ask');
}

export const at = (d: IsoDate, time: string) => `${d}T${time}:00${tzOffset(d, time, 'Europe/Zurich')}`;

export async function runWorld(tool: Tool, w: World, from: IsoDate, to: IsoDate, steps?: Step[], onDay?: (log: DayLog) => void): Promise<DayLog[]> {
  const cal = workCalendar(tool.service.config);
  const out: DayLog[] = [];
  steps ??= await defaultSteps(tool, w);
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const working = cal.isWorkingDay(d);
    const log: DayLog = { date: d, working, steps: {}, ran: [] };
    for (const s of steps) {
      if (!working && !s.always) continue;
      const when = at(d, s.at);
      if (Date.parse(when) > Date.parse(tool.now)) log.ran.push(...(await tool.clock(when)).filter((id) => !id.includes('daily') && !id.startsWith('RD')));
      if (s.name === 'arrive') {
        log.arrive = await arrive(tool, w, d);
        const by: Record<string, number> = {};
        for (const b of tool.db.all('bookings') as Booking[]) if (b.date === d && !b.visitor) by[b.status] = (by[b.status] ?? 0) + 1;
        log.bookings = by;
        log.usage = usageOn(tool, d, log.arrive.carsByPark);
      }
      else {
        const r = await s.run(tool, w, d);
        if (r) log.steps[s.name] = r;
      }
    }
    // End of the day: the clock passes the daily round (15:00) and the evening.
    log.ran.push(...(await tool.clock(at(d, '23:00'))).filter((id) => !id.includes('daily') && !id.startsWith('RD')));
    out.push(log);
    onDay?.(log);
  }
  return out;
}

/** Last month's payroll, closed by HR from the 5th (once: a closed month answers 409). */
async function closePayroll(tool: Tool, today: string): Promise<Record<string, number>> {
  if (Number(today.slice(8, 10)) < 5) return {};
  const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const month = d.toISOString().slice(0, 7);
  // Nothing to pay before the company used the tool.
  if (!(tool.db.all('grants') as { from: string }[]).some((g) => g.from <= `${month}-31`)) return {};
  if ((tool.db.all('payrollMonths') as { month: string; status: string }[]).some((m) => m.month === month && m.status === 'closed')) return {};
  // Months close in order: an earlier month still open with lines goes first.
  for (let back = 3; back >= 0; back--) {
    const m = new Date(`${month}-01T12:00:00Z`);
    m.setUTCMonth(m.getUTCMonth() - back);
    const id = m.toISOString().slice(0, 7);
    if ((tool.db.all('payrollMonths') as { month: string; status: string }[]).some((x) => x.month === id && x.status === 'closed')) continue;
    // Not the months before the company used the tool.
    if (back > 0 && !(tool.db.all('grants') as { from: string }[]).some((g) => g.from <= `${id}-31`)) continue;
    const res = await tool.call('POST', `/api/payroll/${id}/close`, 'desk-hr');
    if (back === 0) return { [res.status === 200 ? 'closed' : `refused${res.status}`]: 1 };
  }
  return {};
}
