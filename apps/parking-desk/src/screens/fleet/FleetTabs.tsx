/** N7: the fleet calendar and its vehicles are two tabs of one place, not a button that repeats the menu. */
import { href, useI18n } from '@pareto/parking-ui';

export function FleetTabs({ at }: { at: 'calendar' | 'vehicles' }) {
  const { t } = useI18n();
  return (
    <nav className="pd-seg" aria-label={t('d.fl.title')} style={{ margin: '4px 0 10px', alignSelf: 'flex-start', width: 'fit-content', display: 'inline-flex' }}>
      <a href={href('fleet')} aria-current={at === 'calendar' ? 'page' : undefined} aria-pressed={at === 'calendar'} role="button">
        {t('d.fx.tab.calendar')}
      </a>
      <a href={href('fleet-vehicles')} aria-current={at === 'vehicles' ? 'page' : undefined} aria-pressed={at === 'vehicles'} role="button">
        {t('d.fl.vehicles')}
      </a>
    </nav>
  );
}
