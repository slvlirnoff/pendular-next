import type { DayKind, Direction } from '@pareto/reach/types';
import type { Place } from '../lib/api.js';
import { useWords, type Key } from '../i18n/index.js';
import { Seg } from './Seg.js';
import { SiteField } from './SiteField.js';

export interface SetupValue {
  site: Place | null;
  dir: Direction;
  day: DayKind;
  from: string;
  to: string;
}

/** The window offered first for a direction: the morning towards the site, the evening home from it. */
export const DEFAULT_WINDOW: Record<Direction, { from: string; to: string }> = { to: { from: '07:00', to: '09:00' }, from: { from: '16:30', to: '18:30' } };

const DAYS: DayKind[] = ['weekday', 'saturday', 'sunday'];

/** What is computed: the site, the direction, the day and the window. */
export function Setup({ value, onChange, onGo, error }: { value: SetupValue; onChange: (v: SetupValue) => void; onGo: () => void; error: Key | null }) {
  const { t } = useWords();
  const set = (patch: Partial<SetupValue>): void => onChange({ ...value, ...patch });
  return (
    <form
      className="setup"
      onSubmit={(e) => {
        e.preventDefault();
        onGo();
      }}
    >
      <SiteField value={value.site} onChange={(site) => set({ site })} autoFocus={!value.site} />
      <div className="ctl">
        <span className="lab">{t('dir')}</span>
        <Seg
          label={t('dir')}
          value={value.dir}
          options={[
            { v: 'to', text: t('dir.to') },
            { v: 'from', text: t('dir.from') },
          ]}
          onChange={(dir) => {
            // The window follows the direction as long as it is the one offered.
            const was = DEFAULT_WINDOW[value.dir];
            set({ dir, ...(value.from === was.from && value.to === was.to ? DEFAULT_WINDOW[dir] : {}) });
          }}
        />
      </div>
      <div className="row">
        <label className="ctl">
          <span className="lab">{t('day')}</span>
          <select value={value.day} onChange={(e) => set({ day: e.target.value as DayKind })}>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {t(`day.${d}`)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="ctl window">
          <legend className="lab">{t(`window.${value.dir}`)}</legend>
          <div>
            <input type="time" step={300} required aria-label={t(`window.${value.dir}`)} value={value.from} onChange={(e) => set({ from: e.target.value })} />
            <span>{t('window.and')}</span>
            <input type="time" step={300} required aria-label={t('window.and')} value={value.to} onChange={(e) => set({ to: e.target.value })} />
          </div>
        </fieldset>
      </div>
      {error && (
        <p className="error" role="alert">
          {t(error)}
        </p>
      )}
      <button type="submit" className="primary">
        {t('go')}
      </button>
      <p className="note">{t('setup.note')}</p>
    </form>
  );
}
