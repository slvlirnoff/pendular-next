/**
 * P3 (M4, left): grant with terms. Car park and space (K1's rules unless the desk pins one), from,
 * until, review date and an optional condition (a document by a date, and what happens if it never
 * comes). "Check" asks the API for a preview (nothing saved): the sentence the person will read and
 * what follows (fee, space, review, the message asking for the document); then "Grant and tell".
 */
import { useState } from 'react';
import { grantText, type DocumentKind } from '@pareto/parking';
import type { GrantPreview, GrantTerms as Terms, RequestDetail as Detail } from '@pareto/parking/contract';
import { useApi, useI18n, DateField } from '@pareto/parking-ui';
import { useAction, useCompany, useReadOnly } from '../lib/data.js';
import { tr } from '../lib/task.js';
import { DocSelect } from '../screens/Inbox.js';
import { isSubsidyOffer, subsidyRule } from '../lib/subsidy.js';

type IfMissing = NonNullable<Terms['condition']>['ifMissing'];

export function GrantTermsForm({ d, reason, onSaved, onBack }: { d: Detail; reason: string; onSaved(lines: string[]): void; onBack(): void }) {
  const { t, l, lang } = useI18n();
  const { demoNow } = useApi();
  const company = useCompany();
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const r = d.request;
  const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
  const carParks = (company?.carParks ?? []).filter((c) => c.kind !== 'external' && (d.offer.carParkIds.length === 0 || d.offer.carParkIds.includes(c.id)));
  const [carParkId, setCarPark] = useState(r.carParkId ?? d.offer.carParkIds[0] ?? carParks[0]?.id ?? '');
  const [space, setSpace] = useState('');
  // A subsidy or budget is an amount, not a place (Cyprien, 10 Dec).
  const subsidy = isSubsidyOffer(d.offer);
  const rule = subsidy ? subsidyRule(t, d.offer, lang) : '';
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(period.from > today ? period.from : today);
  const [to, setTo] = useState(period.to);
  const [reviewOn, setReview] = useState('');
  const [withCondition, setWithCondition] = useState(false);
  const [doc, setDoc] = useState<DocumentKind>(d.offer.documents[0] ?? 'other');
  const [docText, setDocText] = useState('');
  const [by, setBy] = useState('');
  const [ifMissing, setIfMissing] = useState<IfMissing>('remind');
  const [endOn, setEndOn] = useState('');
  const [preview, setPreview] = useState<GrantPreview | null>(null);

  const chf = Number(amount.replace(',', '.'));
  const terms: Terms = {
    ...(!subsidy && carParkId ? { carParkId } : {}),
    ...(!subsidy && space.trim() ? { space: space.trim() } : {}),
    ...(subsidy && amount.trim() && Number.isFinite(chf) ? { subsidyChf: chf } : {}),
    from,
    to,
    ...(reviewOn ? { reviewOn } : {}),
    ...(withCondition && by ? { condition: { document: doc, ...(docText.trim() ? { text: docText.trim() } : {}), by, ifMissing, ...(ifMissing === 'remindThenEnd' && endOn ? { endOn } : {}) } } : {}),
  };
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPreview(null);
  };
  const [why, setWhy] = useState<string | null>(null);
  const check = async () => {
    setWhy(null);
    const res = await run('POST /api/desk/decide', { body: { requestIds: [r.id], decision: 'grant', terms, preview: true } }, { refresh: false });
    if (!res) return;
    if (res.rejected.length) setWhy(res.rejected.map((x) => x.why).join(' · '));
    setPreview(res.preview?.[0] ?? null);
  };
  const grant = async () => {
    const res = await run('POST /api/desk/decide', { body: { requestIds: [r.id], decision: 'grant', terms, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
    if (res) onSaved([...(res.done ?? []).map((x) => tr(t, x.text)), ...res.rejected.map((x) => x.why)]);
  };
  const name = d.employee.firstName;
  const field = (label: string, input: React.ReactNode) => (
    <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 150 }}>
      <span className="pd-k">{label}</span>
      {input}
    </label>
  );

  return (
    <div className="dk-note" role="group" aria-labelledby="grant-terms" style={{ display: 'flex', flexDirection: 'column', gap: 10, borderLeft: '4px solid var(--accent)' }}>
      <b id="grant-terms">{t('d.p3.title', { name: `${d.employee.firstName} ${d.employee.lastName}`, offer: l(d.offer.name) })}</b>
      {subsidy ? (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {field(t('d.b3.terms.amount'), <input className="dk-input" inputMode="decimal" value={amount} placeholder={t('d.b3.terms.amountPh')} disabled={readOnly} onChange={(e) => change(setAmount)(e.target.value)} data-testid="terms-amount" />)}
          {rule ? <span className="pd-k" style={{ paddingBottom: 8 }}>{t('d.b3.terms.rule', { rule })}</span> : null}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {field(
            t('d.p3.carPark'),
            <select className="pd-select" value={carParkId} disabled={readOnly} onChange={(e) => change(setCarPark)(e.target.value)}>
              {carParks.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>,
          )}
          {field(t('d.p3.space'), <input className="dk-input" value={space} placeholder={t('d.p3.spaceAny')} disabled={readOnly} onChange={(e) => change(setSpace)(e.target.value)} />)}
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {field(t('d.p3.from'), <DateField className="dk-input" value={from} min={today} disabled={readOnly} onChange={(e) => change(setFrom)(e.target.value)} />)}
        {field(t('d.p3.until'), <DateField className="dk-input" value={to} min={from} disabled={readOnly} onChange={(e) => change(setTo)(e.target.value)} />)}
        {field(t('d.p3.review'), <DateField className="dk-input" value={reviewOn} min={today} max={to} disabled={readOnly} onChange={(e) => change(setReview)(e.target.value)} />)}
      </div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input type="checkbox" checked={withCondition} disabled={readOnly} onChange={(e) => change(setWithCondition)(e.target.checked)} />
        {t('d.p3.condition')} <span className="pd-k">{t('d.p3.optional')}</span>
      </label>
      {withCondition ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 22 }}>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {field(t('d.p3.needs'), <DocSelect value={doc} onChange={change(setDoc)} disabled={readOnly} />)}
            {field(t('d.p3.needsText'), <input className="dk-input" value={docText} placeholder={t('d.p3.needsTextPh')} disabled={readOnly} onChange={(e) => change(setDocText)(e.target.value)} />)}
            {field(t('d.p3.by'), <DateField className="dk-input" value={by} min={today} disabled={readOnly} onChange={(e) => change(setBy)(e.target.value)} />)}
          </div>
          <div role="radiogroup" aria-label={t('d.p3.ifMissing')} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="pd-k">{t('d.p3.ifMissing')}</span>
            {(['remind', 'remindThenEnd', 'askDesk'] as const).map((x) => (
              <label key={x} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input type="radio" name="ifMissing" checked={ifMissing === x} disabled={readOnly} onChange={() => change(setIfMissing)(x)} />
                {t(`d.p3.ifMissing.${x}`)}
              </label>
            ))}
            {ifMissing === 'remindThenEnd' ? <DateField className="dk-input" aria-label={t('d.p3.endOn')} value={endOn} min={by || today} disabled={readOnly} onChange={(e) => change(setEndOn)(e.target.value)} /> : null}
          </div>
        </div>
      ) : null}
      {preview ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>
            {t('d.confirm.reads', { name })} <q>{l(preview.sentence)}</q>
          </span>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="pd-k">
            {preview.effects.map((e, i) => (
              <li key={i}>{l(grantText(e, today))}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {why ? <p className="pd-error" style={{ margin: 0 }}>{why}</p> : null}
      <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="pd-btn" onClick={onBack}>
          {t('d.confirm.back')}
        </button>
        {preview ? (
          <button type="button" className="pd-btn pri" disabled={busy || readOnly} onClick={() => void grant()}>
            {t('d.p3.grantAndTell', { name })}
          </button>
        ) : (
          <button type="button" className="pd-btn pri" disabled={busy || readOnly || (withCondition && !by)} onClick={() => void check()}>
            {t('d.p3.check')}
          </button>
        )}
      </span>
      {error ? <p className="pd-error">{error}</p> : null}
    </div>
  );
}
