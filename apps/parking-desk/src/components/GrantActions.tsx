/**
 * P3 (M4, right): what a person holds and the desk's actions on it, each from a date with its
 * effect spelled out (fee, gate list, waitlist). "Check" runs the action as a dry run; "Confirm"
 * saves it. Used on A2 (request detail) and, later, on the person page (P1).
 */
import { useState } from 'react';
import { grantText, type Grant, type GrantActionKind } from '@pareto/parking';
import type { GrantActionBody, GrantActionResult } from '@pareto/parking/contract';
import { formatChf, Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany, useReadOnly, useRoWhy } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';

/** Actions with a form (conditionMet is one click; terms waits for the grant form's own edit). */
const SHOWN: GrantActionKind[] = ['changeVehicle', 'move', 'suspend', 'resume', 'end', 'review', 'conditionMet'];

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
          <span key={s.from}>{t('d.p3.suspended', { from: fmtDate(s.from, lang, 0), to: fmtDate(s.to, lang, 0), reason: s.reason })}</span>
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
        {SHOWN.filter((a) => actions.includes(a)).map((a) => (
          <button key={a} type="button" className={`pd-btn${open === a ? ' pri' : ''}`} onClick={() => setOpen(open === a ? null : a)}>
            {t(`d.p3.act.${a}`)}
          </button>
        ))}
      </span>
      {open ? <ActionForm key={open} g={g} action={open} today={today} firstName={firstName} onDone={() => setOpen(null)} /> : null}
    </div>
  );
}

function ActionForm({ g, action, today, firstName, onDone }: { g: Grant; action: GrantActionKind; today: string; firstName: string; onDone(): void }) {
  const { t, l } = useI18n();
  const company = useCompany();
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const { run, busy, error } = useAction();
  const end = g.endedOn ?? g.to;
  const nextDay = today < g.from ? g.from : today;
  const [plate, setPlate] = useState('');
  const [carParkId, setCarPark] = useState(company?.carParks.find((c) => c.kind !== 'external' && c.id !== g.carParkId)?.id ?? '');
  const [space, setSpace] = useState('');
  const [from, setFrom] = useState(nextDay);
  const [to, setTo] = useState(end);
  const [lastDay, setLastDay] = useState(today);
  const [reviewOn, setReviewOn] = useState(g.reviewOn ?? '');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<GrantActionResult | null>(null);
  const [saved, setSaved] = useState(false);

  const body = (): GrantActionBody | null => {
    switch (action) {
      case 'changeVehicle': return { action, plate, from };
      case 'move': return { action, carParkId, ...(space.trim() ? { space: space.trim() } : {}), from };
      case 'suspend': return { action, from, to, reason };
      case 'resume': return { action, from };
      case 'end': return { action, lastDay, reason };
      case 'review': return { action, reviewOn: reviewOn || null };
      case 'conditionMet': return { action };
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
      <input className="dk-input" type="date" value={v} min={min} max={max} disabled={readOnly} onChange={(e) => (set(e.target.value), setResult(null))} />
    </label>
  );
  const text = (label: string, v: string, set: (x: string) => void, ph?: string) => (
    <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 180 }}>
      <span className="pd-k">{label}</span>
      <input className="dk-input" value={v} placeholder={ph} disabled={readOnly} onChange={(e) => (set(e.target.value), setResult(null))} />
    </label>
  );
  const ready = action === 'changeVehicle' ? !!plate.trim() : action === 'suspend' || action === 'end' ? !!reason.trim() : action === 'move' ? !!carParkId : true;

  return (
    <div className="dk-note" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderLeft: '4px solid var(--accent)' }}>
      <span className="pd-k">{t(`d.p3.hint.${action}`)}</span>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {action === 'changeVehicle' ? (
          <>
            {text(t('d.p3.plate'), plate, setPlate, 'VD 123 456')}
            {date(t('d.p3.from'), from, setFrom)}
          </>
        ) : null}
        {action === 'move' ? (
          <>
            <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="pd-k">{t('d.p3.carPark')}</span>
              <select className="pd-select" value={carParkId} disabled={readOnly} onChange={(e) => (setCarPark(e.target.value), setResult(null))}>
                {(company?.carParks ?? []).filter((c) => c.kind !== 'external').map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {text(t('d.p3.space'), space, setSpace, t('d.p3.spaceAny'))}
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
      </div>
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
