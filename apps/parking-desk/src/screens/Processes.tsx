/**
 * PF1 "How it works" (Cyprien 11 Dec): every process of the company as a diagram, drawn from the
 * tool's rules and the company's configuration (packages/parking flows.ts). Read only; each diagram
 * lists the settings it read and where they are set.
 */
import { useMemo } from 'react';
import { CardHead, href, ScreenHead, Tabs, useI18n, useRoute } from '@pareto/parking-ui';
import { processFlows, type Flow, type FlowGroup, type FlowInput, type Offer } from '@pareto/parking';
import { FlowDiagram, FlowLegend, FlowSettings } from '../components/FlowDiagram.js';
import { tr } from '../lib/task.js';

const GROUPS: FlowGroup[] = ['offers', 'rounds', 'grants', 'people', 'travel'];

/** The flows' input from the desk's data; null while loading. `offers` replaces the saved offers (the editor's draft). */
export function useFlowInput(offers?: Offer[]): FlowInput | null {
  const { lang } = useI18n();
  const o = useRoute('GET /api/offers', {});
  const p = useRoute('GET /api/round-policies', {});
  const c = useRoute('GET /api/company', {});
  const cfg = useRoute('GET /api/company/config', {});
  return useMemo(() => {
    if (o.state !== 'ok' || p.state !== 'ok' || c.state !== 'ok' || cfg.state !== 'ok') return null;
    return {
      lang,
      offers: offers ?? o.data.offers,
      groups: o.data.exclusivityGroups,
      policies: p.data,
      config: cfg.data.config,
      sites: c.data.sites,
      carParks: c.data.carParks,
    };
  }, [lang, offers, o, p, c, cfg]);
}

export function FlowCard({ flow, link }: { flow: Flow; link?: boolean }) {
  const { t } = useI18n();
  return (
    <section className="pd-card pd-stack" id={flow.id}>
      <CardHead title={tr(t, flow.title)}>
        {link && flow.offerId ? (
          <a className="pd-linkbtn" href={href('offers', flow.offerId)}>
            {t('d.flows.openOffer')}
          </a>
        ) : null}
      </CardHead>
      <FlowDiagram flow={flow} />
      <FlowSettings flow={flow} />
    </section>
  );
}

export function Processes({ tab }: { tab?: string }) {
  const { t } = useI18n();
  const input = useFlowInput();
  const flows = useMemo(() => (input ? processFlows(input) : []), [input]);
  const present = GROUPS.filter((g) => flows.some((f) => f.group === g));
  const group = (present.includes(tab as FlowGroup) ? tab : present[0] ?? 'offers') as FlowGroup;
  const shown = flows.filter((f) => f.group === group);
  return (
    <div className="pd-stack">
      <ScreenHead id="A21" title={t('d.flows.title')} sub={input ? t('d.flows.sub', { n: flows.length }) : '\u00a0'} />
      <Tabs
        label={t('d.flows.title')}
        value={group}
        items={present.map((g) => ({ id: g, label: `${t(`d.flows.group.${g}`)} (${flows.filter((f) => f.group === g).length})`, href: href('processes', g) }))}
      />
      <FlowLegend />
      {input ? shown.map((f) => <FlowCard key={f.id} flow={f} link />) : <p className="pd-k">{t('c.loading')}</p>}
    </div>
  );
}
