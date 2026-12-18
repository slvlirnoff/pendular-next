import { useState } from 'react';
import { useApi, qs, post } from '../api.js';
import { useI18n } from '../i18n.js';
import { chf, int, day, dateTime } from '../format.js';
import { href } from '../router.js';
import type { Booking, Customer, Ev, Item, List, Me, Refund, Ticket, Traveller } from '../types.js';
import { Badge, Card, DateRange, ErrorBox, ExportMenu, Field, FilterBar, Loading, Notice, Panel, ScreenHead, SearchBox, Select, Status, Chips } from '../kit/Kit.js';
import { DataTable, Pager } from '../kit/Table.js';
import { Timeline } from '../kit/Timeline.js';
import { ItemsTable, TravellersTable, travellerName, cardLabel } from './Baskets.js';
import { useFilters } from './common.js';

interface Row { id: string; number: string; created_at: string; status: string; source: string; customer: string | null; customer_id: string | null; email: string | null; total_chf: number; refund_pending_chf?: number | string; items: string | null; travellers?: number; bookings: { operator: string; status: string }[] | null }

export function OrderRows({ rows, busy }: { rows: Row[]; busy?: boolean }) {
  const { t } = useI18n();
  return (
    <DataTable
      busy={busy}
      rows={rows}
      rowKey={(r) => r.id}
      cols={[
        { key: 'n', label: t('col.order'), id: true, render: (r) => <a href={href('orders', r.id)}>{r.number}</a> },
        { key: 'c', label: t('col.created'), render: (r) => <span className="num">{dateTime(r.created_at)}</span> },
        { key: 'cu', label: t('col.customer'), render: (r) => (r.customer_id ? <a href={href('customers', r.customer_id)}>{r.customer}</a> : <span className="subtle">{t('c.guest')}</span>) },
        { key: 'i', label: t('col.items'), render: (r) => (r.items ?? '').split(', ').filter(Boolean).map((k) => t(`kind.${k}`)).join(' + ') },
        { key: 's', label: t('col.source'), render: (r) => t(`source.${r.source}`) },
        { key: 'tv', label: t('col.travellers'), align: 'r', render: (r) => int(r.travellers ?? 0) },
        { key: 'tot', label: t('col.total'), align: 'r', render: (r) => chf(r.total_chf) },
        { key: 'st', label: t('col.status'), render: (r) => <OrderStatus status={r.status} pending={Number(r.refund_pending_chf ?? 0)} /> },
        { key: 'b', label: t('col.bookings'), render: (r) => <div className="row">{(r.bookings ?? []).map((b) => <Badge key={b.operator} tone={b.status === 'cancelled' ? 'bad' : b.status === 'provisional' ? 'info' : 'ok'}>{b.operator}: {t(`kstatus.${b.status}`)}</Badge>)}</div> },
      ]}
    />
  );
}

/**
 * An order's status: "Refund pending CHF x" in place of "Paid" while an operator cancel is not paid back yet
 * (the order row stays paid until support pays back), else the status with what is still pending beside it.
 */
export function OrderStatus({ status, pending }: { status: string; pending: number }) {
  const { t } = useI18n();
  if (pending > 0 && status === 'paid') return <Badge tone="warn">{t('od.pending', { amount: chf(pending) })}</Badge>;
  return <><Status group="ostatus" value={status} />{pending > 0 && <> <Badge tone="warn">{t('od.pendingShort', { amount: chf(pending) })}</Badge></>}</>;
}

/** A booking whose tickets the operator all withdrew (a pass or ride cancelled in its portal): shown as cancelled by it. */
export const withdrawnByOperator = (b: { id: string }, tickets: Ticket[]) => {
  const own = tickets.filter((k) => k.booking_id === b.id);
  return own.length > 0 && own.every((k) => k.status === 'cancelled' && k.cancelled_by === 'operator');
};

export function Orders({ query, me }: { query: Record<string, string>; me: Me }) {
  const { t } = useI18n();
  const f = useFilters(query, { days: 30 });
  const params = { from: f.from, to: f.to, status: query.status, operator: query.operator, kind: query.kind, source: query.source, q: query.q };
  const list = useApi<List<Row>>(`/orders${qs({ ...params, page: f.page })}`);
  return (
    <>
      <ScreenHead title={t('nav.orders')} sub={`${day(f.from)} – ${day(f.to)}`} actions={<DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} />} />
      <Card title={t('nav.orders')} count={list.data ? int(list.data.total) : undefined} flush actions={<ExportMenu path="/orders" params={params} />}>
        <div className="pad">
          <FilterBar>
            <SearchBox value={query.q ?? ''} onChange={(v) => f.set({ q: v })} placeholder={t('or.searchHint')} />
            <Chips value={query.status ?? ''} onChange={(v) => f.set({ status: v })} options={['paid', 'partially_refunded', 'refunded', 'refund_pending'].map((x) => ({ value: x, label: t(`ostatus.${x}`) }))} />
            {!me.operator && <Select label={t('or.filter.operator')} value={query.operator ?? ''} onChange={(v) => f.set({ operator: v })} options={['SBB', 'mybuxi'].map((x) => ({ value: x, label: x }))} />}
            <Select label={t('or.filter.kind')} value={query.kind ?? ''} onChange={(v) => f.set({ kind: v })} options={['train', 'ondemand', 'pass'].map((x) => ({ value: x, label: t(`kind.${x}`) }))} />
            <Select label={t('col.source')} value={query.source ?? ''} onChange={(v) => f.set({ source: v })} options={['paths_deeplink', 'catalogue', 'embed'].map((x) => ({ value: x, label: t(`source.${x}`) }))} />
          </FilterBar>
        </div>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        {!list.data ? <Loading /> : <OrderRows rows={list.data.rows} busy={list.busy} />}
        {list.data && <Pager page={f.page} total={list.data.total} onPage={f.setPage} />}
      </Card>
    </>
  );
}

interface Detail {
  order: { id: string; number: string; basket_id: string; status: string; total_chf: number; created_at: string; source: string; partner_site: string | null; stripe_payment_intent_id: string | null; stripe_checkout_session_id: string | null; extended_count: number };
  customer: Customer | null;
  travellers: Traveller[];
  items: Item[];
  bookings: Booking[];
  tickets: Ticket[];
  refunds: Refund[];
  events: Ev[];
}

export function OrderDetail({ id, me }: { id: string; me: Me }) {
  const { t } = useI18n();
  const { data, error, reload, setData } = useApi<Detail>(`/orders/${encodeURIComponent(id)}`);
  const [panel, setPanel] = useState<null | { kind: 'refund'; traveller?: Traveller } | { kind: 'cancel'; booking: Booking }>(null);
  const [note, setNote] = useState('');
  const [settling, setSettling] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const o = data.order;
  const canAct = me.role !== 'operator';
  const pending = Math.round(data.tickets.reduce((n, k) => n + Number(k.refund_pending_chf ?? 0), 0) * 100) / 100;
  // Nothing to refund here once the operator withdrew every booking: those are paid back with "Pay back" on the ticket.
  const refundable = data.bookings.some((b) => !withdrawnByOperator(b, data.tickets));
  const bookingStatus = (b: Booking) => (withdrawnByOperator(b, data.tickets) ? 'cancelled' : b.status);
  const refundFor = (ticketId: string) => {
    const tv = data.travellers.find((x) => x.id === data.tickets.find((k) => k.id === ticketId)?.traveller_id);
    return tv ? t('od.refundFor', { name: travellerName(tv, t) }) : ticketId;
  };
  const operatorOf = (tk: Ticket) => { const op = data.bookings.find((b) => b.id === tk.booking_id)?.operator ?? ''; return op === 'mybuxi' ? 'mybuxi' : op; };
  const settle = async (tk: Ticket) => {
    if (settling) return;
    const buyer = data.travellers.find((x) => x.is_booker) ?? data.travellers[0];
    if (!confirm(t('od.payBackConfirm', { amount: chf(Number(tk.refund_pending_chf ?? 0)), name: buyer?.first_name ?? data.customer?.name ?? '' }))) return;
    setSettling(tk.id);
    try {
      setData(await post<Detail>(`/tickets/${tk.id}/settle`));
      setNote(t('od.paidBack'));
    } catch (e) {
      setNote((e as Error).message);
      reload();
    } finally {
      setSettling(null);
    }
  };
  const resend = async (tk: Ticket) => {
    await post(`/tickets/${tk.id}/resend`);
    setNote(t('od.resent'));
    reload();
  };
  return (
    <>
      <ScreenHead
        crumb={<a href={href('orders')}>{t('nav.orders')}</a>}
        title={t('od.title', { number: o.number })}
        status={<OrderStatus status={o.status} pending={pending} />}
        sub={`${dateTime(o.created_at)} · ${t(`source.${o.source}`)}${o.partner_site ? ` · ${o.partner_site}` : ''} · ${chf(o.total_chf)}`}
        actions={canAct && o.status !== 'refunded' && refundable && <button className="btn primary" onClick={() => setPanel({ kind: 'refund' })}>{t('od.refund')}</button>}
      />
      {note && <Notice>{note}</Notice>}
      <div className="grid-3">
        <div className="stack">
          <Card title={t('od.items')} flush><ItemsTable items={data.items} /></Card>
          <Card title={t('od.bookings')} flush>
            <DataTable
              rows={data.bookings}
              rowKey={(b) => b.id}
              cols={[
                { key: 'op', label: t('col.operator'), render: (b) => <b>{b.operator}</b> },
                { key: 'id', label: t('od.gatewayId'), id: true, render: (b) => <>{b.id}<br /><span className="subtle">{b.gateway_booking_id}</span></> },
                { key: 'st', label: t('col.status'), render: (b) => <><Status group="kstatus" value={bookingStatus(b)} />{withdrawnByOperator(b, data.tickets) && <><br /><span className="subtle">{t('od.cancelledByOp', { operator: b.operator })}</span></>}</> },
                { key: 'a', label: t('col.amount'), align: 'r', render: (b) => chf(b.amount_chf) },
                { key: 'x', label: '', render: (b) => (canAct && bookingStatus(b) !== 'cancelled' ? <button className="btn s danger" onClick={() => setPanel({ kind: 'cancel', booking: b })}>{t('od.cancelBooking')}</button> : null) },
              ]}
            />
          </Card>
          <Card title={t('tv.title')} count={data.travellers.length} flush><TravellersTable travellers={data.travellers} tickets={data.tickets} onRefund={canAct && o.status !== 'refunded' ? (tv) => setPanel({ kind: 'refund', traveller: tv }) : undefined} /></Card>
          <Card title={t('od.tickets')} count={data.tickets.length} flush>
            <DataTable
              rows={data.tickets}
              rowKey={(tk) => tk.id}
              cols={[
                { key: 'id', label: t('col.id'), id: true, render: (tk) => tk.id },
                { key: 'op', label: t('col.operator'), render: (tk) => data.bookings.find((b) => b.id === tk.booking_id)?.operator },
                { key: 'tr', label: t('col.traveller'), render: (tk) => { const tv = data.travellers.find((x) => x.id === tk.traveller_id); return tv ? <>{travellerName(tv, t)}<br /><span className="subtle">{t(`ttype.${tv.type}`)}</span></> : tk.traveller; } },
                { key: 'st', label: t('col.status'), render: (tk) => (
                  <>
                    <Status group="tstatus" value={tk.status} />
                    {tk.cancelled_by === 'operator' && <><br /><span className="subtle">{t('od.cancelledByOp', { operator: operatorOf(tk) })}{tk.cancel_reason ? ` · ${t(`creason.${tk.cancel_reason}`)}` : ''}</span></>}
                    {Number(tk.refund_pending_chf ?? 0) > 0 && <><br /><Badge tone="warn">{t('od.pending', { amount: chf(Number(tk.refund_pending_chf)) })}</Badge></>}
                  </>
                ) },
                { key: 'at', label: t('col.created'), render: (tk) => <span className="num">{dateTime(tk.issued_at)}{tk.resent_count > 0 && <><br /><span className="subtle">{t('od.resentCount', { n: tk.resent_count })}</span></>}</span> },
                { key: 'x', label: '', render: (tk) => (canAct && Number(tk.refund_pending_chf ?? 0) > 0 ? <button className="btn s primary" disabled={!!settling} onClick={() => void settle(tk)}>{t('od.payBack')}</button> : canAct && tk.status === 'valid' ? <button className="btn s" onClick={() => void resend(tk)}>{t('od.resend')}</button> : null) },
              ]}
            />
          </Card>
          <Card title={t('od.timeline')}><Timeline events={data.events} /></Card>
        </div>
        <div className="stack">
          <Card title={t('od.customer')}>
            {data.customer ? (
              <dl className="kv">
                <dt>{t('col.name')}</dt><dd><a href={href('customers', data.customer.id)}>{data.customer.name}</a></dd>
                {/* An operator sees the customer by name only. */}
                {canAct && <>
                  <dt>{t('col.email')}</dt><dd>{data.customer.email}</dd>
                  <dt>{t('col.swisspass')}</dt><dd>{data.customer.swisspass_uid ?? t('c.guest')}</dd>
                  <dt>{t('col.travelCards')}</dt><dd>{data.customer.travel_cards.map((c) => cardLabel(c, t)).join(', ') || '–'}</dd>
                </>}
              </dl>
            ) : <span className="muted">{t('c.guest')}</span>}
          </Card>
          {canAct && <Card title={t('od.payment')}>
            <dl className="kv">
              <dt>{t('col.total')}</dt><dd className="num">{chf(o.total_chf)}</dd>
              <dt>{t('od.stripe')}</dt><dd className="num">{o.stripe_payment_intent_id}</dd>
              <dt>{t('od.checkoutSession')}</dt><dd className="num">{o.stripe_checkout_session_id}</dd>
              <dt>{t('od.basket')}</dt><dd><a href={href('baskets', o.basket_id)}>{o.basket_id}</a>{o.extended_count > 0 && <> · {t('od.extended', { n: o.extended_count })}</>}</dd>
            </dl>
          </Card>}
          <Card title={t('od.refunds')} count={data.refunds.length}>
            {data.refunds.length === 0 ? <span className="muted">–</span> : (
              <ul className="stack-8 list">
                {data.refunds.map((r) => <li key={r.id}><b className="num">{chf(r.amount_chf)}</b> · {data.bookings.find((b) => b.id === r.booking_id)?.operator ?? ''} · {r.reason}{r.created_by === 'customer' && !r.stripe_refund_id && Number(r.amount_chf) > 0 ? <> · <Badge tone="warn">{t('od.payoutFailed')}</Badge></> : null}<br /><span className="subtle">{r.ticket_id ? refundFor(r.ticket_id) : t('od.refundCovers', { n: data.tickets.filter((k) => k.booking_id === r.booking_id).length })}</span><br /><span className="subtle">{dateTime(r.created_at)} · {r.created_by}</span></li>)}
              </ul>
            )}
          </Card>
        </div>
      </div>
      {panel?.kind === 'refund' && <RefundPanel detail={data} me={me} traveller={panel.traveller} onClose={() => setPanel(null)} onDone={(d) => { setData(d); setPanel(null); setNote(t('c.done')); }} />}
      {panel?.kind === 'cancel' && <CancelPanel booking={panel.booking} onClose={() => setPanel(null)} onDone={(d) => { setData(d); setPanel(null); setNote(t('c.done')); }} />}
    </>
  );
}

function RefundPanel({ detail, me, traveller, onClose, onDone }: { detail: Detail; me: Me; traveller?: Traveller; onClose: () => void; onDone: (d: Detail) => void }) {
  const { t } = useI18n();
  const [booking, setBooking] = useState('');
  const [all, setAll] = useState(true);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    try {
      onDone(await post<Detail>(`/orders/${detail.order.id}/refund`, { bookingId: traveller ? undefined : booking || undefined, travellerId: traveller?.id, amount: all ? undefined : Number(amount), reason }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Panel title={traveller ? t('od.refundFor', { name: travellerName(traveller, t) }) : t('od.refund')} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('c.cancel')}</button><button className="btn primary" onClick={() => void submit()} disabled={!reason.trim()}>{t('od.refund')}</button></>}>
      {me.role === 'support' && <div className="notice">{t('od.supportLimit')}</div>}
      {traveller && <div className="notice">{t('od.refundTravellerHelp', { amount: chf(share(detail, traveller.id)) })}</div>}
      {!traveller && <Field label={t('od.refundBooking')}>
        <select className="in" value={booking} onChange={(e) => setBooking(e.target.value)}>
          <option value="">{t('od.allBookings')}</option>
          {detail.bookings.filter((b) => b.status !== 'cancelled' && !withdrawnByOperator(b, detail.tickets)).map((b) => <option key={b.id} value={b.id}>{b.operator} · {chf(b.amount_chf)}</option>)}
        </select>
      </Field>}
      <div className="seg" role="group">
        <button aria-pressed={all} onClick={() => setAll(true)}>{traveller ? t('od.refundShare') : t('od.refundAll')}</button>
        <button aria-pressed={!all} onClick={() => setAll(false)}>{t('od.refundPart')}</button>
      </div>
      {!all && <Field label={`${t('od.refundPart')} (CHF)`}><input className="in" type="number" min="0.01" step="0.05" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
      <Field label={t('c.reason')}><textarea className="in" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {err && <div className="err" role="alert">{err}</div>}
    </Panel>
  );
}

/** A traveller's share of the order's valid tickets: per-passenger prices from the items, else an equal split of the booking. */
function share(d: Detail, travellerId: string): number {
  let sum = 0;
  for (const k of d.tickets.filter((x) => x.traveller_id === travellerId && x.status === 'valid')) {
    const b = d.bookings.find((x) => x.id === k.booking_id);
    if (!b) continue;
    const per = d.items.filter((i) => i.operator === b.operator).map((i) => i.travellers.find((x) => x.traveller_id === travellerId)?.price_chf);
    sum += per.length && per.every((x) => typeof x === 'number') ? per.reduce((a, x) => a + (x as number), 0) : Number(b.amount_chf) / Math.max(1, d.tickets.filter((x) => x.booking_id === b.id).length);
  }
  return Math.round(sum * 100) / 100;
}

function CancelPanel({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (d: Detail) => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    try {
      onDone(await post<Detail>(`/bookings/${booking.id}/cancel`, { reason }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Panel title={`${t('od.cancelBooking')} · ${booking.operator}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('c.cancel')}</button><button className="btn primary" onClick={() => void submit()} disabled={!reason.trim()}>{t('od.cancelBooking')}</button></>}>
      <p>{t('od.cancelConfirm')}</p>
      <div className="notice">{t('od.cancelNoMoney')}</div>
      <Field label={t('c.reason')}><textarea className="in" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {err && <div className="err" role="alert">{err}</div>}
    </Panel>
  );
}
