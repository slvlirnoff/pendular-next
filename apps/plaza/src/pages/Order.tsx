import { Fragment, useEffect, useRef, useState } from 'react';
import { api, type BasketView } from '../api';
import { Link, PATHS_URL, POCKET_URL, useApp } from '../App';
import { pathsTripHref } from '../pathsLink';
import { withLang } from '../langLinks';
import { Qr } from '../components/Qr';
import { statusLine } from './Ticket';
import { passValidity } from '../components/SegmentRow';
import { productTitle, segmentValidity } from '../components/SbbProducts';
import { chf, day, hm, isoDate, minutesBetween } from '../format';
import type { Key } from '../i18n';
import { Steps, useBasket } from './Basket';
import { keepPassForRide, PASS_KIND } from '../passCarry';

type Segment = BasketView['segments'][number];

type Ticket = NonNullable<Segment['tickets']>[number];
const isPdf = (f: string) => /^(pdf|application\/pdf)$/i.test(f);
/** The QR content: the fulfillment's security feature, else an inline barcode document, else the control number. */
const barcode = (k: Ticket) => k.barcode ?? k.documents.find((d) => !isPdf(d.format) && !/^image\//.test(d.format) && d.content)?.content ?? k.controlNumber ?? k.fulfillmentId;
const hasPdf = (k: Ticket) => k.documents.some((d) => isPdf(d.format) && (d.content || d.downloadLink));

/** Confirmation and tickets: one booking, a separate QR per operator, the ride's live status, refunds. */
export function OrderPage({ id, sessionId, token }: { id: string; sessionId: string | null; token: string | null }) {
  const { t, lang, setPanelBasket } = useApp();
  const { b, setB, err } = useBasket(id, token);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // Where the last error shows: at the top, or next to the "not travelling" buttons that caused it.
  const [msgAt, setMsgAt] = useState<'top' | 'lines' | 'travellers'>('top');
  // The ticket shown full screen: a line and the n-th of its valid codes.
  const [view, setView] = useState<{ seg: string; n: number } | null>(null);
  const asked = useRef(false);
  // The summary column stays in view while the tickets scroll, but only when all of it fits on the screen.
  const side = useRef<HTMLElement>(null);
  const [stick, setStick] = useState(false);
  useEffect(() => {
    const el = side.current;
    if (!el) return;
    const fit = () => setStick(el.offsetHeight + 32 <= window.innerHeight);
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener('resize', fit);
    fit();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [b?.status]);

  // The demo dashboard follows only a basket this browser can open (not one a Reset forgot).
  useEffect(() => setPanelBasket(b ? id : null), [b ? id : null, setPanelBasket]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back from Stripe: read the payment (the webhook may come later), then poll until confirmed.
  useEffect(() => {
    if (!b || b.status !== 'paying') return;
    if (sessionId && !asked.current) {
      asked.current = true;
      void api.returned(id, sessionId).then(setB).catch(() => undefined);
    }
    const i = setInterval(() => void api.basket(id).then(setB).catch(() => undefined), 1500);
    return () => clearInterval(i);
  }, [b, id, sessionId, setB]);
  // The ride's status, every 20 s while the ticket is open.
  useEffect(() => {
    if (!b || b.status !== 'confirmed' || !b.segments.some((s) => s.kind === 'ondemand')) return;
    const tick = () => void api.rideStatus(id).then(setB).catch(() => undefined);
    tick();
    const i = setInterval(tick, 20_000);
    return () => clearInterval(i);
  }, [b?.status, id, setB]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="notice warn">{err === 'notFound' ? t('notFound') : t('error', { msg: err })}</div>;
  if (!b) return <p className="muted loading">{t('loading')}</p>;

  const run = async (fn: () => Promise<BasketView>, at: 'top' | 'lines' | 'travellers' = 'top') => {
    setBusy(true);
    setMsg('');
    setMsgAt(at);
    try {
      setB(await fn());
    } catch (e) {
      setMsg((e as Error).message);
      // A refund may have gone half way (tickets cancelled, card refund pending): show what the server kept.
      await api.basket(id).then(setB).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  if (b.status === 'paying' || b.status === 'held' || b.status === 'open') {
    return (
      <>
        <Steps at={3} />
        <div className="card card-pad"><p style={{ margin: 0 }}>{b.status === 'paying' && sessionId ? t('confirming') : t('waitingPayment')}</p><Link to={`/basket/${id}?step=pay`} className="small">{t('editBasket')}</Link></div>
      </>
    );
  }
  if (b.status === 'failed') {
    return (
      <div className="card card-pad">
        <h1>{t('failedTitle')}</h1>
        <p style={{ margin: 0 }}>{t('failedText', { amount: chf(b.payment?.refunded ?? b.total) })}</p>
        <div><Link to="/" className="cta">{t('navCatalogue')}</Link></div>
      </div>
    );
  }
  if (b.status === 'expired' || b.status === 'cancelled') {
    return (
      <div className="card card-pad">
        <h1>{t(b.status === 'expired' ? 'expiredTitle' : 'cancelledTitle')}</h1>
        <div><Link to="/" className="cta">{t('navCatalogue')}</Link></div>
      </div>
    );
  }

  const last = b.segments[b.segments.length - 1]!;
  const paidAmount = b.payment?.amount.amount ?? b.total;
  const back = refundedTotal(b);
  // Nothing left of the order: every line refunded, or its tickets cancelled by the operator or given back.
  const ended = b.segments.length > 0 && b.segments.every((s) => s.booking?.status === 'refunded' || (!!s.tickets?.length && s.tickets.every((k) => !!k.refunded || k.status === 'cancelled')));
  const pendingBack = b.segments.some((s) => s.tickets?.some((k) => k.refundPending));
  // The codes the full-screen viewer steps through: the valid tickets of one line.
  const codes = (segId: string) => (b.segments.find((s) => s.id === segId)?.tickets ?? []).filter((k) => showsCode(b.segments.find((s) => s.id === segId)!, k));
  const viewSeg = view ? b.segments.find((s) => s.id === view.seg) : undefined;
  return (
    <>
      <Steps at={3} />
      <div className="stack">
        <section className="stack">
          <div className="stack-8">
            {ended ? (
              <span className={`chip${pendingBack ? ' warn' : ''}`} style={{ alignSelf: 'flex-start' }}>{t(pendingBack ? 'order_refund_pending' : 'order_refunded')}</span>
            ) : (
              <span className="chip ok" style={{ alignSelf: 'flex-start' }}>{paidAmount === 0 ? t('bookedFree') : t('paidBooked')}</span>
            )}
            <h1>{b.segments.some((s) => s.product) ? t('productReady') : b.segments.every((s) => s.kind === 'pass') ? (ended ? t(b.segments.every((s) => s.tickets?.[0]?.cancelledBy === 'operator') ? 'passWithdrawn' : 'passRefundedTitle') : t('passReady')) : t('bookedTo', { to: last.to.name })}</h1>
            {b.customer?.email && <p className="muted" style={{ margin: 0 }}>{t('sentTo', { email: b.customer.email })}</p>}
          </div>
        </section>
        <div className="conf">
          <aside className={`conf-side${stick ? ' stick' : ''}`} ref={side}>
            <TripSummary b={b} paid={paidAmount} back={back} />
            <div className="card card-pad conf-plans">
              <h2>{t('changePlans')}</h2>
              {b.status === 'confirmed' && <LineRefunds b={b} busy={busy} run={(fn) => run(fn, 'lines')} msg={msgAt === 'lines' ? msg : ''} />}
              {b.status === 'confirmed' && b.travellers.length > 1 && <TravellerRefunds b={b} busy={busy} run={(fn) => run(fn, 'travellers')} msg={msgAt === 'travellers' ? msg : ''} />}
              <p className="xs subtle" style={{ margin: 0 }}><WithNumber text={t('orderHelp', { no: '\u0000' })} no={b.orderNo ?? b.id} /></p>
            </div>
          </aside>
          <div className="conf-main">
            {msg && msgAt === 'top' && <div className="notice warn">{msg}</div>}
            <article className={`ticket${b.travellers.length <= 2 ? ' few' : ''}`}>
              <div className="ticket-head">
                <span className="word"><b>P</b>laza</span>
                <span className="xs">{t('notValid')}</span>
              </div>
              {b.segments.some((s) => (s.tickets ?? []).some((k) => showsCode(s, k))) && <div className="ticket-hint xs subtle">{t('qrHint')}</div>}
              <div className="ticket-body">
                {b.segments.map((s, i) => (
                  <Fragment key={s.id}>
                    {i > 0 && <ChangeBetween a={b.segments[i - 1]!} b={s} />}
                    <TicketPart s={s} b={b} busy={busy} run={run} open={(n) => setView({ seg: s.id, n })} />
                  </Fragment>
                ))}
              </div>
            </article>
          </div>
        </div>
      </div>
      {view && viewSeg && codes(view.seg).length > 0 && (
        <QrViewer s={viewSeg} b={b} tickets={codes(view.seg)} n={Math.min(view.n, codes(view.seg).length - 1)} go={(n) => setView({ seg: view.seg, n })} close={() => setView(null)} />
      )}
    </>
  );
}

/** Where the trip starts, as the ticket shows it: a shuttle at the start of its pick-up window. */
const startOf = (s: Segment) => (s.kind === 'ondemand' ? s.window?.start ?? s.departure : s.departure);
/** Where it ends, as the ticket shows it: a shuttle not bound for a train arrives a ride's length after its window opens. */
const endOf = (s: Segment) => (s.kind === 'ondemand' && s.window && !s.toTransit ? arrivalAt(s, s.window.start) : s.arrival);

/** A text with the order number in it, the number kept on one line (and copied with its real hyphens). */
function WithNumber({ text, no }: { text: string; no: string }) {
  const [a, z] = text.split('\u0000');
  return <>{a}<span className="nowrap">{no}</span>{z ?? ''}</>;
}

/** A traveller's travel card, printed only where it changes a price (SBB lines); mybuxi does not take Half Fare or GA. */
const cardOf = (x: BasketView['travellers'][number], t: ReturnType<typeof useApp>['t']) =>
  x.card === 'half-fare' ? t('cardHalf') : x.card === 'ga' ? t('cardGa') : x.card === 'junior' ? t('cardJunior') : '';

/**
 * The order at a glance, beside the tickets on a wide screen: day and order number, from → to with times and the
 * lines between (validity for passes), the travellers with birth date and card, what each line cost and the amount
 * paid (refunds under it); then the next steps.
 */
function TripSummary({ b, paid, back }: { b: BasketView; paid: number; back: number }) {
  const { t, lang, customer } = useApp();
  const trip = liveTrip(b);
  const first = trip[0];
  const last = trip[trip.length - 1];
  const sbbOrder = b.segments.some((s) => s.gateway === 'smapi');
  const passOnly = b.segments.every((s) => s.kind === 'pass');
  // The lines between the two ends, as the operators name them: "IR 26 · R · mybuxi".
  const via = [...new Set(trip.flatMap((s) => (s.kind === 'train' ? s.rides.map((r) => r.line) : ['mybuxi'])))].join(' · ');
  return (
    <div className="card card-pad summary">
      <div className="spread">
        <span className="lbl">{first ? `${day(startOf(first), lang)} ${startOf(first).slice(0, 4)}` : t('yourOrder')}</span>
        <span className="xs subtle tab nowrap">{t('orderNo', { no: b.orderNo ?? b.id })}</span>
      </div>
      {first && last ? (
        <div className="route">
          <span className="dot" aria-hidden="true" />
          <span className="stop"><b className="tab">{hm(startOf(first))}</b> {first.from.name}</span>
          <span className="bar" aria-hidden="true" />
          <span className="via">{via}</span>
          <span className="dot end" aria-hidden="true" />
          <span className="stop"><b className="tab">{hm(endOf(last))}</b> {last.to.name}</span>
        </div>
      ) : null}
      {b.segments.filter((s) => s.kind === 'pass').map((s) => (
        <div key={s.id} className="stack-4">
          <b>{s.product ? productTitle(s, t) : s.pass ? `${t(`pass_${s.pass.product}` as Key)} · mybuxi Gotthard` : s.from.name}</b>
          <span className="small muted">{s.product ? segmentValidity(s, t) : passValidity(s, t)}</span>
        </div>
      ))}
      <hr />
      <div className="stack-8">
        <span className="lbl">{t('travellers')} · {b.travellers.length}</span>
        <ul className="people">
          {b.travellers.map((x) => (
            <li key={x.id}>
              <span className="who">{x.firstName} {x.lastName}</span>
              <span className="xs muted">{sbbOrder ? cardOf(x, t) : ''}</span>
              <span className="xs subtle meta"><span className="tab">{isoDate(x.birthDate)}</span>{travelling(b, x.id) || passOnly ? '' : <span className="nowrap"> · {t('notTravelling')}</span>}</span>
            </li>
          ))}
        </ul>
      </div>
      <hr />
      <div className="stack-4">
        {b.segments.length > 1 && b.segments.map((s) => (
          <div key={s.id} className="sumline small"><span className="muted">{priceLabel(s, b, t)}</span><span className="tab">{s.offer ? chf(keptOf(s)) : ''}</span></div>
        ))}
        <div className="sumtotal"><span>{paid === 0 ? t('freeTitle') : t('paid')}</span><span className="tab">{chf(paid)}</span></div>
        {back > 0 && (
          <>
            <div className="sumline small"><span>{t('refundedLine')}</span><span className="tab">−{chf(back).replace('CHF ', '')}</span></div>
            <div className="sumline small"><b>{t('keptLine')}</b><b className="tab">{chf(Math.max(0, paid - back))}</b></div>
          </>
        )}
      </div>
      <div className="row next-steps">
        {first && last && (
          <button type="button" className="cta2 cta-s" onClick={() => downloadIcs(b, first, last, t)}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
            {t('addCalendar')}
          </button>
        )}
        {customer && <a className="cta2 cta-s" href={withLang(POCKET_URL, lang)} target="_blank" rel="noopener">{t('openInPocket')}</a>}
        {b.pathsPayload && <a className="cta2 cta-s" href={pathsTripHref(PATHS_URL, lang, b.pathsPayload)} target="_blank" rel="noopener">{t('openPaths')}</a>}
      </div>
    </div>
  );
}

/** A line's name in the summary's price list: "Train · SBB", "mybuxi"; with its stops when the order has two of the same. */
function priceLabel(s: Segment, b: BasketView, t: ReturnType<typeof useApp>['t']): string {
  const short = (x: Segment) => (x.kind === 'pass' || x.product ? lineName(x, t) : x.kind === 'train' ? `${t('trainWord')} · SBB` : 'mybuxi');
  const name = short(s);
  return b.segments.filter((x) => short(x) === name).length > 1 && s.kind !== 'pass' && !s.product ? `${name} · ${s.from.name} → ${s.to.name}` : name;
}

/** A line with a code still valid on it (not refunded or cancelled for everyone). */
const live = (s: Segment) => (s.tickets ?? []).some((k) => showsCode(s, k));
/** The journey's lines that still count: those with a valid code, else (all given back) every line. */
function liveTrip(b: BasketView): Segment[] {
  const trip = b.segments.filter((s) => s.kind !== 'pass');
  const kept = trip.filter(live);
  return kept.length ? kept : trip;
}

/** The journey as a calendar event (.ics), made in the browser: the order's first departure to its last arrival. */
function downloadIcs(b: BasketView, first: Segment, last: Segment, t: ReturnType<typeof useApp>['t']) {
  const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (x: string) => x.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  // The page's own address, with its guest token when it has one (not the Stripe return's session id).
  const here = new URL(location.href);
  here.searchParams.delete('paid');
  const url = here.toString();
  const lines = liveTrip(b)
    .map((s) => `${hm(startOf(s))} ${s.from.name} → ${hm(endOf(s))} ${s.to.name} (${s.kind === 'train' ? s.rides.map((r) => r.line).join(', ') : `mybuxi, ${t('pickupUntil', { time: hm(s.window?.end ?? s.departure) })}`})`);
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Plaza demo//EN',
    'BEGIN:VEVENT',
    `UID:${b.id}@plaza`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(startOf(first))}`,
    `DTEND:${stamp(endOf(last))}`,
    `SUMMARY:${esc(`${first.from.name} → ${last.to.name}`)}`,
    `LOCATION:${esc(first.from.name)}`,
    `DESCRIPTION:${esc([t('orderNo', { no: b.orderNo ?? b.id }), ...lines, url].join('\n'))}`,
    `URL:${url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .map(fold)
    .join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = `${b.orderNo ?? b.id}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** RFC 5545: lines longer than 75 octets go on, after a CRLF, on lines that start with a space. */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** The change from one line to the next: where, and how many minutes to the next departure or pick-up. */
function ChangeBetween({ a, b }: { a: Segment; b: Segment }) {
  const { t } = useApp();
  if (a.kind === 'pass' || b.kind === 'pass' || !live(a) || !live(b)) return null;
  const min = minutesBetween(endOf(a), startOf(b));
  if (min < 0 || min > 180) return null;
  return (
    <div className="ticket-change xs">
      <span aria-hidden="true">↓</span> {t(b.kind === 'ondemand' ? 'changeToPickup' : 'changeAt', { place: a.to.name, min })}
    </div>
  );
}

/** "Refund CHF 8.00 (fee CHF 2.00)", or without the fee when there is none. */
const offerText = (r: { amount: { amount: number }; fee?: { amount: number } }, t: ReturnType<typeof useApp>['t']) =>
  (r.fee?.amount ?? 0) > 0 ? t('refundOffer', { amount: chf(r.amount.amount), fee: chf(r.fee!.amount) }) : t('refundOfferFree', { amount: chf(r.amount.amount) });

/** Money given back so far: the order's ledger (shop and admin) when the API sends it, else the shop's segment and ticket refunds. */
export const refundedTotal = (b: BasketView) =>
  b.refundedTotal ??
  b.segments.reduce(
    (n, s) => n + (s.refund?.status === 'confirmed' ? s.refund.amount.amount : 0) + (s.tickets ?? []).reduce((m, k) => m + (k.refunded?.amount.amount ?? 0), 0),
    0,
  );

/** A confirmed refund whose money has not reached the card yet (Stripe failed). */
const owes = (r: { status: string; amount: { amount: number }; stripeRefundId?: string }) => r.status === 'confirmed' && r.amount.amount > 0 && !r.stripeRefundId;

/** A traveller still holds a valid ticket of a booking that is not refunded. */
const travelling = (b: BasketView, id: string) =>
  b.segments.some((s) => s.booking?.status === 'confirmed' && s.tickets?.some((k) => k.passengerRef === id && !k.refunded && k.status !== 'cancelled')) ||
  !b.segments.some((s) => s.tickets?.some((k) => k.passengerRef === id));

/** "My son can't come": refund one traveller's tickets at every operator; the others keep theirs. */
function TravellerRefunds({ b, busy, run, msg }: { b: BasketView; busy: boolean; run: (fn: () => Promise<BasketView>) => Promise<void>; msg: string }) {
  const { t } = useApp();
  const offered = b.travellerRefunds?.find((r) => r.status === 'offered');
  const done = (b.travellerRefunds ?? []).filter((r) => r.status === 'confirmed');
  const name = (id: string) => b.travellers.find((x) => x.id === id)?.firstName ?? id;
  const open = b.travellers.filter((x) => travelling(b, x.id) && b.segments.some((s) => s.tickets?.some((k) => k.passengerRef === x.id)));
  return (
    <div className="stack-8">
      <p className="small" style={{ margin: 0 }}>{t('travellerIntro')}</p>
      {msg && <div className="notice warn">{msg}</div>}
      {done.map((r) =>
        owes(r) ? (
          <div key={r.parts[0]?.offerId ?? r.travellerId} className="notice warn stack-8">
            <span className="small">{name(r.travellerId)}: {t('refundPending', { amount: chf(r.amount.amount) })}</span>
            <button type="button" className="cta2 cta-s" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.travellerRefund(b.id, r.travellerId))}>{t('tryAgain')}</button>
          </div>
        ) : (
          <span key={r.parts[0]?.offerId ?? r.travellerId} className="chip" style={{ alignSelf: 'flex-start' }}>{t('travellerRefunded', { name: name(r.travellerId), amount: chf(r.amount.amount) })}</span>
        ),
      )}
      {offered ? (
        <div className="notice stack-8">
          <span className="small">{offered.fee.amount > 0 ? t('travellerOffer', { name: name(offered.travellerId), amount: chf(offered.amount.amount), fee: chf(offered.fee.amount) }) : t('travellerOfferFree', { name: name(offered.travellerId), amount: chf(offered.amount.amount) })}</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {offered.parts.map((p) => {
              const s = b.segments.find((x) => x.id === p.segId);
              return <li key={p.offerId}>{s?.gateway === 'smapi' ? 'SBB' : 'mybuxi'} · {s?.product ? productTitle(s, t) : `${s?.from.name} → ${s?.to.name}`}: {chf(p.amount.amount)}</li>;
            })}
          </ul>
          <div className="row">
            <button type="button" className="cta2 cta-s" disabled={busy} onClick={() => void run(() => api.travellerRefund(b.id, offered.travellerId))}>{t('refundConfirm')}</button>
            <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(() => api.dropRefundOffer(b.id))}>{t('keepTickets')}</button>
          </div>
        </div>
      ) : (
        <div className="row">
          {open.map((x) => (
            <button key={x.id} type="button" className="linkbtn" disabled={busy} onClick={() => void run(() => api.travellerRefundOffer(b.id, x.id))}>{t('travellerOut', { name: x.firstName })}</button>
          ))}
        </div>
      )}
    </div>
  );
}

const providerOf = (s: Segment) => (s.kind === 'ondemand' || (s.kind === 'pass' && !s.product) ? 'mybuxi' : 'SBB');

/** The traveller's own link to their ticket: the purchaser copies it and sends it on. */
function ShareLink({ link, name }: { link: string; name?: string }) {
  const { t } = useApp();
  const [done, setDone] = useState(false);
  const url = `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/ticket/${link}`;
  return (
    <button
      type="button"
      className="linkbtn"
      aria-label={name ? t('ticketLinkFor', { name: name.split(' ')[0]! }) : t('ticketCopy')}
      onClick={() => {
        // A phone opens its share sheet (to send the link by message); elsewhere the link is copied.
        if (navigator.share) return void navigator.share({ title: name ?? 'Plaza', url }).catch(() => undefined);
        if (!navigator.clipboard) return void window.prompt(t('ticketCopy'), url);
        void navigator.clipboard.writeText(url).then(() => setDone(true)).catch(() => window.prompt(t('ticketCopy'), url));
      }}
    >
      {done ? t('ticketCopied') : t('ticketShare')}
    </button>
  );
}

/** A traveller's name under a code: the last name is left out on a phone's grid of codes. */
function Who({ b, k }: { b: BasketView; k: Ticket }) {
  const x = k.passengerRef ? b.travellers.find((y) => y.id === k.passengerRef) : undefined;
  if (!x) return <span>{b.travellers.map((y) => y.firstName).join(', ')}</span>;
  return <span title={`${x.firstName} ${x.lastName}`}>{x.firstName}<span className="last"> {x.lastName}</span></span>;
}

const nameOf = (b: BasketView, k: Ticket) => {
  const x = k.passengerRef ? b.travellers.find((y) => y.id === k.passengerRef) : undefined;
  return x ? `${x.firstName} ${x.lastName}` : undefined;
};

/** The arrival of a ride picked up at `pickup`: the ride takes as long as planned. */
const arrivalAt = (s: Segment, pickup: string) => new Date(Date.parse(pickup) + Date.parse(s.arrival) - Date.parse(s.departure)).toISOString();

/**
 * What stays on a line once tickets on it were cancelled or given back: the price less what was paid back on the
 * segment (shop and Plaza Admin, a whole booking included) and what is still owed after an operator cancel.
 */
function keptOf(s: Segment): number {
  const pending = (s.tickets ?? []).reduce((n, k) => n + (k.refundPending?.amount ?? 0), 0);
  const back = s.refundedAmount ?? (s.tickets ?? []).reduce((n, k) => n + (k.refunded?.amount.amount ?? 0), 0);
  return Math.max(0, (s.offer?.price.amount ?? 0) - back - pending);
}
/** Seats still taken on a ride: its tickets not cancelled or given back (none left on a refunded booking). */
function seatsLeft(s: Segment): number {
  if (s.booking?.status === 'refunded') return 0;
  if (!s.tickets?.length) return s.seats ?? 1;
  return s.tickets.filter((k) => !k.refunded && !k.refundPending && k.status !== 'cancelled').length;
}

/** A ticket whose code can be shown: not cancelled, not given back, on a line that is not refunded. */
const showsCode = (s: Segment, k: Ticket) => s.booking?.status !== 'refunded' && !k.refunded && !(k.cancelledBy === 'operator' && k.status === 'cancelled') && k.status !== 'cancelled';
/** Who shows a line's tickets to whom. */
const showTo = (s: Segment, t: ReturnType<typeof useApp>['t']) => (s.product ? t('showId') : s.kind === 'train' ? t('showConductor') : s.kind === 'pass' ? t('passNo') : t('showDriver'));
/** A line's short name: "Train · SBB", "mybuxi", a pass or a product. */
const lineName = (s: Segment, t: ReturnType<typeof useApp>['t']) =>
  s.product ? `${productTitle(s, t)} · SBB` : s.kind === 'train' ? `${t('trainWord')} · SBB` : s.kind === 'pass' ? `${s.pass ? t(`pass_${s.pass.product}` as Key) : s.from.name} · mybuxi` : `mybuxi · ${s.from.name} → ${s.to.name}`;

/** One operator's part: the itinerary, then a QR per traveller (the gateways issue one ticket each); a tap shows it full screen. */
function TicketPart({ s, b, busy, run, open }: { s: Segment; b: BasketView; busy: boolean; run: (fn: () => Promise<BasketView>) => Promise<void>; open: (n: number) => void }) {
  const { t } = useApp();
  const basketId = b.id;
  const train = s.kind === 'train';
  const refunded = s.booking?.status === 'refunded';
  if (s.kind === 'pass' && !s.product) return <PassPart s={s} b={b} open={open} />;
  const product = !!s.product;
  const valid = (s.tickets ?? []).filter((k) => showsCode(s, k));
  return (
    <div className="ticket-part line">
      <div className="info stack-8">
        <span className="lbl">{showTo(s, t)}</span>
        <b>{product ? `${productTitle(s, t)} · SBB` : train ? `${t('trainWord')} · SBB · ${t('class2')}` : `mybuxi · ${seatsLeft(s) ? t('seatsN', { n: seatsLeft(s) }) : t('ticketCancelled')}`}</b>
        {product && <span className="small">{segmentValidity(s, t)}</span>}
        {train && !product && s.offer?.trainBound && <span className="small">{t('saverTicket')}</span>}
        {!product && <ul className="timeline">
          {train
            ? s.rides.flatMap((r, i) => [
                <li key={`${i}d`}><span className="t">{hm(r.departure)}</span>{r.from} · {r.line}</li>,
                <li key={`${i}a`}><span className="t">{hm(r.arrival)}</span>{r.to}{i < s.rides.length - 1 ? ` · ${t('change')}` : ''}</li>,
              ])
            : [
                <li key="p"><span className="t">{hm(s.window?.start ?? s.departure)}</span>{s.from.name}<span className="sub">{t('pickupUntil', { time: hm(s.window?.end ?? s.departure) })}</span></li>,
                <li key="d"><span className="t">{hm(s.window && !s.toTransit ? arrivalAt(s, s.window.start) : s.arrival)}</span>{s.to.name}{s.window && !s.toTransit ? <span className="sub">{t('arrivalUntil', { time: hm(arrivalAt(s, s.window.end)) })}</span> : null}</li>,
              ]}
        </ul>}
        {!train && s.rideStatus && s.booking?.status !== 'refunded' && (
          <span className="chip od" style={{ alignSelf: 'flex-start' }}>{t(`status_${s.rideStatus.status}` as Key)}{s.rideStatus.vehicle ? ` · ${s.rideStatus.vehicle}` : ''}</span>
        )}
        {refunded && s.refund && !owes(s.refund) && <span className="chip" style={{ alignSelf: 'flex-start' }}>{t('refunded', { amount: chf(s.refund.amount.amount) })}</span>}
        {refunded && s.refund && owes(s.refund) && (
          <div className="notice warn stack-8">
            <span className="small">{t('refundPending', { amount: chf(s.refund.amount.amount) })}</span>
            <button type="button" className="cta2 cta-s" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.refund(basketId, s.id))}>{t('tryAgain')}</button>
          </div>
        )}
      </div>
        {!(refunded && s.refund) && (
          <div className="qrs">
            {(s.tickets ?? []).map((k, i) =>
              k.cancelledBy === 'operator' && k.status === 'cancelled' ? (
                <figure key={k.fulfillmentId}>
                  <div className="qr-void"><span className="chip">{t('ticketCancelled')}</span></div>
                  <figcaption className="xs stack-4">
                    <Who b={b} k={k} />
                    <span className="subtle">{statusLine(k, t, providerOf(s))}</span>
                    {k.refundPending && <span className="subtle">{t('operatorRefundPending', { amount: chf(k.refundPending.amount) })}</span>}
                    {!k.refundPending && k.refunded && <span className="subtle">{t('operatorRefundDone', { amount: chf(k.refunded.amount.amount) })}</span>}
                  </figcaption>
                </figure>
              ) : k.refunded || refunded ? (
                <figure key={k.fulfillmentId}>
                  <div className="qr-void"><span className="chip">{t('ticketRefunded')}</span></div>
                  <figcaption className="xs stack-4"><Who b={b} k={k} />{k.refunded ? <span className="subtle">{k.refunded.by === 'support' ? t('bySupport') : chf(k.refunded.amount.amount)}</span> : null}</figcaption>
                </figure>
              ) : (
                <figure key={k.fulfillmentId}>
                  <button type="button" className="qr-btn" onClick={() => open(valid.indexOf(k))} aria-label={t('qrOpen', { name: nameOf(b, k) ?? t('travellers') })}>
                    <Qr value={barcode(k)} label="" />
                  </button>
                  <figcaption className="xs stack-4">
                    <Who b={b} k={k} />
                    {k.controlNumber ? <span className="subtle code">{k.controlNumber}</span> : null}
                    {k.status && k.status !== 'active' && <span className="subtle">{statusLine(k, t, providerOf(s))}</span>}
                    <TicketActions b={b} s={s} k={k} n={i} />
                  </figcaption>
                </figure>
              ),
            )}
          </div>
        )}
    </div>
  );
}

/** Under a code: the traveller's own link to pass on, and the operator's PDF. */
function TicketActions({ b, s, k, n }: { b: BasketView; s: Segment; k: Ticket; n: number }) {
  const { t } = useApp();
  if (!k.link && !hasPdf(k)) return null;
  return (
    <span className="ticket-actions">
      {k.link && <ShareLink link={k.link} name={nameOf(b, k)} />}
      {hasPdf(k) && <a className="linkbtn" href={api.pdfUrl(b.id, s.id, n)} target="_blank" rel="noreferrer" aria-label={`PDF ${nameOf(b, k) ?? ''}`}>{t('pdfShort')}</a>}
    </span>
  );
}

/** A mybuxi pass: its number (what the holder gives when booking a ride), validity, QR. Refunding it is under "Change of plans". */
function PassPart({ s, b, open }: { s: Segment; b: BasketView; open: (n: number) => void }) {
  const { t } = useApp();
  const k = s.tickets?.[0];
  // Cancelled by mybuxi (its portal): no longer valid; Plaza owes the price until support pays it back.
  const withdrawn = k?.cancelledBy === 'operator' && k.status === 'cancelled';
  const refunded = s.booking?.status === 'refunded' || withdrawn;
  const holder = b.travellers[0];
  return (
    <div className="ticket-part">
      <div className="stack-8" style={{ flex: 1, minWidth: 0 }}>
        <span className="lbl">{t('passNo')}</span>
        <div className="spread">
          <b>{s.pass ? t(`pass_${s.pass.product}` as Key) : s.from.name} · mybuxi Gotthard</b>
          {/* The pass's price, also once mybuxi withdrew it: what is owed back is said under it. */}
          <span className="tab">{s.offer ? chf(s.offer.price.amount) : ''}</span>
        </div>
        {s.pass?.number && <span className="passno">{s.pass.number}</span>}
        <span className="small">{passValidity(s, t)}{holder && s.pass?.product !== 'MYBUXI_10' ? ` · ${holder.firstName} ${holder.lastName}` : ''}</span>
        {withdrawn && k && (
          <div className="stack-4">
            <span className="chip warn" style={{ alignSelf: 'flex-start' }}>{statusLine(k, t, providerOf(s))}</span>
            {k.refundPending && <span className="small">{t('operatorRefundPending', { amount: chf(k.refundPending.amount) })}</span>}
            {!k.refundPending && k.refunded && <span className="small">{t('operatorRefundDone', { amount: chf(k.refunded.amount.amount) })}</span>}
          </div>
        )}
        {!refunded && <span className="small muted">{t('passShow')}</span>}
        {!refunded && k && (
          <div className="qrs">
            <figure>
              <button type="button" className="qr-btn" onClick={() => open(0)} aria-label={t('qrOpen', { name: s.pass?.number ?? '' })}>
                <Qr value={barcode(k)} label="" />
              </button>
              <figcaption className="xs stack-4">{!s.pass?.number && k.controlNumber ? <span>{k.controlNumber}</span> : null}<TicketActions b={b} s={s} k={k} n={0} /></figcaption>
            </figure>
          </div>
        )}
        {!refunded && s.pass?.number && holder && (
          <div>
            <Link to="/ride/gotthard" className="cta2 cta-s" onClick={() => keepPassForRide({ firstName: holder.firstName, lastName: holder.lastName, birthDate: holder.birthDate, pass: { kind: PASS_KIND[s.pass!.product], number: s.pass!.number! } })}>{t('passBookRide')}</Link>
          </div>
        )}
        {refunded && s.refund && <span className="chip">{t('refunded', { amount: chf(s.refund.amount.amount) })}</span>}
      </div>
    </div>
  );
}

/** A line can still be refunded as a whole: not refunded, no refund under way; a weekly or monthly pass only before its first day. */
function lineRefundable(s: Segment): boolean {
  if (s.booking?.status === 'refunded' || s.refund?.status === 'confirmed') return false;
  if (s.kind === 'pass' && !s.product) return (s.tickets ?? []).every((k) => showsCode(s, k)) && (s.pass?.product === 'MYBUXI_10' || Date.parse(s.pass?.validFrom ?? s.departure) > Date.now());
  return (s.tickets ?? []).some((k) => showsCode(s, k));
}

/** "Change of plans": refund a whole line (every traveller on it), with the operator's offer to confirm. */
function LineRefunds({ b, busy, run, msg }: { b: BasketView; busy: boolean; run: (fn: () => Promise<BasketView>) => Promise<void>; msg: string }) {
  const { t } = useApp();
  const lines = b.segments.filter(lineRefundable);
  // The pass's refund rule, only while the pass still stands (not withdrawn by mybuxi, not refunded).
  const passRule = b.segments.find((s) => s.kind === 'pass' && !s.product && s.booking?.status !== 'refunded' && s.refund?.status !== 'confirmed' && (s.tickets ?? []).every((k) => showsCode(s, k)));
  if (!lines.length && !passRule) return null;
  return (
    <div className="stack-8">
      {lines.length > 0 && <p className="small" style={{ margin: 0 }}>{t(lines.some((s) => (s.tickets?.length ?? 0) > 1) ? 'linesIntro' : 'linesIntroOne')}</p>}
      {msg && <div className="notice warn">{msg}</div>}
      {lines.map((s) => (
        <div key={s.id} className="refund-line">
          <span className="small">{lineName(s, t)}</span>
          {s.refund?.status === 'offered' ? (
            <button type="button" className="cta2 cta-s" disabled={busy} onClick={() => void run(() => api.refund(b.id, s.id))}>{t('refundConfirm')}: {offerText(s.refund, t)}</button>
          ) : (
            <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(() => api.refundOffer(b.id, s.id))}>{(s.tickets?.length ?? 0) > 1 ? t('refundAskAll') : t('refundAsk')}</button>
          )}
        </div>
      ))}
      {passRule && <span className="xs subtle">{t(passRule.pass?.product === 'MYBUXI_10' ? 'passRefundRule10' : 'passRefundRuleDays')}</span>}
    </div>
  );
}

/** One code full screen, for the conductor's or driver's scanner: large, on white, with the traveller's name; steps through the line's travellers. */
function QrViewer({ s, b, tickets, n, go, close }: { s: Segment; b: BasketView; tickets: Ticket[]; n: number; go: (n: number) => void; close: () => void }) {
  const { t } = useApp();
  const k = tickets[n]!;
  const shut = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Keys read the latest step and handlers; the mount effect below stays put across steps and the 20 s refresh.
  const now = useRef({ n, len: tickets.length, go, close });
  now.current = { n, len: tickets.length, go, close };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    shut.current?.focus();
    const key = (e: KeyboardEvent) => {
      const c = now.current;
      if (e.key === 'Escape') c.close();
      else if (e.key === 'ArrowRight' && c.n < c.len - 1) c.go(c.n + 1);
      else if (e.key === 'ArrowLeft' && c.n > 0) c.go(c.n - 1);
      else if (e.key === 'Tab' && box.current) {
        // Focus stays in the dialog: Tab past the last button comes back to the first.
        const f = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) {
          e.preventDefault();
          f[f.length - 1]!.focus();
        } else if (!e.shiftKey && (i === -1 || i === f.length - 1)) {
          e.preventDefault();
          f[0]!.focus();
        }
      }
    };
    window.addEventListener('keydown', key);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', key);
      document.body.style.overflow = '';
      before?.focus?.();
    };
  }, []);
  // At the first or last traveller the button just used goes away: keep focus in the dialog, on Close.
  useEffect(() => {
    const a = document.activeElement as HTMLButtonElement | null;
    if (!box.current?.contains(a) || a?.disabled) shut.current?.focus();
  }, [n]);
  const who = nameOf(b, k) ?? (s.pass?.number ? s.pass.number : b.travellers.map((x) => x.firstName).join(', '));
  return (
    <div className="qr-view" role="dialog" aria-modal="true" aria-label={`${showTo(s, t)}: ${who}`} onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="qr-view-in" ref={box}>
        <div className="spread">
          <span className="lbl">{showTo(s, t)}</span>
          <button ref={shut} type="button" className="linkbtn" onClick={close}>{t('close')}</button>
        </div>
        <Qr value={barcode(k)} label={`${showTo(s, t)}: ${who}`} />
        <div className="stack-4" style={{ textAlign: 'center' }}>
          <b style={{ fontSize: 20 }}>{who}</b>
          <span className="small muted">{lineName(s, t)}{k.controlNumber ? ` · ${k.controlNumber}` : ''}</span>
          <span className="xs subtle">{t('notValid')}</span>
        </div>
        {tickets.length > 1 && (
          <div className="spread">
            <button type="button" className="cta2 cta-s" style={n === 0 ? { visibility: 'hidden' } : undefined} disabled={n === 0} onClick={() => go(n - 1)} aria-label={t('qrPrev')}>‹ {n > 0 ? nameOf(b, tickets[n - 1]!)?.split(' ')[0] ?? '' : ''}</button>
            <span className="small muted tab">{t('qrOf', { i: n + 1, n: tickets.length })}</span>
            <button type="button" className="cta2 cta-s" style={n === tickets.length - 1 ? { visibility: 'hidden' } : undefined} disabled={n === tickets.length - 1} onClick={() => go(n + 1)} aria-label={t('qrNext')}>{n < tickets.length - 1 ? nameOf(b, tickets[n + 1]!)?.split(' ')[0] ?? '' : ''} ›</button>
          </div>
        )}
      </div>
    </div>
  );
}
