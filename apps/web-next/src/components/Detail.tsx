import { useMemo } from 'react';
import type { CommuteOption, CompareResult, Place } from '@pendular/engine/types';
import { MapPanel } from '@web/components/MapPanel.js';
import { chf, duration, num } from '@web/lib/format.js';
import { lastReturn, type TicketGroup } from '@web/lib/groups.js';
import { Rich, useI18n, type K } from '../i18n/index.js';
import type { FamilyId } from '../lib/families.js';
import { rowText } from '../lib/rows.js';
import { headTicket } from '../lib/tickets.js';
import { useTrips } from '../lib/trips.js';
import { CostTab } from './CostTab.js';
import { ChevronLeft, ChevronRight } from './Icons.js';
import { LineChain } from './LineChain.js';
import { Timeline } from './Timeline.js';

export type Tab = 'trip' | 'cost';
const TABS: Tab[] = ['trip', 'cost'];

/**
 * One way to work in full, beside the table: its map, then two tabs. "The trip" is the
 * timetable the ticket allows, to work and back; "The cost" is what to buy and what else to pay.
 */
export function Detail(props: {
  result: CompareResult;
  group: TicketGroup;
  shown: CommuteOption;
  family: { id: FamilyId; label: K };
  home: Place;
  work: Place;
  arrival: { from: string; to: string };
  daysSearched: number;
  tab: Tab;
  onTab: (t: Tab) => void;
  onBack: () => void;
}) {
  const { t, lang } = useI18n();
  const { result, group, shown } = props;
  const trips = useTrips(group, shown, props.home, props.work, props.arrival);
  const text = rowText(group, shown, t, lang, result.stamp.car);
  const cheapest = group.routes.find((o) => o.cost.yearly === group.yearly) ?? shown;
  const ticket = cheapest.cost.products[0];
  const drawn = trips.chosen?.drawn ?? shown.itinerary;
  const onMap = useMemo(() => [{ id: 'shown', itinerary: drawn }], [drawn]);
  const back = lastReturn(group);
  const within = back?.within === 'pass' ? t('opt.lastHomePass') : back?.within === 'route' ? t('opt.lastHomeRoute') : null;
  const saved = shown.co2SavedKgPerYear;
  const hasCar = result.options.some((o) => o.kind === 'car');

  return (
    <aside className="detail card" aria-label={t('det.label')}>
      <button type="button" className="link-button detail-back" onClick={props.onBack}>
        <ChevronLeft /> {t('det.back')}
      </button>
      <header className="detail-head">
        <div>
          <p className="detail-family">{t(props.family.label)}</p>
          <h2 tabIndex={-1} id="detail-h">
            <LineChain lead={text.lead} legs={text.legs} tail={text.tail} />
          </h2>
        </div>
        <p className="detail-ticket">
          {ticket && <span>{headTicket(ticket, t)}</span>}
          <strong>{t('det.perMonth', { chf: chf((ticket && ticket.yearly > 0 ? ticket.yearly : group.yearly) / 12, lang) })}</strong>
        </p>
        <dl className="detail-stats">
          <div>
            <dd>{chf(group.yearly, lang)}</dd>
            <dt>{t('det.aYear')}</dt>
          </div>
          <div>
            <dd>{duration(trips.chosen?.durationMin ?? group.minDuration)}</dd>
            <dt>{t('det.door')}</dt>
          </div>
          <div>
            <dd>{num(shown.co2KgPerYear, lang)} kg</dd>
            <dt>{t('det.co2')}</dt>
          </div>
        </dl>
      </header>

      <MapPanel home={props.home} work={props.work} options={onMap} selected="shown" />

      <div className="tabs" role="tablist">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`tab-${k}`}
            aria-selected={props.tab === k}
            aria-controls="detail-panel"
            tabIndex={props.tab === k ? 0 : -1}
            onClick={() => props.onTab(k)}
            // The arrow keys move between the tabs, as in any set of tabs.
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              const next = TABS[(TABS.indexOf(k) + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!;
              props.onTab(next);
              document.getElementById(`tab-${next}`)?.focus();
            }}
          >
            {t(`det.${k}`)}
          </button>
        ))}
      </div>

      <div className="detail-body" id="detail-panel" role="tabpanel" aria-labelledby={`tab-${props.tab}`}>
        {props.tab === 'cost' ? (
          <CostTab result={result} option={shown} daysSearched={props.daysSearched} />
        ) : (
          <div className="trip">
            {trips.timetable && (
              <div className="trip-controls">
                <div className="segmented" role="group" aria-label={t('planner.direction')}>
                  {(['out', 'back'] as const).map((d) => (
                    <button key={d} type="button" aria-pressed={trips.direction === d} onClick={() => trips.setDirection(d)}>
                      {t(`planner.${d}`)}
                    </button>
                  ))}
                </div>
                <div className="times" role="group" aria-label={t('det.leave')}>
                  <span className="times-label">{t('det.leave')}</span>
                  <button type="button" className="time is-step" aria-label={t('det.earlier')} title={t('det.earlier')} disabled={!trips.earlier} onClick={() => trips.earlier?.()}>
                    <ChevronLeft />
                  </button>
                  {trips.list.map((x) => (
                    <button key={x.key} type="button" className="time" aria-pressed={x === trips.chosen} onClick={() => trips.choose(x)}>
                      {x.departure}
                    </button>
                  ))}
                  <button type="button" className="time is-step" aria-label={t('det.later')} title={t('det.later')} disabled={!trips.later} onClick={() => trips.later?.()}>
                    <ChevronRight />
                  </button>
                </div>
              </div>
            )}
            <div role="status" aria-live="polite">
              {trips.status === 'loading' && <p className="hint is-busy">{t('planner.loading')}</p>}
              {trips.status === 'error' && <p className="hint is-error">{t('state.error')}</p>}
              {trips.status === 'ready' && trips.list.length === 0 && <p className="hint">{t('planner.none')}</p>}
            </div>
            {trips.chosen && trips.status !== 'error' && (
              <div className={trips.status === 'loading' ? 'is-stale' : undefined}>
                <Timeline legs={trips.chosen.legs} />
              </div>
            )}
            <ul className="facts">
              {back && (
                <li>
                  <Rich text={t('det.fact.lastHome', { time: back.last })} />
                  {within && <span className="qualifier"> · {within}</span>}
                </li>
              )}
              {!back && group.routes.some((o) => o.returnTrips === null) && <li className="warn">{t('opt.noReturn')}</li>}
              <li>
                <Rich text={t('det.fact.hours', { h: num(shown.hoursPerYear, lang) })} />
              </li>
              {saved !== undefined && saved > 0 && hasCar && (
                <li>
                  <Rich text={t('det.fact.saved', { kg: num(saved, lang) })} />
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
}
