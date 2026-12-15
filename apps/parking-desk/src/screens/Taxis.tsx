/**
 * JM task 2 (O6, O8, Cyprien 15 Dec 2026): taxis asked for visitors. Reception (and the mobility desk) books the
 * ride outside the tool, marks it booked with the taxi company, then enters the fare after the ride; the fare goes
 * to the host's cost centre. Shown on Reception and on the desk's Operations screen.
 */
import { useState } from 'react';
import type { TaxiRow } from '@pareto/parking/contract';
import { DataTable, FilterChips, FormActions, href, ListCard, Panel, Show, StatusChip, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { fmtDateTime } from '../lib/format.js';

type Step = { row: TaxiRow; action: 'taxiBooked' | 'taxiDone' };

export function TaxiList({ links = true }: { links?: boolean }) {
  const { t, lang } = useI18n();
  const [state, setState] = useState<'open' | 'all'>('open');
  const res = useRoute('GET /api/reception/taxis', { query: { state } }, { keep: true });
  const readOnly = useReadOnly();
  const [step, setStep] = useState<Step | null>(null);
  const columns: Column<TaxiRow>[] = [
    {
      key: 'id',
      head: t('d.rq.col.request'),
      nowrap: true,
      cell: (r) => (links ? <a className="pd-idlink" href={href('requests', r.requestId)}>{r.requestId}</a> : r.requestId),
    },
    { key: 'at', head: t('d.tx.col.at'), nowrap: true, cell: (r) => fmtDateTime(r.at, lang) },
    {
      key: 'guest',
      head: t('d.tx.col.guest'),
      minWidth: 140,
      cell: (r) => (
        <>
          {r.guest}
          {r.passengers && r.passengers > 1 ? <div className="pd-k">{t('d.tx.passengers', { n: r.passengers })}</div> : null}
        </>
      ),
    },
    {
      key: 'ride',
      head: t('d.tx.col.ride'),
      minWidth: 200,
      cell: (r) => (
        <>
          {r.pickUp} → {r.dropOff}
          {r.note ? <div className="pd-k">{r.note}</div> : null}
        </>
      ),
    },
    {
      key: 'host',
      head: t('d.tx.col.host'),
      minWidth: 140,
      cell: (r) => (
        <>
          {r.host.name}
          <div className="pd-k">{[r.host.department, r.host.phone, r.costCentre].filter(Boolean).join(' · ')}</div>
        </>
      ),
    },
    {
      key: 'state',
      head: t('d.gr.col.state'),
      minWidth: 140,
      cell: (r) => (
        <>
          <StatusChip status={r.state === 'done' || r.state === 'booked' ? 'granted' : r.state === 'cancelled' ? 'cancelled' : 'needsCheck'} label={t(`d.tx.state.${r.state}`)} />
          {r.booking ? <div className="pd-k">{[r.booking.company, r.booking.reference].filter(Boolean).join(' · ')}</div> : null}
          {typeof r.costChf === 'number' ? <div className="pd-k">CHF {r.costChf.toFixed(2)}</div> : null}
        </>
      ),
    },
    {
      key: 'act',
      head: '',
      nowrap: true,
      cell: (r) =>
        readOnly || (r.state !== 'asked' && r.state !== 'booked') ? null : (
          <button type="button" className="pd-btn pd-btn-s" onClick={() => setStep({ row: r, action: r.state === 'asked' ? 'taxiBooked' : 'taxiDone' })} data-testid={`taxi-${r.state === 'asked' ? 'book' : 'done'}`}>
            {t(r.state === 'asked' ? 'd.act.taxiBooked' : 'd.act.taxiDone')}
          </button>
        ),
    },
  ];
  return (
    <>
      <ListCard
        title={t('d.tx.title')}
        count={res.state === 'ok' ? res.data.length : undefined}
        busy={res.state !== 'ok' || !!res.stale}
        filters={<FilterChips label={t('d.tx.title')} value={state} onChange={(x) => setState(x as 'open' | 'all')} items={[{ id: 'open', label: t('d.tx.open') }, { id: 'all', label: t('d.tx.all') }]} />}
      >
        <Show res={res}>{(rows) => <DataTable rows={rows} columns={columns} rowKey={(r) => r.requestId} empty={t('d.tx.none')} />}</Show>
      </ListCard>
      {step ? <TaxiStepForm step={step} onDone={() => setStep(null)} /> : null}
    </>
  );
}

function TaxiStepForm({ step, onDone }: { step: Step; onDone(): void }) {
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const [company, setCompany] = useState('');
  const [reference, setReference] = useState('');
  const [cost, setCost] = useState('');
  const booking = step.action === 'taxiBooked';
  const chf = Number(cost.replace(',', '.'));
  const ok = booking ? !!company.trim() : cost.trim() !== '' && Number.isFinite(chf) && chf >= 0;
  const save = async () => {
    const body = booking ? { action: step.action, taxi: { company: company.trim(), ...(reference.trim() ? { reference: reference.trim() } : {}) } } : { action: step.action, costChf: chf };
    if (await run('POST /api/reception/taxis/:id', { params: { id: step.row.requestId }, body })) onDone();
  };
  return (
    <Panel
      title={t(booking ? 'd.act.taxiBooked' : 'd.act.taxiDone')}
      sub={`${step.row.guest} · ${fmtDateTime(step.row.at, lang)}`}
      onClose={onDone}
      testId="taxi-form"
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
          <button type="submit" form="taxi-form" className="pd-btn pri" disabled={busy || !ok}>
            {t('d.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="taxi-form"
        className="pd-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="pd-k pd-m0">
          {step.row.pickUp} → {step.row.dropOff} · {step.row.host.name} · {step.row.costCentre}
        </p>
        {booking ? (
          <>
            <label className="dk-field">
              <span className="pd-k">{t('d.tx.company')}</span>
              <input className="dk-input" required maxLength={80} value={company} onChange={(e) => setCompany(e.target.value)} />
            </label>
            <label className="dk-field">
              <span className="pd-k">{t('d.tx.reference')}</span>
              <input className="dk-input" maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
          </>
        ) : (
          <label className="dk-field">
            <span className="pd-k">{t('d.tx.fare')}</span>
            <input className="dk-input" inputMode="decimal" required value={cost} onChange={(e) => setCost(e.target.value)} />
          </label>
        )}
      </form>
    </Panel>
  );
}
