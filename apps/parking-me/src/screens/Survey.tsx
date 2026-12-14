import { useEffect, useState } from 'react';
import type { SurveyView, WeekCheckView } from '@pareto/parking/contract';
import type { MainMode, SurveyQuestion } from '@pareto/parking';
import { Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { BARRIERS, DAY_MODES, draftFrom, drives, FUELS, leversFor, questionsFor, sameEveryDay, setDay, stepDone, STEPS, surveyBody, weekCheckBody, weekCheckReasonKey, weekDraftFrom, willingKey, WINTER_MODES, type SurveyDraft, type WeekDraft } from '../lib/survey.js';
import { Chip, fmtDay, useAct } from '../lib/ui.js';
import { to } from '../lib/nav.js';

/**
 * E6: the yearly commute survey (SV2), three steps: my usual week as the tool knows it (with the car
 * and the winter), whether I would change for the alternatives realistic for me, then my views.
 * Only the week is needed; the rest can be skipped.
 */
export function Survey() {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/me/survey', {});
  const { user } = useApi();
  const [sent, setSent] = useState<SurveyView | null>(null);
  useEffect(() => setSent(null), [user]);
  if (sent) return <SurveyDone s={sent} />;
  return (
    <Show res={res}>
      {(s) =>
        s.state === 'open' ? (
          <SurveyForm key={s.answer?.submittedAt ?? 'new'} s={s} onSent={() => setSent(s)} />
        ) : (
          <section className="pd-card me-stack">
            <h1>{t('m.me.survey', { year: s.year })}</h1>
            <span className="pd-k">{s.state === 'notYet' ? t('m.sv.notYet', { date: fmtDay(s.open.from, lang, { day: 'numeric', month: 'long' }) }) : t('m.sv.closedNow')}</span>
            <a href={to.week()}>{t('m.sv.wcTitle')}</a>
          </section>
        )
      }
    </Show>
  );
}

function SurveyDone({ s }: { s: SurveyView }) {
  const { t, l } = useI18n();
  return (
    <section className="pd-card me-stack me-done" role="status">
      <h1>{t('m.sv.thanks')}</h1>
      {s.reward.kind === 'draw' ? <span>{t('m.sv.inDraw', { prize: l(s.reward.prize), n: s.reward.winners })}</span> : null}
      <span className="pd-k">{t('m.sv.doneChange')}</span>
      <a href={to.today()}>{t('m.sv.home')}</a>
    </section>
  );
}

/** The days of the week, each with its mode, where the pre-fill came from, "Same every day", the car and the winter. */
export function WeekEditor<D extends WeekDraft>({ d, set }: { d: D; set(d: D): void }) {
  const { t } = useI18n();
  return (
    <>
      <section className="pd-card me-stack">
        <div className="me-opt-head">
          <span className="pd-k">{t('m.sv.weekHelp')}</span>
          <button type="button" className="pd-btn pd-btn-s" onClick={() => set(sameEveryDay(d))}>
            {t('m.sv.sameEveryDay')}
          </button>
        </div>
        {d.days.map((day) => (
          <label key={day} className="me-opt-head">
            <span className="me-stack">
              <span>{t(`m.wdLong.${day}`)}</span>
              {d.source[day] ? <span className="pd-k">{t(`m.sv.src.${d.source[day]}`)}</span> : null}
            </span>
            <select value={d.week[day] ?? 'off'} onChange={(e) => set(setDay(d, day, e.target.value as MainMode))} aria-label={t(`m.wdLong.${day}`)}>
              {DAY_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`m.main.${m}`)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </section>
      {drives(d) ? (
        <section className="pd-card me-stack">
          <b>{t('m.sv.step2')}</b>
          <span>{t('m.sv.fuel')}</span>
          <div className="me-row">
            {FUELS.map((f) => (
              <Chip key={f} on={d.car?.fuel === f} onClick={() => set({ ...d, car: { fuel: f, occupants: d.car?.occupants ?? 1 } })}>
                {t(`m.fuel.${f}`)}
              </Chip>
            ))}
          </div>
          <span>{t('m.sv.occupants')}</span>
          <div className="me-row">
            {[1, 2, 3, 4].map((n) => (
              <Chip key={n} on={d.car?.occupants === n} onClick={() => set({ ...d, car: { fuel: d.car?.fuel ?? 'petrol', occupants: n } })}>
                {n === 4 ? '4+' : String(n)}
              </Chip>
            ))}
          </div>
        </section>
      ) : null}
      <section className="pd-card me-stack">
        <label className="me-opt-head">
          <span>{t('m.sv.winter')}</span>
          <input type="checkbox" checked={!!d.winter} onChange={(e) => set({ ...d, winter: e.target.checked ? { mode: 'pt', months: 3 } : null })} />
        </label>
        {d.winter ? (
          <>
            <label className="me-opt-head">
              <span className="pd-k">{t('m.sv.winterMode')}</span>
              <select value={d.winter.mode} onChange={(e) => set({ ...d, winter: { ...d.winter!, mode: e.target.value as MainMode } })}>
                {WINTER_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(`m.main.${m}`)}
                  </option>
                ))}
              </select>
            </label>
            <span className="pd-k">{t('m.sv.winterMonths')}</span>
            <div className="me-row">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <Chip key={n} on={d.winter!.months === n} onClick={() => set({ ...d, winter: { ...d.winter!, months: n } })}>
                  {String(n)}
                </Chip>
              ))}
            </div>
          </>
        ) : null}
      </section>
    </>
  );
}

function SurveyForm({ s, onSent }: { s: SurveyView; onSent(): void }) {
  const { t, l, lang } = useI18n();
  const [step, setStep] = useState(1);
  const [d, setD] = useState<SurveyDraft>(() => draftFrom(s));
  const { busy, error, run } = useAct();
  const set = (p: Partial<SurveyDraft>) => setD({ ...d, ...p });
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const questions = questionsFor(d, s.questions);
  return (
    <>
      <header className="me-head">
        <div>
          <div className="pd-k">{t('m.sv.head', { year: s.year, step, n: STEPS, to: fmtDay(s.open.to, lang, { day: 'numeric', month: 'long' }) })}</div>
          <h1>{t(`m.sv.s${step}`)}</h1>
          {s.answer && step === 1 ? <div className="pd-k">{t('m.sv.already')}</div> : null}
          {s.invitation && step === 1 ? <div className="pd-k">{t('m.sv.joiner', { to: fmtDay(s.open.to, lang, { day: 'numeric', month: 'long' }) })}</div> : null}
          {s.reward.kind === 'draw' && step === 1 ? <div className="pd-k">{t('m.sv.drawLine', { prize: l(s.reward.prize), n: s.reward.winners })}</div> : null}
        </div>
      </header>
      <div className="pd-bar" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step}>
        <span style={{ width: `${(step / STEPS) * 100}%`, background: 'var(--accent)' }} />
      </div>
      {step === 1 ? <WeekEditor<SurveyDraft> d={d} set={setD} /> : null}
      {step === 2 ? (
        <>
          {s.alternatives.length === 0 ? <p className="pd-card pd-k">{t('m.sv.noAlt')}</p> : null}
          {s.alternatives.map((a) => (
            <section key={a.mode} className="pd-card me-stack">
              <b>{t('m.sv.would', { mode: t(`m.main.${a.mode}`).toLowerCase() })}</b>
              <span className="pd-k">{t('m.sv.because', { why: l(a.why) })}</span>
              {leversFor(a.mode, s.levers).map((lv) => {
                const k = willingKey(a.mode, lv.id);
                return (
                  <div key={lv.id} className="me-stack">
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
          ))}
          {s.contacts.length ? (
            <section className="pd-card me-stack">
              <b>{t('m.sv.contactHead')}</b>
              {s.contacts.map((c) => (
                <label key={c} className="me-opt-head">
                  <span>{t(`m.sv.contact.${c}`)}</span>
                  <input type="checkbox" checked={d.contact.includes(c)} onChange={() => set({ contact: toggle(d.contact, c) })} />
                </label>
              ))}
              <span className="pd-k">{t('m.sv.contactNote')}</span>
            </section>
          ) : null}
          {s.measures.length ? (
            <section className="pd-card me-stack">
              <b>{t('m.sv.knownHead')}</b>
              {s.measures.map((m) => (
                <label key={m.id} className="me-opt-head">
                  <span>{l(m.text)}</span>
                  <input type="checkbox" checked={d.known.includes(m.id)} onChange={() => set({ known: toggle(d.known, m.id) })} />
                </label>
              ))}
            </section>
          ) : null}
        </>
      ) : null}
      {step === 3 ? (
        <>
          <section className="pd-card me-stack">
            <span>{t('m.sv.satisfaction')}</span>
            <div className="me-row">
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <Chip key={n} on={d.satisfaction === n} onClick={() => set({ satisfaction: d.satisfaction === n ? null : n })} label={t(`m.sv.sat${n}`)}>
                  {n}
                </Chip>
              ))}
            </div>
            <span className="pd-k">{t('m.sv.satScale')}</span>
            <span>{t('m.sv.barrier')}</span>
            <div className="me-row">
              {BARRIERS.map((b) => (
                <Chip key={b} on={d.barrier === b} onClick={() => set({ barrier: d.barrier === b ? null : b })}>
                  {t(`m.barrier.${b}`)}
                </Chip>
              ))}
            </div>
            <label className="me-form">
              <span className="pd-k">{t('m.sv.barrierText')}</span>
              <textarea rows={3} value={d.barrierText} onChange={(e) => set({ barrierText: e.target.value })} />
            </label>
          </section>
          {questions.map((q) => (
            <CompanyQuestion key={q.id} q={q} value={d.company[q.id]} onChange={(v) => set({ company: { ...d.company, [q.id]: v } })} />
          ))}
        </>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
      <div className="me-row">
        {step > 1 ? (
          <button className="pd-btn" onClick={() => setStep(step - 1)}>
            {t('m.sv.back')}
          </button>
        ) : null}
        {step < STEPS ? (
          <button className="pd-btn pri" disabled={!stepDone(step, d)} onClick={() => setStep(step + 1)}>
            {t('m.sv.next')}
          </button>
        ) : (
          <button className="pd-btn pri" disabled={busy || !stepDone(1, d)} onClick={() => void run((c) => c.call('PUT /api/me/survey', { body: surveyBody(d, s) }), onSent)}>
            {t('m.sv.send')}
          </button>
        )}
      </div>
      <p className="pd-k">{t('m.sv.privacy')}</p>
    </>
  );
}

function CompanyQuestion({ q, value, onChange }: { q: SurveyQuestion; value: number[] | number | string | undefined; onChange(v: number[] | number | string): void }) {
  const { t, l } = useI18n();
  const picked = Array.isArray(value) ? value : typeof value === 'number' ? [value] : [];
  return (
    <section className="pd-card me-stack">
      <span>{l(q.text)}</span>
      {q.kind === 'text' ? (
        <textarea rows={3} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} aria-label={l(q.text)} />
      ) : q.kind === 'scale' ? (
        <>
          <div className="me-row">
            {[1, 2, 3, 4, 5].map((n) => (
              <Chip key={n} on={value === n} onClick={() => onChange(n)}>
                {String(n)}
              </Chip>
            ))}
          </div>
          <span className="pd-k">{t('m.sv.satScale')}</span>
        </>
      ) : (
        <div className="me-row">
          {(q.choices ?? []).map((c, i) => (
            <Chip key={i} on={picked.includes(i)} onClick={() => onChange(q.kind === 'many' ? (picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]) : [i])}>
              {l(c)}
            </Chip>
          ))}
        </div>
      )}
    </section>
  );
}

/** E6 week check (SV3, `#me/week`): the usual week, pre-filled, confirmed in one screen. */
export function WeekCheck() {
  const res = useRoute('GET /api/me/week-check', {});
  return <Show res={res}>{(v) => <WeekCheckForm key={v.weekAt ?? 'new'} v={v} />}</Show>;
}

function WeekCheckForm({ v }: { v: WeekCheckView }) {
  const { t, lang } = useI18n();
  const [d, setD] = useState<WeekDraft>(() => weekDraftFrom(v.prefill));
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAct();
  const why = weekCheckReasonKey(v);
  if (done)
    return (
      <section className="pd-card me-stack me-done" role="status">
        <h1>{t('m.sv.wcDone')}</h1>
        <a href={to.today()}>{t('m.sv.home')}</a>
      </section>
    );
  return (
    <>
      <header className="me-head">
        <div>
          <h1>{t('m.sv.wcTitle')}</h1>
          {why ? <div className="pd-k">{t(why)}</div> : null}
          {v.weekAt ? <div className="pd-k">{t('m.sv.wcLast', { date: fmtDay(v.weekAt.slice(0, 10), lang) })}</div> : null}
        </div>
      </header>
      {v.surveyOpen ? (
        <p className="pd-card">
          <a href={to.survey()}>{t('m.sv.wcSurveyOpen')}</a>
        </p>
      ) : null}
      <WeekEditor d={d} set={setD} />
      {error ? <p className="pd-error">{error}</p> : null}
      <button className="pd-btn pri" disabled={busy || !stepDone(1, d)} onClick={() => void run((c) => c.call('PUT /api/me/week-check', { body: weekCheckBody(d) }), () => setDone(true))}>
        {t('m.sv.wcConfirm')}
      </button>
      <p className="pd-k">{t('m.sv.wcPrivacy')}</p>
    </>
  );
}
