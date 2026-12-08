import { PlaceInput } from '@web/components/PlaceInput.js';
import type { SearchState } from '@web/lib/state.js';
import { useI18n } from '../i18n/index.js';
import { Swap } from './Icons.js';
import { Situation } from './Situation.js';
import { track } from '@web/lib/track.js';

/** The first page: two places and one button. What the comparison assumes sits below, ready to change. */
export function Start(props: { state: SearchState; onChange: (s: SearchState) => void; onSubmit: () => void; examples: { label: string; href: string }[] }) {
  const { t } = useI18n();
  const s = props.state;
  const ready = !!s.home && !!s.work && s.weekdays.length > 0;
  return (
    <div className="start">
      <div className="start-head">
        <h1 tabIndex={-1}>{t('app.tagline')}</h1>
        <p className="lead">{t('next.lead')}</p>
      </div>
      <form
        className="start-form card"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) props.onSubmit();
        }}
      >
        <div className="start-places">
          <PlaceInput label={t('form.home')} value={s.home} onChange={(p) => props.onChange({ ...s, home: p })} />
          <button type="button" className="icon-button" aria-label={t('form.swap')} title={t('form.swap')} onClick={() => props.onChange({ ...s, home: s.work, work: s.home })}>
            <Swap />
          </button>
          <PlaceInput label={t('form.work')} value={s.work} onChange={(p) => props.onChange({ ...s, work: p })} />
          <button type="submit" className="primary" disabled={!ready}>
            {t('form.submit')}
          </button>
        </div>
        <Situation label={t('next.assume')} state={s} onChange={props.onChange} />
      </form>
      <p className="examples">
        <span>{t('empty.title')} :</span>
        {props.examples.map((e) => (
          <a key={e.label} href={e.href} onClick={() => track('example', { label: e.label })}>
            {e.label}
          </a>
        ))}
      </p>
    </div>
  );
}
