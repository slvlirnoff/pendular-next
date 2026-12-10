import { useEffect, useState } from 'react';
import type { SurveyView } from '@pareto/parking/contract';
import type { SurveyLever } from '@pareto/parking';
import { Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { BARRIERS, draftFrom, drives, leversFor, nextMode, stepDone, surveyBody, WEEK, willingKey, type SurveyDraft } from '../lib/survey.js';
import { Chip, fmtDay, useAct } from '../lib/ui.js';
import { to } from '../lib/nav.js';

/**
 * E6: the yearly mobility survey, about five minutes in four steps: my typical week, my car,
 * whether I would change for the alternatives that are realistic for me (and what would help),
 * then how satisfied I am and the main barrier.
 */
export function Survey() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/survey', {});
  const commute = useRoute('GET /api/me/commute', {});
  const { user } = useApi();
  const [sent, setSent] = useState(false);
  useEffect(() => setSent(false), [user]);
  if (sent) {
    return (
      <section className="pd-card me-stack me-done" role="status">
        <h1>{t('m.sv.thanks')}</h1>
        <span>{t('m.sv.thanksSub')}</span>
        <a href={to.me()}>{t('m.me.title')}</a>
      </section>
    );
  }
  if (commute.state === 'loading') return null;
  const guess = commute.state === 'ok' && commute.data.current === 'car' ? 'carAlone' : 'pt';
  return <Show res={res}>{(s) => <SurveyBodyView key={s.answer?.submittedAt ?? 'new'} s={s} guess={guess} onSent={() => setSent(true)} />}</Show>;
}

const STEPS = 4;

function SurveyBodyView({ s, guess, onSent }: { s: SurveyView; guess: 'carAlone' | 'pt'; onSent(): void }) {
  const { t, l, lang } = useI18n();
  const [step, setStep] = useState(1);
  const [d, setD] = useState<SurveyDraft>(() => draftFrom(s.answer, guess));
  const { busy, error, run } = useAct();
  const set = (p: Partial<SurveyDraft>) => setD({ ...d, ...p });
  const skipCar = step === 1 && !drives(d);
  const next = () => setStep(Math.min(STEPS, step + (skipCar ? 2 : 1)));
  const back = () => setStep(Math.max(1, step - (step === 3 && !drives(d) ? 2 : 1)));
  return (
    <>
      <header className="me-head">
        <div>
          <div className="pd-k">{t('m.sv.head', { year: s.year, step, n: STEPS, to: fmtDay(s.open.to, lang, { day: 'numeric', month: 'long' }) })}</div>
          <h1>{t(`m.sv.step${step}`)}</h1>
          {s.answer && step === 1 ? <div className="pd-k">{t('m.sv.already')}</div> : null}
          {s.invitation && step === 1 ? <div className="pd-k">{t('m.sv.joiner', { to: fmtDay(s.open.to, lang, { day: 'numeric', month: 'long' }) })}</div> : null}
        </div>
      </header>
      <div className="pd-bar" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step}>
        <span style={{ width: `${(step / STEPS) * 100}%`, background: 'var(--accent)' }} />
      </div>
      {step === 1 ? (
        <section className="pd-card me-stack">
          <span className="pd-k">{t('m.sv.weekHelp')}</span>
          {WEEK.map((w) => (
            <div key={w} className="me-opt-head">
              <span>{t(`m.wdLong.${w}`)}</span>
              <button type="button" className="pd-btn" onClick={() => set({ week: { ...d.week, [w]: nextMode(d.week[w]) } })} aria-label={`${t(`m.wdLong.${w}`)}: ${t(`m.main.${d.week[w]}`)}`}>
                {t(`m.main.${d.week[w]}`)}
              </button>
            </div>
          ))}
        </section>
      ) : null}
      {step === 2 ? (
        <section className="pd-card me-stack">
          <span>{t('m.sv.fuel')}</span>
          <div className="me-row">
            {(['petrol', 'diesel', 'hybrid', 'electric'] as const).map((f) => (
              <Chip key={f} on={d.car?.fuel === f} onClick={() => set({ car: { fuel: f, occupants: d.car?.occupants ?? 1 } })}>
                {t(`m.fuel.${f}`)}
              </Chip>
            ))}
          </div>
          <span>{t('m.sv.occupants')}</span>
          <div className="me-row">
            {[1, 2, 3, 4].map((n) => (
              <Chip key={n} on={d.car?.occupants === n} onClick={() => set({ car: { fuel: d.car?.fuel ?? 'petrol', occupants: n } })}>
                {n === 4 ? '4+' : String(n)}
              </Chip>
            ))}
          </div>
        </section>
      ) : null}
      {step === 3 ? (
        s.alternatives.length === 0 ? (
          <p className="pd-card pd-k">{t('m.sv.noAlt')}</p>
        ) : (
          s.alternatives.map((a) => (
            <section key={a.mode} className="pd-card me-stack">
              <b>{t('m.sv.would', { mode: t(`m.main.${a.mode}`).toLowerCase() })}</b>
              <span className="pd-k">{t('m.sv.because', { why: l(a.why) })}</span>
              {leversFor(a.mode, s.levers).map((lv) => {
                const k = willingKey(a.mode, lv.id as SurveyLever);
                return (
                  <div key={lv.id} className="me-stack" style={{ gap: 6 }}>
                    <span>{t('m.sv.if', { lever: l(lv.text) })}</span>
                    <div className="me-row">
                      {(['yes', 'maybe', 'no'] as const).map((x) => (
                        <Chip key={x} on={d.willingness[k] === x} onClick={() => set({ willingness: { ...d.willingness, [k]: x } })}>
                          {t(`m.sv.${x}`)}
                        </Chip>
                      ))}
                    </div>
                  </div>
                );
              })}
            </section>
          ))
        )
      ) : null}
      {step === 4 ? (
        <section className="pd-card me-stack">
          <span>{t('m.sv.satisfaction')}</span>
          <div className="me-row">
            {([1, 2, 3, 4, 5] as const).map((n) => (
              <Chip key={n} on={d.satisfaction === n} onClick={() => set({ satisfaction: n })} label={t(`m.sv.sat${n}`)}>
                {n}
              </Chip>
            ))}
          </div>
          <span className="pd-k">{t('m.sv.satScale')}</span>
          <span>{t('m.sv.barrier')}</span>
          <div className="me-row">
            {BARRIERS.map((b) => (
              <Chip key={b} on={d.barrier === b} onClick={() => set({ barrier: b })}>
                {t(`m.barrier.${b}`)}
              </Chip>
            ))}
          </div>
          <label className="me-form">
            <span className="pd-k">{t('m.sv.barrierText')}</span>
            <textarea rows={3} value={d.barrierText} onChange={(e) => set({ barrierText: e.target.value })} />
          </label>
        </section>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
      <div className="me-row">
        {step > 1 ? (
          <button className="pd-btn" onClick={back}>
            {t('m.sv.back')}
          </button>
        ) : null}
        {step < STEPS ? (
          <button className="pd-btn pri" disabled={!stepDone(step, d, s)} onClick={next}>
            {t('m.sv.next')}
          </button>
        ) : (
          <button className="pd-btn pri" disabled={busy || !stepDone(4, d, s) || !stepDone(3, d, s)} onClick={() => void run((c) => c.call('PUT /api/me/survey', { body: surveyBody(d, s) }), onSent)}>
            {t('m.sv.send')}
          </button>
        )}
      </div>
      <p className="pd-k" style={{ fontSize: 11.5 }}>{t('m.sv.privacy')}</p>
    </>
  );
}
