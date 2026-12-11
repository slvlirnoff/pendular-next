/** Fleet screens (11 Dec 2026): the Fleet screen (Week, Day, List) and the driving licences on file. */
import { href, Tabs, useI18n } from '@pareto/parking-ui';

export function FleetTabs({ at }: { at: 'vehicles' | 'licences' }) {
  const { t } = useI18n();
  return (
    <div>
      <Tabs
      label={t('d.fl.title')}
      value={at}
      items={[
        { id: 'vehicles', label: t('d.fs.tab.vehicles'), href: href('fleet') },
        // Y10: driving licences on file, with their end date.
        { id: 'licences', label: t('d.b7.lic.title'), href: href('fleet-licences') },
      ]}
      />
    </div>
  );
}
