/**
 * JM task 2 (O7, O8, Cyprien 15 Dec 2026): the Operations group, things done for someone else and paid by the host's
 * cost centre: the requests (visitors, taxis, other), the taxis to book, and the operations request types.
 */
import { ScreenHead, Tabs, href, useI18n } from '@pareto/parking-ui';
import { useReadOnly } from '../lib/data.js';
import { Offers } from './Offers.js';
import { RequestsList } from './Requests.js';
import { TaxiList } from './Taxis.js';

export function Operations({ tab, id }: { tab?: string; id?: string }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  const tabs = [
    { id: 'requests', label: t('d.ops.tab.requests'), href: href('operations', 'requests') },
    { id: 'taxis', label: t('d.tx.title'), href: href('operations', 'taxis') },
    ...(readOnly ? [] : [{ id: 'types', label: t('d.rt.title'), href: href('operations', 'types') }]),
  ];
  const current = tabs.some((x) => x.id === tab) ? tab! : 'requests';
  return (
    <>
      <ScreenHead id="A22" title={t('d.ops.title')} />
      <Tabs label={t('d.ops.title')} value={current} items={tabs} />
      {current === 'taxis' ? <TaxiList /> : current === 'types' ? <Offers category="operations" base={['operations', 'types']} id={id} embedded /> : <RequestsList category="operations" embedded />}
    </>
  );
}
