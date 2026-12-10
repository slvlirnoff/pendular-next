/**
 * F10 / V2: the fleet and business-travel work on the Inbox (A1), so a desk user who starts the day
 * there sees it: open damage, late returns and inspections due (fleet), trips asking the desk and
 * claims off the Paths price (travel). Each part shows only when the role sees that area.
 */
import { href, useI18n, useRoute } from '@pareto/parking-ui';
import { useAccess } from '../lib/roles.js';

function FleetPart() {
  const { t } = useI18n();
  const res = useRoute('GET /api/fleet/calendar', {});
  if (res.state !== 'ok') return null;
  const n = res.data.tiles.needsYou;
  if (!n.count) return null;
  const parts = [
    n.damage ? t('d.fx.inbox.damage', { n: n.damage }) : '',
    n.lateReturns ? t('d.fx.inbox.late', { n: n.lateReturns }) : '',
    n.inspectionDue ? t('d.fx.inbox.inspection', { n: n.inspectionDue }) : '',
  ].filter(Boolean);
  return (
    <a className="dk-fx-row" href={href('fleet')}>
      <strong>{t('d.fx.inbox.fleet')}</strong>
      <span>{parts.join(' · ')}</span>
    </a>
  );
}

function TravelPart() {
  const { t } = useI18n();
  const res = useRoute('GET /api/travel/inbox', {});
  if (res.state !== 'ok') return null;
  const asks = res.data.tripsOutside.filter((r) => r.state === 'asksDesk').length;
  const claims = res.data.claimsOff.length;
  if (!asks && !claims) return null;
  const parts = [asks ? t('d.fx.inbox.trips', { n: asks }) : '', claims ? t('d.fx.inbox.claims', { n: claims }) : ''].filter(Boolean);
  return (
    <a className="dk-fx-row" href={href('travel')}>
      <strong>{t('d.fx.inbox.travel')}</strong>
      <span>{parts.join(' · ')}</span>
    </a>
  );
}

export function FleetInboxCard() {
  const { t } = useI18n();
  const access = useAccess();
  if (!access) return null;
  const fleet = access.see.includes('fleet');
  const travel = access.see.includes('travel');
  if (!fleet && !travel) return null;
  return (
    <section className="pd-card dk-fx-card" aria-label={t('d.fx.inbox.title')}>
      {fleet ? <FleetPart /> : null}
      {travel ? <TravelPart /> : null}
    </section>
  );
}
