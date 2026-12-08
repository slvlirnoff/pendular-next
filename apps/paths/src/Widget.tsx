import { useState } from 'react';
import { CONFIG } from './config.js';
import { FromDot, ToPin } from './components/Icons.js';
import { PlaceField } from './components/PlaceField.js';
import { timeLabel } from './components/PlanForm.js';
import { langFromPath, pageHref, pageQuery } from './lib/route.js';
import { toLocal } from './lib/time.js';
import { track } from './lib/track.js';
import { fromQuery, toQuery, type View } from './lib/url.js';
import { useI18n } from './i18n/index.js';

/**
 * The search box alone, for a home page or a partner's site to embed in a frame:
 *   <iframe src="https://…/paths/fr/widget#to=46.80315,7.15105~Fribourg/Freiburg~sch_Parentch:1:sloid:4100" …>
 * Its address takes what the planner's takes (from, to, t, arr, o), so that an end or a time can
 * be filled in beforehand; `target=_top` opens the planner in place of the embedding page
 * instead of in a new tab. Nothing is searched here: "Search" opens the planner.
 */
export function Widget() {
  const { t, lang } = useI18n();
  const [view, setView] = useState<View>(() => ({ ...fromQuery(pageQuery()), plan: true }));
  const target = new URLSearchParams(pageQuery()).get('target') === '_top' ? '_top' : '_blank';
  const planner = CONFIG.plannerUrl ? `${CONFIG.plannerUrl.replace(/\/$/, '')}/${lang}/` : pageHref(langFromPath(location.pathname));
  const href = `${planner}#${toQuery(view)}`;
  const at = view.time.mode === 'now' ? toLocal(new Date()) : view.time.at;
  return (
    <form
      className="widget"
      aria-label={t('p.widget.title')}
      onSubmit={(e) => {
        e.preventDefault();
        track({ event: 'widget_search', from: !!view.from, to: !!view.to });
        window.open(href, target, 'noopener');
      }}
    >
      <h1>{t('p.widget.title')}</h1>
      <div className="plan-fields">
        <PlaceField label={t('p.plan.from')} placeholder={t('p.plan.fromPh')} value={view.from} onChange={(from) => setView({ ...view, from })} near={() => null} lead={<FromDot />} showLabel />
        <PlaceField label={t('p.plan.to')} placeholder={t('p.plan.toPh')} value={view.to} onChange={(to) => setView({ ...view, to })} near={() => null} lead={<ToPin />} showLabel />
      </div>
      <div className="widget-when">
        <div className="segmented" role="group" aria-label={t('p.time.when')}>
          <button type="button" aria-pressed={view.time.mode === 'now'} onClick={() => setView({ ...view, time: { mode: 'now' } })}>
            {t('p.time.leaveNow')}
          </button>
          <button type="button" aria-pressed={view.time.mode === 'depart'} onClick={() => setView({ ...view, time: { mode: 'depart', at } })}>
            {t('p.time.depart')}
          </button>
          <button type="button" aria-pressed={view.time.mode === 'arrive'} onClick={() => setView({ ...view, time: { mode: 'arrive', at } })}>
            {t('p.time.arrive')}
          </button>
        </div>
        {view.time.mode !== 'now' && (
          <input
            type="datetime-local"
            aria-label={timeLabel(view.time, lang, t)}
            value={view.time.at}
            onChange={(e) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(e.target.value) && setView({ ...view, time: { mode: view.time.mode as 'depart' | 'arrive', at: e.target.value.slice(0, 16) } })}
          />
        )}
      </div>
      <button type="submit" className="button is-primary" disabled={!view.from && !view.to}>
        {t('p.widget.submit')}
      </button>
    </form>
  );
}
