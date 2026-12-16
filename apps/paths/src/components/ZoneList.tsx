import type { FlexZoneSummary } from '@pareto/paths/types';
import { useI18n } from '../i18n/index.js';

interface Props {
  /** The zones in view only. */
  zones: FlexZoneSummary[];
  shown: boolean;
  /** The zone open on the page. */
  open: string | null;
  onShown: (on: boolean) => void;
  onOpen: (z: FlexZoneSummary) => void;
}

/** Over the map: the on-demand zones in view, each opening its card, and whether they are drawn. */
export function ZoneList({ zones, shown, open, onShown, onOpen }: Props) {
  const { t } = useI18n();
  return (
    <section className="zone-list" aria-labelledby="zone-list-h">
      <h2 id="zone-list-h" className="zone-list-title">
        {t('p.zone.inView')}
      </h2>
      <label className="check is-small">
        <input type="checkbox" checked={shown} onChange={(e) => onShown(e.target.checked)} />
        <span>{t('p.zone.show')}</span>
      </label>
      <ul>
        {zones.slice(0, 8).map((z) => (
          <li key={z.id}>
            <button type="button" className={open === z.id ? 'zone-link is-open' : 'zone-link'} aria-current={open === z.id ? 'true' : undefined} onClick={() => onOpen(z)}>
              <span className="zone-swatch" aria-hidden="true" />
              {z.name}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
