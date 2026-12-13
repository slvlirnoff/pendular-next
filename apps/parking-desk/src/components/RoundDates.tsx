/**
 * B1 (Y13): a yearly round's dates on its page: when requests open and close, when it runs, and
 * the period it hands out. The desk changes them before the round runs; requests already sent
 * for that period join it. The offer's own dates set them first (an edit of the offer moves them
 * again while the round is open).
 */
import { useEffect, useState } from 'react';
import type { Round } from '@pareto/parking';
import { campaignWithResults, roundDatesOf } from '@pareto/parking/contract';
import { DateField, useI18n } from '@pareto/parking-ui';
import { useAction, useReadOnly, useRoWhy } from '../lib/data.js';
import { fmtDateTime, fmtDay } from '../lib/format.js';

/** "2026-12-21" + the time and offset of the round's own value ("06:00:00+01:00"). */
const withDay = (day: string, iso: string) => `${day}${iso.slice(10)}`;

export function RoundDates({ round }: { round: Round }) {
  const { t, lang } = useI18n();
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const { run, busy, error } = useAction();
  const [edit, setEdit] = useState(false);
  const [saved, setSaved] = useState(false);
  // Run 5 D-07b: the results date employees read ("results on …") is the campaign's results step.
  const resultsOn = roundDatesOf(round).resultsOn;
  const init = () => ({ opens: round.opensAt.slice(0, 10), closes: round.closesAt.slice(0, 10), runs: round.runsAt.slice(0, 10), results: resultsOn, from: round.covers.from, to: round.covers.to });
  const [d, setD] = useState(init);
  useEffect(() => {
    if (!edit) setD(init());
  }, [round, edit]);
  if (round.kind !== 'yearly') return null;
  const ran = round.status !== 'open';
  const save = async () => {
    setSaved(false);
    const moved = await run('PUT /api/rounds/:id/dates', {
      params: { id: round.id },
      body: { opensAt: withDay(d.opens, round.opensAt), closesAt: withDay(d.closes, round.closesAt), runsAt: withDay(d.runs, round.runsAt), covers: { from: d.from, to: d.to } },
    });
    if (!moved) return;
    // The campaign of the round as it is now (its close step on the new closing day): the one
    // read before the save carried the old close and moved it back (Claire, 14 Dec).
    if (d.results !== roundDatesOf(moved).resultsOn) {
      if (!(await run('PUT /api/rounds/:id/campaign', { params: { id: round.id }, body: campaignWithResults(moved, d.results) }))) return;
    }
    setEdit(false);
    setSaved(true);
  };
  const field = (k: keyof typeof d, label: string) => (
    <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span className="pd-k">{label}</span>
      <DateField className="pd-input" value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
    </label>
  );
  return (
    <section className="pd-card" aria-label={t('d.b1.dates.title')} style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-end' }}>
      <b style={{ flexBasis: '100%' }}>{t('d.b1.dates.title')}</b>
      {edit ? (
        <>
          {field('opens', t('d.b1.dates.opens'))}
          {field('closes', t('d.b1.dates.closes'))}
          {field('runs', t('d.b1.dates.runs'))}
          {field('results', t('d.r3.dates.results'))}
          {field('from', t('d.b1.dates.from'))}
          {field('to', t('d.b1.dates.to'))}
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="pd-btn pri" disabled={busy} onClick={save}>
              {t('d.b1.dates.save')}
            </button>
            <button type="button" className="pd-btn" disabled={busy} onClick={() => setEdit(false)}>
              {t('d.b1.dates.cancel')}
            </button>
          </span>
          <span className="pd-k" style={{ flexBasis: '100%' }}>{t('d.b1.dates.help')}</span>
        </>
      ) : (
        <>
          <span>{t('d.b1.dates.line', { opens: fmtDay(round.opensAt, lang), closes: fmtDay(round.closesAt, lang), runs: fmtDateTime(round.runsAt, lang), from: fmtDay(round.covers.from, lang), to: fmtDay(round.covers.to, lang) })} · {t('d.r3.dates.resultsLine', { date: fmtDay(resultsOn, lang) })}</span>
          {ran ? (
            <span className="pd-k">{t('d.b1.dates.ran')}</span>
          ) : (
            <button type="button" className="pd-btn" disabled={busy || readOnly} title={roWhy} onClick={() => { setSaved(false); setEdit(true); }}>
              {t('d.b1.dates.change')}
            </button>
          )}
          {round.runsAt.slice(0, 10) >= round.covers.from && !ran ? <span className="pd-guess" style={{ flexBasis: '100%' }}>{t('d.b1.dates.runsLate', { from: fmtDay(round.covers.from, lang) })}</span> : null}
        </>
      )}
      {saved && !edit && !error ? (
        <p role="status" className="pd-k" style={{ flexBasis: '100%', margin: 0, color: 'var(--success)' }}>
          {t('d.b1.dates.saved', { closes: fmtDay(round.closesAt, lang), runs: fmtDateTime(round.runsAt, lang) })}
        </p>
      ) : null}
      {error ? <p role="alert" className="pd-error" style={{ flexBasis: '100%' }}>{error}</p> : null}
    </section>
  );
}
