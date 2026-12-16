/**
 * P7: payroll month close (M8) and statements (M10). The figures come from engine/payroll.ts on
 * the ledger; this file checks who calls and stores a closed month.
 *
 * HR is read only everywhere else; closing the month is the one change it makes (ROLE_ACCESS:
 * `hr.write = ['payroll']`). The mobility manager, finance and reception see it but cannot close.
 */
import { ROLE_ACCESS } from '@pareto/parking/contract';
import { closeMonth, closeProblem, payrollMonthView, payrollYear, statementOf } from '@pareto/parking';
import { HttpError, badRequest, type Service, type Who } from '../service.js';
import type { Handlers } from './router.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;

function monthParam(m: string | undefined): string {
  if (!m || !MONTH.test(m)) badRequest('month is YYYY-MM');
  return m!;
}
function yearOf(v: string | null | undefined, svc: Service): number {
  const y = v ?? svc.today().slice(0, 4);
  if (!YEAR.test(y)) badRequest('year is YYYY');
  return Number(y);
}

/** Who may close a payroll month: a desk user whose role writes payroll (ROLE_ACCESS: HR only). */
export function payrollWriter(svc: Service, w: Who): string {
  if (w.kind === 'anonymous') throw new HttpError(401, 'noUser', 'Name a desk user to close a month');
  if (w.kind === 'employee') throw new HttpError(403, 'deskOnly', 'This is for the mobility desk');
  if (ROLE_ACCESS[w.user.role]?.write.includes('payroll') !== true) throw new HttpError(403, 'readOnly', `${w.user.name} cannot close payroll months`);
  return w.user.id;
}

const CLOSE_MESSAGE = {
  alreadyClosed: 'This month is already closed; later decisions go into the next open month as corrections.',
  future: 'This month has not started yet.',
  previousOpen: 'Close the month before first: months close in order.',
} as const;

export const payrollRoutes: Handlers = {
  'GET /api/payroll/:month': ({ svc, who, params }) => {
    svc.deskRead(who);
    return payrollMonthView(monthParam(params.month), svc.payrollInputs());
  },
  'POST /api/payroll/:month/close': ({ svc, who, params }) => {
    const by = payrollWriter(svc, who);
    const month = monthParam(params.month);
    const inp = svc.payrollInputs();
    const problem = closeProblem(month, inp);
    if (problem) throw new HttpError(409, problem, CLOSE_MESSAGE[problem]);
    const closed = closeMonth(month, inp, by, svc.now);
    svc.db.put('payrollMonths', closed);
    const { lines: _lines, ...out } = closed;
    return out;
  },
  'GET /api/payroll/year/:year': ({ svc, who, params }) => {
    svc.deskRead(who);
    return payrollYear(yearOf(params.year, svc), svc.payrollInputs());
  },
  'GET /api/me/statement': ({ svc, who, query }) => {
    const e = svc.employeeOf(who);
    return statementOf(e.id, yearOf(query.get('year'), svc), svc.payrollInputsFor(e.id));
  },
  'GET /api/desk/people/:id/statement': ({ svc, who, params, query }) => {
    svc.deskRead(who);
    const e = svc.employee(params.id);
    return statementOf(e.id, yearOf(query.get('year'), svc), svc.payrollInputsFor(e.id));
  },
};
