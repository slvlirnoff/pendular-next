/**
 * N10 Benefits: one place for what the company gives me, in four views: Mine (what I hold, with
 * its terms, and what starts later), Ask for (the offers), Requests (with the desk's messages per
 * request), Payments (month by month).
 *
 *   #benefits/mine   #benefits/ask[/<offerId>]   #benefits/requests[/<requestId>]   #benefits/payments
 */
import { useState } from 'react';
import type { CompanySetup, GrantAppeal, MyGrant, ProofInput } from '@pareto/parking/contract';
import type { Grant, Lang, Offer } from '@pareto/parking';
import type { Vehicle } from '@pareto/parking/types';
import { extensionStart, isTemporaryOffer, latestUntil } from '@pareto/parking';
import { DateField, formatChf, Show, spaceLabel, Tabs, useI18n, useRoute } from '@pareto/parking-ui';
import { ProofField } from '../lib/upload.js';
import { sayDay, useAct } from '../lib/ui.js';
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
            // B8 (Y9): on a computer the page is already called My grants: the tab says Current.
            { id: 'mine', label: wide ? t('m.b8.current') : t('m.ben.mine'), href: to.mine() },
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
  const vehicles = useRoute('GET /api/me/vehicles', {});
  // 11 Dec: a permit the desk ended or moved can be appealed from its card, where the change shows.
  const requests = useRoute('GET /api/me/requests', {});
  const appealOf = (requestId: string) => (requests.state === 'ok' ? requests.data.find((x) => x.request.id === requestId)?.grantAppeal : undefined);
  // R4 (T-03): a car for some days shows on the permit for those days.
  const tempCars = vehicles.state === 'ok' ? vehicles.data.filter((v) => v.from && v.until && v.until >= today) : [];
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
              <MineCard key={r.grant.id} r={r} appeal={appealOf(r.grant.requestId)} offer={offer(r.grant.offerId)} co={company.state === 'ok' ? company.data : null} today={today} tempCars={tempCars} />
            ))}
          </div>
        );
      }}
    </Show>
  );
}

const PERMITS: Grant['kind'][] = ['permit', 'carpoolPermit'];

function MineCard({ r, offer, co, today, tempCars = [], appeal }: { r: MineRow; offer?: Offer; co: CompanySetup | null; today: string; tempCars?: Vehicle[]; appeal?: GrantAppeal | undefined }) {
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
          // B8 (B6 review): temporary medical parking says its dates, From and Until.
          // M2: a carpool permit runs until the crew stops, renewed each year (no fixed end while it rides).
          g.kind === 'carpoolPermit' && !g.endedOn && r.when === 'now' ? t('m.ben.crewUntil') : r.when === 'coming' || (offer && isTemporaryOffer(offer)) ? t('m.ben.period', { from: fmtDay(g.from, lang, long), to: fmtDay(r.lastDay, lang, long) }) : t('m.ben.until', { date: fmtDay(r.lastDay, lang, long) }),
          p.chf !== undefined && p.chf > 0 ? price(p.chf) : null,
          g.subsidyChf && !(g as MyGrant).pay ? t('m.ben.subsidy', { chf: formatChf(g.subsidyChf, lang) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {PERMITS.includes(g.kind) && g.crewRole !== 'passenger'
        ? tempCars.filter((v) => v.from! <= r.lastDay && v.until! >= g.from).map((v) => (
            <span key={v.plate} className="pd-k" data-testid="mine-temp-car">
              {t('m.r4.ben.tempCar', { plate: v.plate, d0: sayDay(v.from!, lang), d1: sayDay(v.until!, lang) })}
            </span>
          ))
        : null}
      <SubsidyLines g={g as MyGrant} today={today} />
      {offer && isTemporaryOffer(offer) && !g.endedOn && (g.to >= today) ? <ExtendStay g={g} offer={offer} /> : null}
      {p.next ? <span className="me-req-reason">{t('m.ben.priceFrom', { date: fmtDay(p.next.from, lang, long), price: price(p.next.chf) })}</span> : null}
      <GrantTerms g={g} today={today} />
      {appeal ? <span className="pd-k">{t(appeal.action === 'end' ? 'm.pf.appealEnd' : 'm.pf.appealMove', { date: fmtDay(appeal.until, lang) })}</span> : null}
      <div className="me-row">
        {appeal ? (
          <a className="pd-btn" href={to.appeal(g.requestId)} data-testid="mine-appeal">
            {t('m.req.appeal')}
          </a>
        ) : null}
        {PERMITS.includes(g.kind) && g.crewRole !== 'passenger' && r.when === 'now' && !(offer && isTemporaryOffer(offer)) ? (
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

/** B6: a day in words with its year ("Mon 25 Jan 2027"). */
const dayY = (d: string, lang: Lang) => fmtDay(d, lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(/,/g, '');

/**
 * B6 (Y8, QW5): a yearly or monthly subsidy: the rate and the month's amount, what the days held
 * pay when they are not a whole year (prorated by day), the first payslip, and days with nothing before it.
 */
function SubsidyLines({ g, today }: { g: MyGrant; today: string }) {
  const { t, lang } = useI18n();
  const p = g.pay;
  if (!p && !g.gapBefore) return null;
  const firstShown = p?.firstPay && g.from >= `${today.slice(0, 7)}-01`;
  return (
    <>
      {p ? (
        <span data-testid="subsidy-pay">
          {p.per === 'year' ? t('m.b6.rateYear', { rate: chf2(p.rateChf, lang), chf: chf2(p.monthlyChf, lang) }) : t('m.b6.rateMonth', { chf: chf2(p.rateChf, lang) })}
          {p.prorated ? ` · ${t('m.b6.held', { chf: chf2(p.heldChf, lang), from: dayY(p.from, lang), to: dayY(p.lastDay, lang) })}` : ''}
        </span>
      ) : null}
      {firstShown ? <span className="pd-k">{t('m.b6.firstPay', { day: dayY(p!.firstPay!.payOn, lang) })}</span> : null}
      {g.gapBefore ? <span className="pd-error">{t('m.b6.gap', { from: dayY(g.gapBefore.from, lang), to: dayY(g.gapBefore.to, lang) })}</span> : null}
    </>
  );
}

/** B6 (Y3): a temporary stay asks to be extended: a new Until (up to the longest stay) and a certificate covering it. */
function ExtendStay({ g, offer }: { g: Grant; offer: Offer }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [until, setUntil] = useState('');
  const [proof, setProof] = useState<ProofInput | undefined>();
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAct();
  const from = extensionStart(g);
  const max = latestUntil(offer, from);
  const doc = offer.documents.includes('medicalCertificate') ? 'medicalCertificate' : (offer.documents[0] ?? 'other');
  if (sent) return <p className="me-req-reason" role="status">{t('m.b6.extendSent', { day: dayY(until, lang) })}</p>;
  if (!open)
    return (
      <div className="me-row">
        <button type="button" className="pd-btn" onClick={() => setOpen(true)}>
          {t('m.b6.extend')}
        </button>
      </div>
    );
  const ok = !!until && until >= from && until <= max && !!proof;
  return (
    <form
      className="me-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        void run((c) => c.call('POST /api/me/requests', { body: { offerId: offer.id, extendsGrantId: g.id, period: { from, to: until }, declared: {}, proofs: [proof!], ...(g.carParkId ? { carParkId: g.carParkId } : {}) } }), () => setSent(true));
      }}
    >
      <label>
        <span>{t('m.b6.until')}</span>
        <DateField required value={until} min={from} max={max} onChange={(e) => setUntil(e.target.value)} />
        <small className="pd-k">{t('m.b6.extendHelp', { from: dayY(from, lang), n: offer.maxStayDays ?? 0, day: dayY(max, lang) })}</small>
      </label>
      <ProofField kind={doc} label={t(`m.doc.${doc}`)} value={proof} onChange={setProof} />
      {error ? <p className="pd-error">{error}</p> : null}
      <div className="me-row">
        <button type="submit" className="pd-btn pri" disabled={busy || !ok}>
          {t('m.b6.extendSend')}
        </button>
        <button type="button" className="pd-btn" onClick={() => setOpen(false)}>
          {t('m.b5.cancel')}
        </button>
      </div>
    </form>
  );
}

/** B6: an amount with its cents when it has some ("CHF 30.40"). */
function chf2(x: number, lang: Parameters<typeof formatChf>[1]): string {
  return formatChf(x, lang, Number.isInteger(x) ? {} : { decimals: 2 });
}
