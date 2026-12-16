import { useState, type ReactNode } from 'react';
import type { LatLon } from '@pareto/engine/types';
import { changedOptions } from '@pareto/paths/options';
import { CHILD_UNDER, DEFAULT_OPTIONS, MAX_ADULTS, MAX_CHILDREN, TRANSIT_GROUPS, type PathsPlace, type TripOptions } from '@pareto/paths/types';
import { placeName } from '../lib/places.js';
import { dayLabel } from '../lib/time.js';
import type { TimeChoice } from '../lib/url.js';
import { useI18n, type K, type T } from '../i18n/index.js';
import { Clock, Close, Down, FromDot, Sliders, Swap, ToPin } from './Icons.js';
import { PlaceField, type ChoiceSource } from './PlaceField.js';

/** "Leave now", "Depart Tue 15 Dec, 08:15", "Arrive …". */
export function timeLabel(time: TimeChoice, lang: string, t: T): string {
  if (time.mode === 'now') return t('p.time.now');
  return t(time.mode === 'arrive' ? 'p.time.arriveBy' : 'p.time.departAt', { day: dayLabel(time.at, lang), time: time.at.slice(11) });
}

interface Props {
  /** The name of the site, a link home: on top of the form. */
  brand?: ReactNode;
  from: PathsPlace | null;
  to: PathsPlace | null;
  time: TimeChoice;
  options: TripOptions;
  /** The local time now, by the service's clock: where a chosen time starts from. */
  nowLocal: () => string;
  near: () => LatLon | null;
  /** In a narrow window, once both ends are chosen, the form folds into one line. */
  folded: boolean;
  /** The empty field takes the focus: not on a touch screen, where the keyboard would hide the map. */
  autoFocus: boolean;
  onUnfold: () => void;
  onEnd: (end: 'from' | 'to', p: PathsPlace | null, source: ChoiceSource) => void;
  onLocate: (end: 'from' | 'to') => void;
  onSwap: () => void;
  onTime: (t: TimeChoice) => void;
  onOptions: (o: TripOptions) => void;
  onClose: () => void;
  onFieldFocus: (focused: boolean) => void;
}

/** The trip being planned: its two ends, when, and how. */
export function PlanForm(props: Props) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState<'time' | 'options' | null>(null);
  const changed = changedOptions(props.options);
  const toggle = (what: 'time' | 'options') => setOpen(open === what ? null : what);

  if (props.folded && props.from && props.to)
    return (
      <div className="plan is-folded">
        <button type="button" className="icon-button is-plain" aria-label={t('p.plan.close')} title={t('p.plan.close')} onClick={props.onClose}>
          <Close />
        </button>
        <button type="button" className="plan-summary" onClick={props.onUnfold}>
          <span className="plan-summary-ends">
            {placeName(props.from, t)} <span aria-hidden="true">→</span> {placeName(props.to, t)}
          </span>
          <small>
            {timeLabel(props.time, lang, t)}
            {changed > 0 ? ` · ${t('p.opt.changed', { n: changed })}` : ''}
          </small>
        </button>
      </div>
    );

  return (
    <form className="plan" role="search" aria-label={t('p.plan.title')} onSubmit={(e) => e.preventDefault()}>
      <div className="plan-head">
        {props.brand}
        <button type="button" className="icon-button is-plain plan-close" aria-label={t('p.plan.close')} title={t('p.plan.close')} onClick={props.onClose}>
          <Close />
        </button>
      </div>
      <div className="plan-ends">
        <div className="plan-fields">
          <PlaceField
            label={t('p.plan.from')}
            placeholder={t('p.plan.fromPh')}
            value={props.from}
            exclude={props.to}
            onChange={(p, s) => props.onEnd('from', p, s)}
            onLocate={() => props.onLocate('from')}
            near={props.near}
            lead={<FromDot />}
            showLabel
            // Mounted anew when the other end gets chosen: the field still empty takes the focus.
            key={`from-${props.to ? 1 : 0}`}
            autoFocus={props.autoFocus && !props.from}
            onFocusChange={props.onFieldFocus}
          />
          <PlaceField
            label={t('p.plan.to')}
            placeholder={t('p.plan.toPh')}
            value={props.to}
            exclude={props.from}
            onChange={(p, s) => props.onEnd('to', p, s)}
            onLocate={() => props.onLocate('to')}
            near={props.near}
            lead={<ToPin />}
            showLabel
            key={`to-${props.from ? 1 : 0}`}
            autoFocus={props.autoFocus && !!props.from && !props.to}
            onFocusChange={props.onFieldFocus}
          />
        </div>
        <button type="button" className="icon-button is-plain plan-swap" aria-label={t('p.plan.swap')} title={t('p.plan.swap')} onClick={props.onSwap}>
          <Swap />
        </button>
      </div>
      <div className="plan-tools">
        <button type="button" className="chip" aria-expanded={open === 'time'} aria-controls="plan-time" onClick={() => toggle('time')}>
          <Clock />
          <span>{timeLabel(props.time, lang, t)}</span>
          <Down />
        </button>
        <button type="button" className={changed ? 'chip is-set' : 'chip'} aria-expanded={open === 'options'} aria-controls="plan-options" onClick={() => toggle('options')}>
          <Sliders />
          <span>{t('p.opt.title')}</span>
          {changed > 0 && (
            <span className="chip-count" aria-label={t('p.opt.changed', { n: changed })}>
              {changed}
            </span>
          )}
        </button>
      </div>
      {open === 'time' && <TimeChooser time={props.time} nowLocal={props.nowLocal} onTime={props.onTime} />}
      {open === 'options' && <OptionsPanel options={props.options} onOptions={props.onOptions} />}
    </form>
  );
}

function TimeChooser({ time, nowLocal, onTime }: { time: TimeChoice; nowLocal: () => string; onTime: (t: TimeChoice) => void }) {
  const { t } = useI18n();
  const at = time.mode === 'now' ? nowLocal() : time.at;
  const set = (mode: 'depart' | 'arrive', next: string) => {
    // A field emptied by hand is not a time: the choice stays as it was.
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(next)) onTime({ mode, at: next });
  };
  const mode = time.mode === 'arrive' ? 'arrive' : 'depart';
  return (
    <fieldset id="plan-time" className="plan-panel">
      <legend className="sr-only">{t('p.time.when')}</legend>
      <div className="segmented" role="group" aria-label={t('p.time.when')}>
        <button type="button" aria-pressed={time.mode === 'now'} onClick={() => onTime({ mode: 'now' })}>
          {t('p.time.leaveNow')}
        </button>
        <button type="button" aria-pressed={time.mode === 'depart'} onClick={() => set('depart', at)}>
          {t('p.time.depart')}
        </button>
        <button type="button" aria-pressed={time.mode === 'arrive'} onClick={() => set('arrive', at)}>
          {t('p.time.arrive')}
        </button>
      </div>
      <div className="plan-when">
        <label>
          <span>{t('p.time.date')}</span>
          <input type="date" value={at.slice(0, 10)} onChange={(e) => set(mode, `${e.target.value}T${at.slice(11)}`)} />
        </label>
        <label>
          <span>{t('p.time.time')}</span>
          <input type="time" value={at.slice(11)} onChange={(e) => set(mode, `${at.slice(0, 10)}T${e.target.value}`)} />
        </label>
      </div>
    </fieldset>
  );
}

function OptionsPanel({ options: o, onOptions }: { options: TripOptions; onOptions: (o: TripOptions) => void }) {
  const { t } = useI18n();
  const set = (part: Partial<TripOptions>) => onOptions({ ...o, ...part });
  const toggleMode = (g: (typeof TRANSIT_GROUPS)[number]) => {
    const modes = o.modes.includes(g) ? o.modes.filter((m) => m !== g) : TRANSIT_GROUPS.filter((m) => m === g || o.modes.includes(m));
    // Everything unticked would leave nothing to travel on: the last one stays.
    if (modes.length > 0) set({ modes });
  };
  return (
    <fieldset id="plan-options" className="plan-panel">
      <legend className="sr-only">{t('p.opt.title')}</legend>
      <div className="travellers" role="group" aria-label={t('p.opt.travellers')}>
        <label className="row-field">
          <span>{t('p.opt.adults')}</span>
          <select value={o.adults} onChange={(e) => set({ adults: Number(e.target.value) })}>
            {Array.from({ length: MAX_ADULTS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {o.children.map((age, i) => (
          <div key={i} className="row-field child-row">
            <label htmlFor={`child-${i}`}>{t('p.opt.childAge', { n: i + 1 })}</label>
            <select id={`child-${i}`} value={age} onChange={(e) => set({ children: o.children.map((a, j) => (j === i ? Number(e.target.value) : a)) })}>
              {Array.from({ length: CHILD_UNDER }, (_, n) => n).map((n) => (
                <option key={n} value={n}>
                  {t('p.opt.years', { n })}
                </option>
              ))}
            </select>
            <button type="button" className="icon-button is-plain is-small" aria-label={t('p.opt.removeChild', { n: i + 1 })} title={t('p.opt.removeChild', { n: i + 1 })} onClick={() => set({ children: o.children.filter((_, j) => j !== i) })}>
              <Close />
            </button>
          </div>
        ))}
        {o.children.length < MAX_CHILDREN && (
          <button type="button" className="link-button" onClick={() => set({ children: [...o.children, 8] })}>
            {t('p.opt.addChild')}
          </button>
        )}
      </div>
      <label className="row-field">
        <span>{t('p.opt.changes')}</span>
        <select value={o.maxChanges === null ? 'any' : String(o.maxChanges)} onChange={(e) => set({ maxChanges: e.target.value === 'any' ? null : (Number(e.target.value) as 0 | 1 | 2) })}>
          {(['any', '2', '1', '0'] as const).map((v) => (
            <option key={v} value={v}>
              {t(`p.opt.changes.${v}` as K)}
            </option>
          ))}
        </select>
      </label>
      <label className="row-field">
        <span>{t('p.opt.walk')}</span>
        <select value={o.walk} onChange={(e) => set({ walk: e.target.value as TripOptions['walk'] })}>
          {(['slow', 'normal', 'fast'] as const).map((v) => (
            <option key={v} value={v}>
              {t(`p.opt.walk.${v}` as K)}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={o.stepFree} onChange={(e) => set({ stepFree: e.target.checked })} />
        <span>{t('p.opt.stepFree')}</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={o.bikeAlong} onChange={(e) => set({ bikeAlong: e.target.checked })} />
        <span>{t('p.opt.bikeAlong')}</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={o.onDemand} onChange={(e) => set({ onDemand: e.target.checked })} />
        <span>{t('p.opt.onDemand')}</span>
      </label>
      {/* With the bike along, both ends are ridden: the two choices below have nothing to add. */}
      {!o.bikeAlong && (
        <>
          <label className="row-field">
            <span>{t('p.opt.access')}</span>
            <select value={o.access} onChange={(e) => set({ access: e.target.value as TripOptions['access'] })}>
              {(['walk', 'bike', 'car'] as const).map((v) => (
                <option key={v} value={v}>
                  {t(`p.opt.by.${v}` as K)}
                </option>
              ))}
            </select>
          </label>
          <label className="row-field">
            <span>{t('p.opt.egress')}</span>
            <select value={o.egress} onChange={(e) => set({ egress: e.target.value as TripOptions['egress'] })}>
              {(['walk', 'bike'] as const).map((v) => (
                <option key={v} value={v}>
                  {t(`p.opt.by.${v}` as K)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <div className="modes" role="group" aria-label={t('p.opt.modes')}>
        <span className="modes-label">{t('p.opt.modes')}</span>
        <div className="modes-row">
          {TRANSIT_GROUPS.map((g) => (
            <button key={g} type="button" className="toggle" aria-pressed={o.modes.includes(g)} onClick={() => toggleMode(g)}>
              {t(`p.opt.mode.${g}` as K)}
            </button>
          ))}
        </div>
      </div>
      {changedOptions(o) > 0 && (
        <button type="button" className="link-button" onClick={() => onOptions({ ...DEFAULT_OPTIONS, modes: [...DEFAULT_OPTIONS.modes], children: [] })}>
          {t('p.opt.reset')}
        </button>
      )}
    </fieldset>
  );
}

