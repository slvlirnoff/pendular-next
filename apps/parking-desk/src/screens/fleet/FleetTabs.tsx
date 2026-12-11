/**
 * Fleet screens (11 Dec 2026): one tab bar under the title, like Rounds | Tier policies and the
 * Requests/Grants state tabs (shared `Tabs`, links): Week | Day | List | Driving licences.
 */
import { href, Tabs, useI18n } from '@pareto/parking-ui';
import type { FleetView } from './Fleet.js';

export function FleetTabs({ at }: { at: FleetView | 'licences' }) {
  const { t } = useI18n();
  return (
    <Tabs
      label={t('d.fl.title')}
      value={at}
      items={[
        { id: 'week', label: t('d.fs.view.week'), href: href('fleet', 'week') },
        { id: 'day', label: t('d.fs.view.day'), href: href('fleet', 'day') },
        { id: 'list', label: t('d.fs.view.list'), href: href('fleet', 'list') },
        // Y10: driving licences on file, with their end date.
        { id: 'licences', label: t('d.b7.lic.title'), href: href('fleet-licences') },
      ]}
    />
  );
}
