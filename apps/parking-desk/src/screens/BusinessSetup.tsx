/**
 * JM task 2 (O2, Cyprien 15 Dec 2026): Business setup, in the Business group. Request types (work day, new place,
 * other request) and the travel policy in tabs: trips, claims, fleet. Replaces the Travel policy screen
 * (`#travel-policy` opens the Trips tab). A tab whose module is off is left out.
 */
import { ScreenHead, Show, Tabs, href, useI18n, useRoute } from '@pareto/parking-ui';
import { SettingsLock } from '../components/SettingsLock.js';
import { useModules } from '../lib/modules.js';
import { Offers } from './Offers.js';
import { PolicyEditor, type PolicyPart } from './fleet/TravelPolicy.js';

const PARTS: PolicyPart[] = ['trips', 'claims', 'fleet'];

export function BusinessSetup({ tab, id }: { tab?: string; id?: string }) {
  const { t } = useI18n();
  const modules = useModules();
  const res = useRoute('GET /api/company', {});
  const on = (p: PolicyPart) => (p === 'trips' ? modules.travelExpense || modules.fleet : p === 'claims' ? modules.travelExpense : modules.fleet);
  const tabs = [{ id: 'types', label: t('d.rt.title'), href: href('business-setup', 'types') }, ...PARTS.filter(on).map((p) => ({ id: p, label: t(`d.bs.tab.${p}`), href: href('business-setup', p) }))];
  const current = tabs.some((x) => x.id === tab) ? tab! : 'types';
  return (
    <>
      <ScreenHead id="A19" title={t('d.bs.title')} />
      <Tabs label={t('d.bs.title')} value={current} items={tabs} />
      {current === 'types' ? (
        <Offers category="business" base={['business-setup', 'types']} id={id} embedded />
      ) : (
        <Show res={res}>
          {(c) => (
            <>
              <SettingsLock greyed />
              <PolicyEditor c={c} part={current as PolicyPart} />
            </>
          )}
        </Show>
      )}
    </>
  );
}
