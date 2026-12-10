/**
 * N10 Benefits: one place for what the company gives me, in four views: Mine (what I hold, with
 * its terms, and what starts later), Ask for (the offers), Requests (with the desk's messages per
 * request), Payments (month by month).
 *
 *   #benefits/mine   #benefits/ask[/<offerId>]   #benefits/requests[/<requestId>]   #benefits/payments
 */
import type { CompanySetup } from '@pareto/parking/contract';
import type { Grant, Offer } from '@pareto/parking';
import { formatChf, Show, spaceLabel, Tabs, useI18n, useRoute } from '@pareto/parking-ui';
import { mineOf, priceNow, type MineRow } from '../lib/benefits.js';
import { ScreenPathProvider, to, useScreenPath, type BenefitsView } from '../lib/nav.js';
import { fmtDay } from '../lib/ui.js';
import { useWide } from '../lib/layout.js';
import { requestsWaiting } from '../lib/waiting.js';
import { Offers } from './Offers.js';
import { GrantTerms, Requests } from './Requests.js';
import { Payments } from './Payments.js';

const VIEWS: BenefitsView[] = ['mine', 'ask', 'requests', 'payments'];

export function BenefitsScreen() {
  const { t } = useI18n();
  const [, sub, ...rest] = useScreenPath();
  const grants = useRoute('GET /api/me/grants', {});
  const requests = useRoute('GET /api/me/requests', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  // With nothing held, Benefits opens on what I can ask for.
  const holds = grants.state === 'ok' && today ? mineOf(grants.data, today).length > 0 : true;
  const view: BenefitsView = VIEWS.includes(sub as BenefitsView) ? (sub as BenefitsView) : holds ? 'mine' : 'ask';
  const waiting = requests.state === 'ok' ? requestsWaiting(requests.data).length : 0;
  // A computer: Ask for is a sidebar item of its own, so Benefits is "My benefits" without it.
  const wide = useWide();
  const askAlone = wide && view === 'ask';
  return (
    <>
      <header className="me-head">
        <h1>{askAlone ? t('m.dk.side.ask') : wide ? t('m.dk.myBenefits') : t('m.tab.benefits')}</h1>
      </header>
      {askAlone ? null : (
        <Tabs
          label={t('m.tab.benefits')}
          value={view}
          stretch={!wide}
          items={[
            { id: 'mine', label: t('m.ben.mine'), href: to.mine() },
            ...(wide ? [] : [{ id: 'ask', label: t('m.ben.ask'), href: to.offers() }]),
            { id: 'requests', label: t('m.ben.requests'), href: to.requests(), badge: waiting },
            { id: 'payments', label: t('m.ben.payments'), href: to.payments() },
          ]}
        />
      )}
      {view === 'mine' ? (
        <Mine today={today} />
      ) : view === 'ask' ? (
        <ScreenPathProvider path={['offers', ...rest]}>
          <Offers />
        </ScreenPathProvider>
      ) : view === 'requests' ? (
        <ScreenPathProvider path={['requests', ...rest]}>
          <Requests />
        </ScreenPathProvider>
      ) : (
        <Payments today={today} />
      )}
    </>
  );
}

function Mine({ today }: { today: string }) {
  const { t } = useI18n();
  const grants = useRoute('GET /api/me/grants', {});
  const offers = useRoute('GET /api/offers', {});
  const company = useRoute('GET /api/company', {});
  return (
    <Show res={grants}>
      {(gs) => {
        const rows = today ? mineOf(gs, today) : [];
        if (!rows.length)
          return (
            <p className="pd-k">
              {t('m.ben.none')} <a href={to.offers()}>{t('m.ben.ask')}</a>
            </p>
          );
        const offer = (id: string) => (offers.state === 'ok' ? offers.data.offers.find((o) => o.id === id) : undefined);
        return (
          <div className="me-list">
            {rows.map((r) => (
              <MineCard key={r.grant.id} r={r} offer={offer(r.grant.offerId)} co={company.state === 'ok' ? company.data : null} today={today} />
            ))}
          </div>
        );
      }}
    </Show>
  );
}

const PERMITS: Grant['kind'][] = ['permit', 'carpoolPermit'];

function MineCard({ r, offer, co, today }: { r: MineRow; offer?: Offer; co: CompanySetup | null; today: string }) {
  const { t, l, lang } = useI18n();
  const g = r.grant;
  const long = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  const carPark = g.carParkId ? (co?.carParks.find((c) => c.id === g.carParkId)?.name ?? g.carParkId) : null;
  const p = priceNow(g, today);
  const unit = offer?.price?.unit;
  const price = (chf: number) => (unit && unit !== 'free' ? t(`m.price.${unit}`, { chf: formatChf(chf, lang) }) : formatChf(chf, lang));
  const facts = [
    carPark,
    g.space ? t('m.book.spaceN', { space: spaceLabel(g.space, lang) }) : null,
    g.plate ? t('m.ben.plate', { plate: g.plate }) : null,
    g.crewRole ? t(`m.ben.crew.${g.crewRole}`) : null,
  ].filter(Boolean);
  return (
    <section className={`pd-card me-stack${r.when === 'now' ? ' me-held' : ''}`} aria-label={offer ? l(offer.name) : g.offerId} data-testid="mine-card">
      <div className="me-opt-head">
        <b>{offer ? l(offer.name) : g.offerId}</b>
        <span className={`pd-pill me-pill${r.when === 'now' ? ' on' : ''}`}>{r.when === 'now' ? t('m.ben.now') : t('m.ben.from', { date: fmtDay(g.from, lang) })}</span>
      </div>
      {facts.length ? <span>{facts.join(' · ')}</span> : null}
      <span className="pd-k">
        {[
          r.when === 'coming' ? t('m.ben.period', { from: fmtDay(g.from, lang, long), to: fmtDay(r.lastDay, lang, long) }) : t('m.ben.until', { date: fmtDay(r.lastDay, lang, long) }),
          p.chf !== undefined && p.chf > 0 ? price(p.chf) : null,
          g.subsidyChf ? t('m.ben.subsidy', { chf: formatChf(g.subsidyChf, lang) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {p.next ? <span className="me-req-reason">{t('m.ben.priceFrom', { date: fmtDay(p.next.from, lang, long), price: price(p.next.chf) })}</span> : null}
      <GrantTerms g={g} today={today} />
      <div className="me-row">
        {PERMITS.includes(g.kind) && g.crewRole !== 'passenger' && r.when === 'now' ? (
          <a className="pd-btn" href={to.days('release')}>
            {t('m.ben.releaseDays')}
          </a>
        ) : null}
        <a className="pd-btn" href={to.requests(g.requestId)}>
          {t('m.ben.seeRequest')}
        </a>
      </div>
    </section>
  );
}
