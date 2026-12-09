/**
 * "2 PT connections between 07:00 and 08:00" (C2): how often PT reaches the site in the person's
 * arrival window. Red when under the company's bad-PT minimum (CompanyConfig.badPt).
 */
import { ptConnectionsOf, TOOL_DEFAULTS } from '@pareto/parking';
import type { CommuteRecord } from '@pareto/parking/fixtures';
import { useI18n, useRoute } from '@pareto/parking-ui';

export function PtConnections({ commute }: { commute: CommuteRecord | null | undefined }) {
  const { t } = useI18n();
  const cfg = useRoute('GET /api/company/config', {});
  const pc = ptConnectionsOf(commute);
  if (!pc) return null;
  const min = cfg.state === 'ok' ? cfg.data.config.badPt.minDeparturesInWindow : TOOL_DEFAULTS.badPt.minDeparturesInWindow;
  const low = pc.count < min;
  return (
    <span style={low ? { color: 'var(--signal)' } : undefined} title={pc.estimated ? t('d.pt.estimatedWhy') : undefined}>
      {t(pc.estimated ? 'd.pt.connectionsEst' : 'd.pt.connections', { n: pc.count, from: pc.from, to: pc.to })}
      {low ? ` · ${t('d.pt.underMin', { min })}` : ''}
    </span>
  );
}
