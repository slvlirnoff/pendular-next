import { useEffect, useRef, useState } from 'react';
import { api, type BasketView } from '../api';
import { Link, PATHS_URL, useApp } from '../App';
import { Qr } from '../components/Qr';
import { passValidity } from '../components/SegmentRow';
import { chf, day, ddmmyyyy, hm, isoDate } from '../format';
import type { Key } from '../i18n';
import { Steps, useBasket } from './Basket';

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
  const asked = useRef(false);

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
  if (!b) return <p className="muted">{t('loading')}</p>;

  const run = async (fn: () => Promise<BasketView>) => {
    setBusy(true);
    setMsg('');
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

  const first = b.segments[0]!;
  const last = b.segments[b.segments.length - 1]!;
  const people = b.travellers.map((x) => `${x.firstName} ${x.lastName} · ${isoDate(x.birthDate)}${x.card === 'half-fare' ? ` · ${t('cardHalf')}` : x.card === 'ga' ? ` · ${t('cardGa')}` : x.card === 'junior' ? ` · ${t('cardJunior')}` : ''}${travelling(b, x.id) ? '' : ` · ${t('notTravelling')}`}`);
  return (
    <>
      <Steps at={3} />
      <div className="stack">
        <section className="stack">
          <div className="stack-8">
            <span className="chip ok" style={{ alignSelf: 'flex-start' }}>{t('paidBooked')}</span>
            <h1>{b.segments.every((s) => s.kind === 'pass') ? t('passReady') : t('bookedTo', { to: last.to.name })}</h1>
            {b.customer?.email && <p className="muted" style={{ margin: 0 }}>{t('sentTo', { email: b.customer.email })}</p>}
          </div>
          {msg && <div className="notice warn">{msg}</div>}
          <article className="ticket">
            <div className="ticket-head">
              <span className="word"><b>P</b>laza</span>
              <span className="xs">{t('notValid')}</span>
            </div>
            <div className="card-pad" style={{ paddingBottom: 0 }}>
              <div className="stack-4">{people.map((p) => <span key={p} className="small">{p}</span>)}</div>
              <span className="small muted">{day(first.departure, lang)} · {ddmmyyyy(first.departure)}</span>
            </div>
            <div className="ticket-body">
              {b.segments.map((s) => <TicketPart key={s.id} s={s} b={b} busy={busy} run={run} />)}
            </div>
            <div className="card-pad"><div className="sumtotal"><span>{t('paid')}</span><span className="tab">{chf(b.payment?.amount.amount ?? b.total)}</span></div></div>
          </article>
        </section>
        <aside className="card card-pad">
          {b.segments.some((s) => s.booking?.status !== 'refunded' && s.tickets?.some((k) => hasPdf(k) && !k.refunded)) && (
            <div className="stack-8">
              <span className="lbl">{t('downloadPdf')}</span>
              <div className="row">
                {b.segments.flatMap((s) =>
                  (s.tickets ?? []).map((k, n) =>
                    hasPdf(k) && !k.refunded && s.booking?.status !== 'refunded' ? (
                      <a key={`${s.id}-${n}`} className="cta2 cta-s" href={api.pdfUrl(b.id, s.id, n)} target="_blank" rel="noreferrer">
                        {s.kind === 'train' ? 'SBB' : 'mybuxi'} · {nameOf(b, k) ?? t('travellers')}
                      </a>
                    ) : null,
                  ),
                )}
              </div>
            </div>
          )}
          {b.pathsPayload && <a href={PATHS_URL} className="small">{t('openPaths')}</a>}
          <h2>{t('changePlans')}</h2>
          <p className="small muted" style={{ margin: 0 }}>{t('cancelFrom', { no: b.orderNo ?? b.id })}</p>
          {b.status === 'confirmed' && b.travellers.length > 1 && <TravellerRefunds b={b} busy={busy} run={run} />}
        </aside>
      </div>
    </>
  );
}

/** A confirmed refund whose money has not reached the card yet (Stripe failed). */
const owes = (r: { status: string; amount: { amount: number }; stripeRefundId?: string }) => r.status === 'confirmed' && r.amount.amount > 0 && !r.stripeRefundId;

/** A traveller still holds a valid ticket of a booking that is not refunded. */
const travelling = (b: BasketView, id: string) =>
  b.segments.some((s) => s.booking?.status === 'confirmed' && s.tickets?.some((k) => k.passengerRef === id && !k.refunded)) ||
  !b.segments.some((s) => s.tickets?.some((k) => k.passengerRef === id));

/** "My son can't come": refund one traveller's tickets at every operator; the others keep theirs. */
function TravellerRefunds({ b, busy, run }: { b: BasketView; busy: boolean; run: (fn: () => Promise<BasketView>) => Promise<void> }) {
  const { t } = useApp();
  const offered = b.travellerRefunds?.find((r) => r.status === 'offered');
  const done = (b.travellerRefunds ?? []).filter((r) => r.status === 'confirmed');
  const name = (id: string) => b.travellers.find((x) => x.id === id)?.firstName ?? id;
  const open = b.travellers.filter((x) => travelling(b, x.id) && b.segments.some((s) => s.tickets?.some((k) => k.passengerRef === x.id)));
  return (
    <div className="stack-8">
      <p className="small" style={{ margin: 0 }}>{t('travellerIntro')}</p>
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
          <span className="small">{t('travellerOffer', { name: name(offered.travellerId), amount: chf(offered.amount.amount), fee: chf(offered.fee.amount) })}</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {offered.parts.map((p) => {
              const s = b.segments.find((x) => x.id === p.segId);
              return <li key={p.offerId}>{s?.kind === 'train' ? 'SBB' : 'mybuxi'} · {s?.from.name} → {s?.to.name}: {chf(p.amount.amount)}</li>;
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

const nameOf = (b: BasketView, k: Ticket) => {
  const x = k.passengerRef ? b.travellers.find((y) => y.id === k.passengerRef) : undefined;
  return x ? `${x.firstName} ${x.lastName}` : undefined;
};

/** The arrival of a ride picked up at `pickup`: the ride takes as long as planned. */
const arrivalAt = (s: Segment, pickup: string) => new Date(Date.parse(pickup) + Date.parse(s.arrival) - Date.parse(s.departure)).toISOString();

/** One operator's part: the itinerary, then a QR per traveller (the gateways issue one ticket each). */
function TicketPart({ s, b, busy, run }: { s: Segment; b: BasketView; busy: boolean; run: (fn: () => Promise<BasketView>) => Promise<void> }) {
  const { t } = useApp();
  const basketId = b.id;
  const train = s.kind === 'train';
  const refunded = s.booking?.status === 'refunded';
  if (s.kind === 'pass') return <PassPart s={s} b={b} busy={busy} run={run} />;
  return (
    <div className="ticket-part">
      <div className="stack-8" style={{ flex: 1, minWidth: 0 }}>
        <span className="lbl">{train ? t('showConductor') : t('showDriver')}</span>
        <div className="spread">
          <b>{train ? `Train · SBB · ${t('class2')}` : `mybuxi · ${t('seatsN', { n: s.seats ?? 1 })}`}</b>
          <span className="tab">{s.offer ? chf(s.offer.price.amount) : ''}</span>
        </div>
        <ul className="timeline">
          {train
            ? s.rides.flatMap((r, i) => [
                <li key={`${i}d`}><span className="t">{hm(r.departure)}</span>{r.from} · {r.line}</li>,
                <li key={`${i}a`}><span className="t">{hm(r.arrival)}</span>{r.to}{i < s.rides.length - 1 ? ` · ${t('change')}` : ''}</li>,
              ])
            : [
                <li key="p"><span className="t">{hm(s.window?.start ?? s.departure)}</span>{s.from.name} · {t('pickupUntil', { time: hm(s.window?.end ?? s.departure) })}</li>,
                <li key="d"><span className="t">{hm(s.window && !s.toTransit ? arrivalAt(s, s.window.start) : s.arrival)}</span>{s.to.name}{s.window && !s.toTransit ? ` · ${t('arrivalUntil', { time: hm(arrivalAt(s, s.window.end)) })}` : ''}</li>,
              ]}
        </ul>
        {!train && s.rideStatus && s.booking?.status !== 'refunded' && (
          <span className="chip od" style={{ alignSelf: 'flex-start' }}>{t(`status_${s.rideStatus.status}` as Key)}{s.rideStatus.vehicle ? ` · ${s.rideStatus.vehicle}` : ''}</span>
        )}
        {!(refunded && s.refund) && (
          <div className="qrs">
            {(s.tickets ?? []).map((k) =>
              k.refunded || refunded ? (
                <figure key={k.fulfillmentId}>
                  <div className="qr-void"><span className="chip">{t('ticketRefunded')}</span></div>
                  <figcaption className="xs">{nameOf(b, k) ?? ''}{k.refunded ? <span className="subtle"> · {k.refunded.by === 'support' ? t('bySupport') : chf(k.refunded.amount.amount)}</span> : null}</figcaption>
                </figure>
              ) : (
                <figure key={k.fulfillmentId}>
                  <Qr value={barcode(k)} label={`${train ? t('showConductor') : t('showDriver')}: ${nameOf(b, k) ?? ''}`} />
                  <figcaption className="xs">{nameOf(b, k) ?? b.travellers.map((x) => x.firstName).join(', ')}{k.controlNumber ? <span className="subtle"> · {k.controlNumber}</span> : null}</figcaption>
                </figure>
              ),
            )}
          </div>
        )}
        {refunded && s.refund && !owes(s.refund) && <span className="chip">{t('refunded', { amount: chf(s.refund.amount.amount) })}</span>}
        {refunded && s.refund && owes(s.refund) && (
          <div className="notice warn stack-8">
            <span className="small">{t('refundPending', { amount: chf(s.refund.amount.amount) })}</span>
            <button type="button" className="cta2 cta-s" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.refund(basketId, s.id))}>{t('tryAgain')}</button>
          </div>
        )}
        {!refunded && !s.refund && (
          <button type="button" className="linkbtn" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.refundOffer(basketId, s.id))}>{t('refundAsk')}</button>
        )}
        {!refunded && s.refund?.status === 'offered' && (
          <button type="button" className="cta2 cta-s" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.refund(basketId, s.id))}>
            {t('refundConfirm')}: {t('refundOffer', { amount: chf(s.refund.amount.amount), fee: chf(s.refund.fee?.amount ?? 0) })}
          </button>
        )}
      </div>
    </div>
  );
}

/** A myBuxi pass: its number (what the holder gives when booking a ride), validity, QR, refund before it starts. */
function PassPart({ s, b, busy, run }: { s: Segment; b: BasketView; busy: boolean; run: (fn: () => Promise<BasketView>) => Promise<void> }) {
  const { t } = useApp();
  const refunded = s.booking?.status === 'refunded';
  const k = s.tickets?.[0];
  const holder = b.travellers[0];
  return (
    <div className="ticket-part">
      <div className="stack-8" style={{ flex: 1, minWidth: 0 }}>
        <span className="lbl">{t('passNo')}</span>
        <div className="spread">
          <b>{s.pass ? t(`pass_${s.pass.product}` as Key) : s.from.name} · mybuxi Gotthard</b>
          <span className="tab">{s.offer ? chf(s.offer.price.amount) : ''}</span>
        </div>
        {s.pass?.number && <span className="passno">{s.pass.number}</span>}
        <span className="small">{passValidity(s, t)}{holder && s.pass?.product !== 'MYBUXI_10' ? ` · ${holder.firstName} ${holder.lastName}` : ''}</span>
        {!refunded && <span className="small muted">{t('passShow')}</span>}
        {!refunded && k && (
          <div className="qrs">
            <figure>
              <Qr value={barcode(k)} label={`${t('passNo')} ${s.pass?.number ?? ''}`} />
              <figcaption className="xs">{s.pass?.number ?? k.controlNumber}</figcaption>
            </figure>
          </div>
        )}
        {!refunded && <div><Link to="/ride/gotthard" className="cta2 cta-s">{t('passBookRide')}</Link></div>}
        {refunded && s.refund && <span className="chip">{t('refunded', { amount: chf(s.refund.amount.amount) })}</span>}
        {!refunded && !s.refund && (
          <button type="button" className="linkbtn" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.refundOffer(b.id, s.id))}>{t('refundAsk')}</button>
        )}
        {!refunded && s.refund?.status === 'offered' && (
          <button type="button" className="cta2 cta-s" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(() => api.refund(b.id, s.id))}>
            {t('refundConfirm')}: {t('refundOffer', { amount: chf(s.refund.amount.amount), fee: chf(s.refund.fee?.amount ?? 0) })}
          </button>
        )}
        <span className="xs subtle">{t('passRefundRule')}</span>
      </div>
    </div>
  );
}
