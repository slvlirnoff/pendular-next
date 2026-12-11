/**
 * P3 (M4, right): what a person holds and the desk's actions on it, each from a date with its
 * effect spelled out (fee, gate list, waitlist). "Check" runs the action as a dry run; "Confirm"
 * saves it. Used on A2 (request detail) and, later, on the person page (P1).
 */
import { useAccess } from '../lib/roles.js';
import { useRouteIf } from '../lib/data.js';
import { fmtMonth } from '../lib/person.js';
import { useState } from 'react';
import { grantText, type Grant, type GrantActionKind } from '@pareto/parking';
import type { GrantActionBody, GrantActionResult } from '@pareto/parking/contract';
import { formatChf, Show, useApi, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import { useAction, useCompany, useIsHr, useReadOnly, useRoWhy } from '../lib/data.js';
import { DocSelect } from '../screens/Inbox.js';
import type { DocumentKind } from '@pareto/parking';
import { fmtDate } from '../lib/format.js';
import { DeskNote } from './DeskNote.js';

/**
 * Actions with a form (conditionMet is one click; terms edits until, review and condition, P9).
 * G2 (Cyprien 10 Dec): the review date is edited under Edit terms, so it has no button of its own.
 */
export const SHOWN: GrantActionKind[] = ['end', 'terms', 'move', 'changeVehicle', 'suspend', 'resume', 'conditionMet'];
type IfMissing = 'remind' | 'remindThenEnd' | 'askDesk';

/** Car parks a move can go to: the grant's site only (staff never park at the other site, PR 92). */
export function movableCarParks(company: ReturnType<typeof useCompany>, g: Pick<Grant, 'carParkId'>) {
  const siteId = company?.carParks.find((c) => c.id === g.carParkId)?.siteId;
  return (company?.carParks ?? []).filter((c) => c.kind !== 'external' && (!siteId || c.siteId === siteId));
}

/** The buttons a grant shows: Move only when its site has another car park. */
export function shownActions(actions: GrantActionKind[], company: ReturnType<typeof useCompany>, g: Pick<Grant, 'carParkId'>): GrantActionKind[] {
  return SHOWN.filter((a) => actions.includes(a) && (a !== 'move' || movableCarParks(company, g).some((c) => c.id !== g.carParkId)));
}

/**
 * B8 (from the B5 review): HR changes only long leaves on a grant (suspend, resume); the other
 * buttons are hidden for HR instead of opening a read-only form the API refuses.
 */
export function useRoleActions(actions: GrantActionKind[]): GrantActionKind[] {
  const hr = useIsHr();
  // R2 (run 5 A-01): a role that decides nothing (auditor, finance, viewer) sees no grant action.
  const readOnly = useReadOnly();
  return hr ? actions.filter((a) => a === 'suspend' || a === 'resume') : readOnly ? [] : actions;
}

export function GrantActions({ grantId, firstName }: { grantId: string; firstName: string }) {
  const res = useRoute('GET /api/grants/:id', { params: { id: grantId } });
  return <Show res={res}>{(d) => <GrantCard g={d.grant} actions={d.actions} offerName={d.offer.name} firstName={firstName} />}</Show>;
}

function GrantCard({ g, actions, offerName, firstName }: { g: Grant; actions: GrantActionKind[]; offerName: Record<string, string | undefined>; firstName: string }) {
  const { t, l, lang } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const company = useCompany();
  const cp = (id?: string) => company?.carParks.find((c) => c.id === id)?.name ?? id ?? '';
  const [open, setOpen] = useState<GrantActionKind | null>(null);
  const roleActions = useRoleActions(shownActions(actions, company, g));
  const end = g.endedOn ?? g.to;
  const line = [
    l(offerName as never),
    g.carParkId ? `${cp(g.carParkId)}${g.space ? ` · ${g.space}` : ''}` : null,
    g.plate ?? null,
    g.priceChf !== undefined ? t('d.p3.perMonth', { chf: formatChf(g.priceChf, lang) }) : null,
    `${fmtDate(g.from, lang, 0)} – ${fmtDate(end, lang, 0)}`,
  ].filter(Boolean);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--line, #ddd)', paddingTop: 8 }}>
      <b>{line.join(' · ')}</b>
      <span className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {g.reviewOn ? <span>{t('d.p3.reviewOn', { date: fmtDate(g.reviewOn, lang, 0) })}</span> : null}
        {g.condition ? <span>{g.condition.metAt ? t('d.p3.conditionMet', { doc: t(`d.doc.${g.condition.document}`) }) : t('d.p3.conditionOpen', { doc: g.condition.text || t(`d.doc.${g.condition.document}`), date: fmtDate(g.condition.by, lang, 0) })}</span> : null}
        {(g.suspensions ?? []).map((s) => (
          <span key={s.from}>
            {t('d.p3.suspended', { from: fmtDate(s.from, lang, 0), to: fmtDate(s.to, lang, 0), reason: s.reason })}
            {s.carriesTo ? ` ${t('d.b5.carries', { date: fmtDate(s.carriesTo, lang, 0) })}` : ''}
          </span>
        ))}
      </span>
      {g.changes?.length ? (
        <details>
          <summary style={{ cursor: 'pointer' }}>{t('d.p3.changes', { n: g.changes.length })}</summary>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {g.changes.map((c, i) => (
              <li key={i}>
                {l(grantText(c.text, today))} <span className="pd-k">{fmtDate(c.at.slice(0, 10), lang, 0)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {roleActions.map((a) => (
          <button key={a} type="button" className={`pd-btn${open === a ? ' pri' : ''}`} onClick={() => setOpen(open === a ? null : a)}>
            {t(`d.p3.act.${a}`)}
          </button>
        ))}
      </span>
      {open ? <ActionForm key={open} g={g} action={open} today={today} firstName={firstName} onDone={() => setOpen(null)} /> : null}
      <DeskNote kind="grant" id={g.id} name={firstName} compact />
    </div>
  );
}

export function ActionForm({ g, action, today, firstName, onDone }: { g: Grant; action: GrantActionKind; today: string; firstName: string; onDone(): void }) {
  const { t, l } = useI18n();
  const company = useCompany();
  // B5 (Q2): HR sets long leaves (suspend, resume); the other actions stay with the mobility manager.
  const hrLeave = useIsHr() && (action === 'suspend' || action === 'resume');
  const readOnly = useReadOnly() && !hrLeave;
  const roWhyAll = useRoWhy();
  const roWhy = readOnly ? roWhyAll : undefined;
  const { run, busy, error } = useAction();
  const end = g.endedOn ?? g.to;
  const nextDay = today < g.from ? g.from : today;
  const [plate, setPlate] = useState('');
  const movable = movableCarParks(company, g);
  const [carParkId, setCarPark] = useState(movable.find((c) => c.id !== g.carParkId)?.id ?? '');
  const [from, setFrom] = useState(nextDay);
  const [to, setTo] = useState(end);
  const [lastDay, setLastDay] = useState(today);
  const [reviewOn, setReviewOn] = useState(g.reviewOn ?? '');
  const [reason, setReason] = useState('');
  // P9: terms of a running grant (until, review, condition).
  const [until, setUntil] = useState(g.to);
  const [withCondition, setWithCondition] = useState(!!g.condition && !g.condition.metAt);
  const [doc, setDoc] = useState<DocumentKind>(g.condition?.document ?? 'other');
  const [docText, setDocText] = useState(g.condition?.text ?? '');
  const [by, setBy] = useState(g.condition?.by ?? '');
  const [ifMissing, setIfMissing] = useState<IfMissing>(g.condition?.ifMissing ?? 'remind');
  const [endOn, setEndOn] = useState(g.condition?.endOn ?? '');
  const [result, setResult] = useState<GrantActionResult | null>(null);
  const [saved, setSaved] = useState(false);

  const body = (): GrantActionBody | null => {
    switch (action) {
      case 'changeVehicle': return { action, plate, from };
      case 'move': return { action, carParkId, from };
      case 'suspend': return { action, from, to, reason };
      case 'resume': return { action, from };
      case 'end': return { action, lastDay, reason };
      case 'review': return { action, reviewOn: reviewOn || null };
      case 'conditionMet': return { action };
      case 'terms': {
        const had = !!g.condition && !g.condition.metAt;
        const condition = withCondition && by ? { document: doc, ...(docText.trim() ? { text: docText.trim() } : {}), by, ifMissing, ...(ifMissing === 'remindThenEnd' && endOn ? { endOn } : {}) } : null;
        return { action, ...(until !== g.to ? { to: until } : {}), reviewOn: reviewOn || null, ...(condition ? { condition } : had ? { condition: null } : {}) };
      }
      default: return null;
    }
  };
  const send = async (dryRun: boolean) => {
    const b = body();
    if (!b) return;
    const res = await run('POST /api/grants/:id/actions', { params: { id: g.id }, body: { ...b, dryRun } }, { refresh: !dryRun });
    if (!res) return;
    setResult(res);
    if (!dryRun) setSaved(true);
  };
  const date = (label: string, v: string, set: (x: string) => void, min = today, max = end) => (
    <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="pd-k">{label}</span>
      <DateField className="dk-input" value={v} min={min} max={max} disabled={readOnly} onChange={(e) => (set(e.target.value), setResult(null))} />
    </label>
  );
  const text = (label: string, v: string, set: (x: string) => void, ph?: string) => (
    <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 180 }}>
      <span className="pd-k">{label}</span>
      <input className="dk-input" value={v} placeholder={ph} disabled={readOnly} onChange={(e) => (set(e.target.value), setResult(null))} />
    </label>
  );
  const ready = action === 'changeVehicle' ? !!plate.trim() : action === 'suspend' || action === 'end' ? !!reason.trim() : action === 'move' ? !!carParkId : action === 'terms' ? !withCondition || !!by : true;

  return (
    <div className="dk-note" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderLeft: '4px solid var(--accent)' }}>
      <span className="pd-k">{t(`d.p3.hint.${action}`)}</span>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {action === 'changeVehicle' ? (
          <>
            {text(t('d.p3.plate'), plate, setPlate, 'VD 000 000')}
            {date(t('d.p3.from'), from, setFrom)}
          </>
        ) : null}
        {action === 'move' ? (
          <>
            <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="pd-k">{t('d.p3.carPark')}</span>
              <select className="pd-select" value={carParkId} disabled={readOnly} onChange={(e) => (setCarPark(e.target.value), setResult(null))}>
                {movable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {date(t('d.p3.from'), from, setFrom)}
          </>
        ) : null}
        {action === 'suspend' ? (
          <>
            {date(t('d.p3.from'), from, setFrom)}
            {date(t('d.p3.backAfter'), to, setTo, from)}
            {text(t('d.p3.reason'), reason, setReason, t('d.p3.reasonPh'))}
          </>
        ) : null}
        {action === 'resume' ? date(t('d.p3.backOn'), from, setFrom, today, '9999-12-31') : null}
        {action === 'end' ? (
          <>
            {date(t('d.p3.lastDay'), lastDay, setLastDay, today, end)}
            {text(t('d.p3.reason'), reason, setReason)}
          </>
        ) : null}
        {action === 'review' ? date(t('d.p3.review'), reviewOn, setReviewOn) : null}
        {action === 'terms' ? (
          <>
            {date(t('d.p3.until'), until, setUntil, today < g.from ? g.from : today, '9999-12-31')}
            {date(t('d.p3.review'), reviewOn, setReviewOn, today, until)}
          </>
        ) : null}
      </div>
      {action === 'terms' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={withCondition} disabled={readOnly} onChange={(e) => (setWithCondition(e.target.checked), setResult(null))} />
            {t('d.p3.condition')} <span className="pd-k">{t('d.p3.optional')}</span>
          </label>
          {withCondition ? (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', paddingLeft: 22 }}>
              <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="pd-k">{t('d.p3.needs')}</span>
                <DocSelect value={doc} onChange={(d) => (setDoc(d), setResult(null))} disabled={readOnly} />
              </label>
              {text(t('d.p3.needsText'), docText, setDocText, t('d.p3.needsTextPh'))}
              {date(t('d.p3.by'), by, setBy, today, '9999-12-31')}
              <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="pd-k">{t('d.p3.ifMissing')}</span>
                <select className="pd-select" value={ifMissing} disabled={readOnly} onChange={(e) => (setIfMissing(e.target.value as IfMissing), setResult(null))}>
                  {(['remind', 'remindThenEnd', 'askDesk'] as const).map((x) => (
                    <option key={x} value={x}>
                      {t(`d.p3.ifMissing.${x}`)}
                    </option>
                  ))}
                </select>
              </label>
              {ifMissing === 'remindThenEnd' ? date(t('d.p3.endOn'), endOn, setEndOn, by || today, '9999-12-31') : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {result ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {saved ? <b role="status">{t('d.saved')}</b> : null}
          <span>
            {t('d.confirm.reads', { name: firstName })} <q>{l(result.sentence)}</q>
          </span>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="pd-k">
            {result.effects.map((e, i) => (
              <li key={i}>{l(grantText(e, today))}</li>
            ))}
          </ul>
          <ClosedMonthNote on={action === 'end' ? lastDay : action === 'terms' ? until : from} />
        </div>
      ) : null}
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="pd-btn" onClick={onDone}>
          {saved ? t('d.p3.close') : t('d.confirm.back')}
        </button>
        {saved ? null : result ? (
          <button type="button" className="pd-btn pri" disabled={busy || readOnly} title={roWhy} onClick={() => void send(false)}>
            {t('d.p3.confirm')}
          </button>
        ) : (
          <button type="button" className="pd-btn pri" disabled={busy || !ready || readOnly} title={roWhy} onClick={() => void send(true)}>
            {t('d.p3.check')}
          </button>
        )}
      </span>
      {error ? <p className="pd-error">{error}</p> : null}
    </div>
  );
}

/** U7: a change dated in a payroll month already closed is paid as a correction in the next open month; say so before Confirm. */
function ClosedMonthNote({ on }: { on: string }) {
  const { t, lang } = useI18n();
  const canRead = useAccess()?.see.includes('payroll') ?? false;
  const month = /^\d{4}-\d{2}/.test(on) ? on.slice(0, 7) : '';
  const res = useRouteIf(canRead && !!month, 'GET /api/payroll/:month', { params: { month } });
  if (res.state !== 'ok' || res.data.month.status !== 'closed') return null;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const name = (x: string): string => fmtMonth(x, lang).split(' ')[0] ?? x;
  return (
    <p className="dk-note" style={{ margin: 0 }} data-testid="closed-month-note">
      {t('d.b3.pay.closedNote', { month: name(month), next: name(next) })}
    </p>
  );
}
