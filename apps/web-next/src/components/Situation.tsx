import { useEffect, useId, useRef, useState } from 'react';
import type { AgeGroup } from '@pendular/engine/types';
import type { SearchState } from '@web/lib/state.js';
import { useI18n } from '../i18n/index.js';
import { chipLabels, dayName, DAYS } from '../lib/situation.js';
import { ChevronDown } from './Icons.js';

const AGES: AgeGroup[] = ['child', 'youth', 'adult', 'senior'];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
type Panel = 'when' | 'you' | 'car';
const PANELS: Panel[] = ['when', 'you', 'car'];

/** A 24-hour time in half-hour steps: the same on every device, whatever its locale. */
function TimeSelect(props: { label: string; value: string; onChange: (v: string) => void }) {
  const options = TIMES.includes(props.value) ? TIMES : [...TIMES, props.value].sort();
  return (
    <select aria-label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      {options.map((v) => (
        <option key={v} value={v}>
          {v}
        </option>
      ))}
    </select>
  );
}

/**
 * Everything the comparison assumes about the commuter, as three chips that say it in words:
 * the schedule, the tickets, the car. Each opens a small panel; a change takes effect at once.
 * On a phone one line stands for the three and opens them together.
 */
export function Situation(props: { label: string; state: SearchState; onChange: (s: SearchState) => void }) {
  const { t, lang } = useI18n();
  const s = props.state;
  const set = <K extends keyof SearchState>(k: K, v: SearchState[K]) => props.onChange({ ...s, [k]: v });
  const [open, setOpen] = useState<Panel | 'all' | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const labels = chipLabels(s, t, lang);

  // A click elsewhere or Escape closes the open panel.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const panels: Record<Panel, { title: string; body: React.ReactNode }> = {
    when: {
      title: t('sit.when.h'),
      body: (
        <>
          <fieldset>
            <legend>{t('sit.when.days')}</legend>
            <div className="days">
              {DAYS.map((d) => {
                const on = s.weekdays.includes(d);
                return (
                  <button key={d} type="button" className="day" aria-pressed={on} aria-label={dayName(d, lang, 'long')} onClick={() => set('weekdays', on ? s.weekdays.filter((x) => x !== d) : [...s.weekdays, d])}>
                    {t(`day.${d}`)}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('form.arrival')}</legend>
            <div className="inline">
              <TimeSelect label={t('form.arrivalFrom')} value={s.from} onChange={(v) => set('from', v)} />
              <span aria-hidden="true">{t('form.and')}</span>
              <TimeSelect label={t('form.arrivalTo')} value={s.to} onChange={(v) => set('to', v)} />
            </div>
          </fieldset>
          <label className="number">
            <span>{t('form.weeksOff')}</span>
            <input type="number" min={0} max={51} value={s.weeksOff} onChange={(e) => set('weeksOff', Math.max(0, Math.min(51, Number(e.target.value) || 0)))} />
          </label>
        </>
      ),
    },
    you: {
      title: t('sit.you.h'),
      body: (
        <>
          <fieldset>
            <legend>{t('form.age')}</legend>
            <div className="segmented is-wide">
              {AGES.map((a) => (
                <button key={a} type="button" aria-pressed={s.ageGroup === a} onClick={() => set('ageGroup', a)}>
                  {t(`form.age.${a}`)}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="checks">
            <label className="check">
              <input type="checkbox" checked={s.halfFare} onChange={(e) => set('halfFare', e.target.checked)} />
              {t('form.halfFare')}
            </label>
            <label className="check">
              <input type="checkbox" checked={s.firstClass} onChange={(e) => set('firstClass', e.target.checked)} />
              {t('sit.you.first')}
            </label>
            <label className="check">
              <input type="checkbox" checked={s.vaudResident} onChange={(e) => set('vaudResident', e.target.checked)} />
              {t('form.vaud')}
            </label>
          </div>
        </>
      ),
    },
    car: {
      title: t('sit.car.h'),
      body: (
        <>
          <fieldset>
            <legend>{t('sit.car.km')}</legend>
            <div className="checks">
              {(['full', 'running'] as const).map((c) => (
                <label key={c} className="check is-two">
                  <input type="radio" name={`${id}-car`} checked={s.carCost === c} onChange={() => set('carCost', c)} />
                  <span>
                    {t(c === 'full' ? 'sit.car.fullLong' : 'sit.car.runLong')}
                    <small>{t(c === 'full' ? 'sit.car.fullSub' : 'sit.car.runSub')}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="number">
            <span>{t('form.parking')}</span>
            <input type="number" min={0} max={2000} step={10} value={s.parkingPerMonth} onChange={(e) => set('parkingPerMonth', Math.max(0, Math.min(2000, Number(e.target.value) || 0)))} />
          </label>
        </>
      ),
    },
  };

  return (
    <div className={`situation${open ? ` is-open open-${open}` : ''}`} ref={box}>
      <span className="situation-label">{props.label}</span>
      <button type="button" className="chip situation-summary" aria-expanded={open === 'all'} onClick={() => setOpen(open ? null : 'all')}>
        <span>
          <span className="situation-label">{props.label}</span>
          {labels.summary}
        </span>
        <ChevronDown />
      </button>
      {PANELS.map((k) => (
        <div key={k} className={`situation-item item-${k}`}>
          <button type="button" className="chip" aria-expanded={open === k} aria-controls={`${id}-${k}`} onClick={() => setOpen(open === k ? null : k)}>
            {labels[k]}
            <ChevronDown />
          </button>
          <section className="panel card" id={`${id}-${k}`} aria-label={panels[k].title}>
            <h2>{panels[k].title}</h2>
            {panels[k].body}
          </section>
        </div>
      ))}
    </div>
  );
}
