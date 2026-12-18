/** Pocket's screens: tickets, notifications, passes, people (children, companions, invitation link), profile and providers. */
import { useContext, useEffect, useState, type FormEvent } from 'react';
import { DateText } from '../components/Fields';
import { Qr } from '../components/Qr';
import { chf, day, ddmmyyyy, hm, isoDate } from '../format';
import { DICTS, type Key as PlazaKey } from '../i18n';
import { statusLine } from '../ticketStatus';
import { pathsHref, withLang } from '../langLinks';
import { pocketApi, type CompanionScope, type Invitation, type Pass, type PocketAlert, type PocketTicket, type SavedPlace } from './api';
import { PATHS_URL, PocketCtxOrNull, SHOP_URL, usePocket, type T } from './PocketApp';
import type { PocketKey } from './i18n';

const SCOPES: CompanionScope[] = ['booking_profile', 'passes', 'tickets_cobooked', 'tickets_all'];
const FIXED: CompanionScope[] = ['booking_profile', 'tickets_cobooked'];
const fullName = (p?: { firstName?: string; lastName?: string }) => [p?.firstName, p?.lastName].filter(Boolean).join(' ');
const errText = (e: unknown) => (e as Error).message;

// ── Tickets ──

/** A provider's name as travellers know it in each language (SBB is CFF in French, FFS in Italian). */
export function providerName(name: string, lang: string): string {
  if (name === 'SBB') return lang === 'fr' ? 'CFF' : lang === 'it' ? 'FFS' : 'SBB';
  return name;
}

/** The tickets of one booking (one ride or train trip), whoever's space they came from: one card per trip. */
interface Trip {
  key: string;
  perron: string;
  tickets: PocketTicket[];
  start: number;
  end: number;
  past: boolean;
}

const startOf = (v: PocketTicket['value']) => Date.parse(v.legs?.[0]?.windowStart ?? v.legs?.[0]?.departure ?? v.validFrom ?? v.issuedAt);
const endOf = (v: PocketTicket['value']) => Date.parse(v.validUntil ?? v.legs?.at(-1)?.arrival ?? v.legs?.[0]?.windowEnd ?? v.validFrom ?? v.issuedAt);

function tripsOf(list: PocketTicket[], now: number): Trip[] {
  const by = new Map<string, Trip>();
  for (const k of list) {
    const key = `${k.perron}:${k.value.bookingId}`;
    const trip = by.get(key) ?? { key, perron: k.perron, tickets: [], start: startOf(k.value), end: endOf(k.value), past: false };
    // A ticket seen in two spaces (a child's and the guardian's): keep one.
    if (!trip.tickets.some((x) => x.value.fulfillmentId === k.value.fulfillmentId)) trip.tickets.push(k);
    by.set(key, trip);
  }
  const trips = [...by.values()];
  for (const x of trips) x.past = x.end < now - 30 * 60_000 || x.tickets.every((k) => k.value.status !== 'active');
  return trips.sort((p, q) => p.start - q.start);
}

export function TicketsPage() {
  const { t, lang, me, tickets, go } = usePocket();
  const [showPast, setShowPast] = useState(false);
  if (!me || !tickets) return <p className="muted loading">{t('loading')}</p>;
  const none = !me.perrons.some((p) => p.kind === 'provider' && p.connected);
  const name = (id: string) => providerName(me.perrons.find((p) => p.id === id)?.name ?? id, lang);
  // A pass bought in a shop is a ticket of kind pass at the provider; Pocket shows it with the passes (linked in the holder's space).
  const trips = tripsOf(tickets.list.filter((k) => k.value.kind !== 'pass'), Date.now());
  const upcoming = trips.filter((x) => !x.past);
  const past = trips.filter((x) => x.past).reverse();
  return (
    <section className="stack">
      <h1>{t('tabTickets')}</h1>
      {none && (
        <div className="notice stack-8">
          <span>{t('noProviders')}</span>
          <button type="button" className="cta2 cta-s" onClick={() => go('profile')}>{t('connectProviders')}</button>
        </div>
      )}
      {tickets.errors.map((e) => <div key={e.perron} className="notice warn">{t('perronDown', { provider: name(e.perron) })}</div>)}
      {!none && trips.length === 0 && <p className="muted">{t('noTickets')}</p>}
      {upcoming.length > 0 && (
        <div className="stack-8">
          {past.length > 0 && <h2>{t('ticketsUpcoming')}</h2>}
          <div className="pgrid">{upcoming.map((x) => <TripCard key={x.key} trip={x} />)}</div>
        </div>
      )}
      {past.length > 0 && (
        <div className="stack-8">
          <button type="button" className="pfold" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
            <h2>{t('ticketsPast')}</h2>
            <span className="xs subtle tab">{past.length}</span>
          </button>
          {showPast && <div className="pgrid">{past.map((x) => <TripCard key={x.key} trip={x} />)}</div>}
        </div>
      )}
    </section>
  );
}

function TripCard({ trip }: { trip: Trip }) {
  const { t, lang, me } = usePocket();
  const v = trip.tickets[0]!.value;
  const ride = v.kind === 'ride' || v.legs?.some((l) => l.mode === 'ondemand');
  const leg = v.legs?.[0];
  const active = trip.tickets.some((k) => k.value.status === 'active');
  // The ride's live news (narrowed window, vehicle): the same on every rider's ticket.
  const news = trip.tickets.map((k) => k.value.extras?.find((x) => x.$type.endsWith('#rideStatus')) as RideStatus | undefined).find(Boolean);
  const winStart = news?.windowStart ?? leg?.windowStart;
  const winEnd = news?.windowEnd ?? leg?.windowEnd;
  const when = ride && winStart && winEnd
    ? `${day(winStart, lang)} · ${t('pickupWindow', { from: hm(winStart), to: hm(winEnd) })}`
    : v.validFrom && v.validUntil && day(v.validUntil, lang) !== day(v.validFrom, lang)
      ? t('validFromTo', { from: day(v.validFrom, lang), until: day(v.validUntil, lang) })
      : day(leg?.departure ?? v.validFrom ?? v.issuedAt, lang);
  const order = (k: PocketTicket) => (k.whose === me?.account && k.role !== 'purchaser' ? 0 : k.via === 'guardian' || me?.wards.some((w) => fullName(w) === fullName(k.value.passenger)) ? 1 : 2);
  const riders = [...trip.tickets].sort((p, q) => order(p) - order(q));
  return (
    <article className={`ticket pticket${active ? '' : ' off'}`}>
      <div className="ticket-head">
        <div className="stack-4">
          <span className="lbl">{providerName(v.provider.name, lang)}</span>
          <b>{leg ? `${leg.from} → ${v.legs!.at(-1)!.to}` : v.summary}</b>
          <span className="small">{when}</span>
        </div>
      </div>
      <div className="ticket-part stack-8">
        {v.legs && v.legs.length > 0 && (
          <ul className="timeline">
            {v.legs.flatMap((l, i) => [
              <li key={`${i}d`}><span className="t">{l.departure ? hm(l.windowStart ?? l.departure) : ''}</span>{l.from}{l.line ? ` · ${l.line}` : ''}</li>,
              // A shuttle with a pick-up window: the arrival follows the pick-up, so no fixed time (the header has the window).
              <li key={`${i}a`}><span className="t">{l.arrival && !(l.mode === 'ondemand' && l.windowEnd) ? hm(l.arrival) : ''}</span>{l.to}</li>,
            ])}
          </ul>
        )}
        {active && news?.status && <span className="chip od">{t(`status_${news.status}` as PlazaKey)}{news.vehicle ? ` · ${news.vehicle}` : ''}</span>}
        <ul className="priders">{riders.map((k) => <Rider key={k.value.fulfillmentId} k={k} />)}</ul>
      </div>
    </article>
  );
}

type RideStatus = { status?: string; vehicle?: string; windowStart?: string; windowEnd?: string };

/** One traveller of a trip: name, whose ticket it is, status, and the barcode to show the driver. */
function Rider({ k }: { k: PocketTicket }) {
  const { t, me, customer } = usePocket();
  const [open, setOpen] = useState(false);
  const v = k.value;
  const who = fullName(v.passenger);
  const active = v.status === 'active';
  const buyer = fullName(v.purchaser);
  const mine = k.whose === me?.account && k.role !== 'purchaser';
  // A child of mine: the same ticket can come from my space (as purchaser) or theirs; either way it is my child's.
  const ward = k.via === 'guardian' || me?.wards.some((w) => fullName(w) === who && (!w.birthDate || w.birthDate === v.passenger.birthDate));
  const tag = mine
    ? t('tYou')
    : ward
      ? t('tYourChild')
      : k.role === 'purchaser'
        ? t('tBoughtByYou')
        : '';
  // Bought by someone else (a companion booked for me, or for my child): say who.
  const self = fullName(me?.profile ?? customer);
  const by = k.role === 'traveller' && buyer && buyer !== who && buyer !== self ? t('boughtBy', { name: buyer }) : '';
  return (
    <li className="prider">
      <div className="spread">
        <div className="stack-4">
          <b>{who}</b>
          {(tag || by) && <span className="xs subtle">{[tag, by].filter(Boolean).join(' · ')}</span>}
        </div>
        <div className="row">
          {!active && <span className="chip warn">{statusLine(v, t)}</span>}
          {active && v.barcode && <button type="button" className="cta2 cta-s" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('hideBarcode') : t('showBarcode')}</button>}
        </div>
      </div>
      {open && active && v.barcode && (
        <figure className="pqr">
          <Qr value={v.barcode.data} label={`${t('showDriver')}: ${who}`} />
          {v.controlNumber && <figcaption className="xs subtle">{v.controlNumber}</figcaption>}
        </figure>
      )}
    </li>
  );
}

// ── Notifications ──

const KNOWN = new Set(['ticket_issued', 'ticket_cancelled', 'ticket_refunded', 'trip_changed', 'pass_issued', 'pass_revoked', 'order_paid', 'order_failed', 'refund_due', 'refund_paid']);
const CANCEL_REASONS = new Set(['passenger_hotline_cancel', 'service_disruption', 'vehicle_unavailable', 'purchaser_request']);

export function AlertsPage() {
  const { t, alerts, setAlerts } = usePocket();
  // What was new when the page opened stays marked as new while it is open.
  const [since, setSince] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!alerts || since !== undefined) return;
    setSince(alerts.seenAt);
  }, [alerts, since]);
  // Seen once shown, and so is what arrives while the page is open.
  useEffect(() => {
    const newest = alerts?.alerts[0]?.value.createdAt;
    if (alerts?.unread && since !== undefined && newest) void pocketApi.alertsSeen(newest).then(() => setAlerts({ ...alerts, unread: 0, seenAt: newest })).catch(() => undefined);
  }, [alerts, since, setAlerts]);
  if (!alerts) return <p className="muted loading">{t('loading')}</p>;
  const isNew = (a: PocketAlert) => since === null || (!!since && a.value.createdAt > since);
  const fresh = alerts.alerts.filter(isNew);
  const older = alerts.alerts.filter((a) => !isNew(a));
  return (
    <section className="stack">
      <h1>{t('tabAlerts')}</h1>
      {alerts.alerts.length === 0 && <p className="muted">{t('noAlerts')}</p>}
      {fresh.length > 0 && (
        <div className="stack-8">
          <h2>{t('alertsNew')}</h2>
          {fresh.map((a) => <AlertCard key={a.uri} a={a} fresh />)}
        </div>
      )}
      {older.length > 0 && (
        <div className="stack-8">
          {fresh.length > 0 && <h2>{t('alertsEarlier')}</h2>}
          {older.map((a) => <AlertCard key={a.uri} a={a} />)}
        </div>
      )}
    </section>
  );
}

function AlertCard({ a, fresh }: { a: PocketAlert; fresh?: boolean }) {
  const { t, lang, me } = usePocket();
  const v = a.value;
  const money = v.amount ? chf(v.amount.amount) : '';
  const from = providerName(me?.perrons.find((p) => p.id === a.source)?.name ?? v.publisher.name, lang);
  const title = KNOWN.has(v.kind) ? t(`a_${v.kind}` as PocketKey, { amount: money, provider: providerName(v.publisher.name, lang) }) : (v.text ?? v.kind);
  // Whom it is about: a child of mine (their space), a companion (named by the publisher).
  const ward = a.whose !== me?.account ? me?.wards.find((w) => w.account === a.whose) : undefined;
  const about = fullName(ward ?? v.person);
  const r = v.ride;
  const rideLine = r ? (r.status === 'WINDOW_NARROWED' && r.windowStart && r.windowEnd ? t('ride_WINDOW_NARROWED', { from: hm(r.windowStart), to: hm(r.windowEnd) }) : r.status === 'TIME_CONFIRMED' && r.windowStart ? t('ride_TIME_CONFIRMED', { time: hm(r.windowStart) }) : r.status === 'VEHICLE_ON_ITS_WAY' ? t('ride_VEHICLE_ON_ITS_WAY', { vehicle: r.vehicle ?? '' }) : '') : '';
  const reason = v.reason && CANCEL_REASONS.has(v.reason) ? t(`cancelReason_${v.reason}` as PlazaKey) : v.reason === 'cancelled_by_issuer' ? t('reasonIssuer') : v.reason === 'booking_failed' ? t('reasonFailed') : '';
  return (
    <article className={`card card-pad palert${fresh ? ' new' : ''}`}>
      <div className="spread"><b>{title}</b><span className="xs subtle">{day(v.createdAt, lang)} {hm(v.createdAt)}</span></div>
      {v.summary && <span className="small">{v.summary}{v.departure ? ` · ${day(v.departure, lang)}${v.kind !== 'trip_changed' && !v.kind.startsWith('pass_') && hm(v.departure) !== '00:00' ? ` ${hm(v.departure)}` : ''}` : ''}</span>}
      {rideLine && <span className="small">{rideLine}</span>}
      {(about || v.by || reason) && (
        <span className="small muted">{[about && t('alertFor', { name: about }), v.by && t('boughtBy', { name: fullName(v.by) }), reason].filter(Boolean).join(' · ')}</span>
      )}
      <div className="spread">
        <span className="xs subtle">{t('alertFrom', { source: from })}</span>
        {v.url && a.source === 'plaza' && <a className="linkbtn small" href={v.url}>{t('openOrder')}</a>}
      </div>
    </article>
  );
}

// ── Passes ──

function passName(p: Pass, t: T) {
  // The kind in the language on screen; the issuer's name (in its own language) only for a kind Pocket does not know.
  if (p.kind === 'half-fare') return t('cardHalf');
  if (p.kind === 'ga') return t('cardGa');
  if (p.kind === 'junior') return t('cardJunior');
  if (`kind_${p.kind}` in DICTS.en) return t(`kind_${p.kind}` as PlazaKey);
  return p.name || p.kind;
}

/** A pass's last day: a validity that ends at midnight in Zurich (mybuxi's) ends the day before. */
function lastDay(until: string): string {
  if (!until.includes('T')) return until;
  const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(until));
  return hhmm === '00:00' ? new Date(Date.parse(until) - 1).toISOString() : until;
}

function PassLine({ p, onRemove }: { p: Pass; onRemove?: () => void }) {
  const { t } = usePocket();
  const ok = p.status === 'active' && (!p.validUntil || Date.parse(p.validUntil) >= Date.now());
  const state = p.status === 'revoked' ? (p.revokedReason === 'cancelled_by_holder' ? t('passRefunded') : t('passCancelled', { issuer: p.issuer.name })) : !ok ? t('passExpired') : p.validUntil ? t('passValidUntil', { date: ddmmyyyy(lastDay(p.validUntil)) }) : t('passValid');
  return (
    <div className={`card card-pad ppass${ok ? '' : ' off'}`}>
      <div className="spread">
        <div className="stack-4">
          <b>{passName(p, t)}</b>
          <span className="small">{fullName(p.holder)}{p.travelClass ? ` · ${t('classN', { n: p.travelClass })}` : ''}</span>
          {p.number && <span className="xs subtle tab">{p.number}</span>}
        </div>
        <div className="stack-4 pright">
          <span className={`chip${ok ? ' ok' : ' warn'}`}>{state}</span>
          {ok && p.ridesLeft !== undefined && <span className="xs subtle">{t('passRidesLeft', { n: p.ridesLeft })}</span>}
          {onRemove && <button type="button" className="linkbtn" onClick={onRemove}>{t('remove')}</button>}
        </div>
      </div>
    </div>
  );
}

export function PassesPage() {
  const { t, lang, me, setMe, reload } = usePocket();
  const [perron, setPerron] = useState('');
  const [number, setNumber] = useState('');
  const [holder, setHolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState(false);
  if (!me) return <p className="muted loading">{t('loading')}</p>;
  const linkable = me.perrons.filter((p) => p.passes);
  const at = perron || linkable[0]?.id || '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    pocketApi.linkPass({ perron: at, number: number.trim(), ...(holder ? { for: holder } : {}) })
      .then((r) => {
        setMe(r.me);
        setNumber('');
        setAdding(false);
        reload();
      })
      .catch((x) => setErr(errText(x)))
      .finally(() => setBusy(false));
  };
  return (
    <section className="stack">
      <h1>{t('tabPasses')}</h1>
      <div className="pcols">
      <div className="stack-8">
        <h2>{t('cards')}</h2>
        {me.cards.length ? me.cards.map((c, i) => <PassLine key={c.number ?? i} p={c} />) : <p className="muted small">{t('noCards')}</p>}
      </div>
      <div className="stack-8">
        <h2>{t('otherPasses')}</h2>
        {me.passes.length ? [...me.passes].sort((x, y) => Number(x.value.status !== 'active') - Number(y.value.status !== 'active')).map((r) => (
          <PassLine key={r.uri} p={r.value} onRemove={r.value.number ? () => void pocketApi.unlinkPass(r.perron, r.value.number!, r.whose === me.account ? undefined : r.whose).then((v) => { setMe(v); reload(); }) : undefined} />
        )) : <p className="muted small">{t('noPasses')}</p>}
        {!adding && linkable.length > 0 && <button type="button" className="cta2 popen" onClick={() => setAdding(true)}>+ {t('linkPass')}</button>}
      {adding && (
      <form className="card card-pad" onSubmit={submit}>
        <h2>{t('linkPass')}</h2>
        <p className="small muted">{t('linkHelp')}</p>
        <label className="field">{t('provider')}
          <select value={at} onChange={(e) => setPerron(e.target.value)}>
            {linkable.map((p) => <option key={p.id} value={p.id}>{providerName(p.name, lang)}</option>)}
          </select>
        </label>
        <label className="field">{t('passNumber')}
          <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="MBX-M-…" autoCapitalize="characters" />
        </label>
        {me.wards.length > 0 && (
          <label className="field">{t('holder')}
            <select value={holder} onChange={(e) => setHolder(e.target.value)}>
              <option value="">{t('you')}</option>
              {me.wards.map((w) => <option key={w.account} value={w.account}>{fullName(w)}</option>)}
            </select>
          </label>
        )}
        {err && <div className="notice warn">{err}</div>}
        <div className="pbuttons">
          <button type="button" className="cta2" onClick={() => { setAdding(false); setErr(''); }}>{t('cancel')}</button>
          <button type="submit" className="cta" disabled={busy || !number.trim()}>{t('link')}</button>
        </div>
      </form>
      )}
      </div>
      </div>
    </section>
  );
}

// ── People ──

function Scopes({ scopes }: { scopes: CompanionScope[] }) {
  const { t } = usePocket();
  return <ul className="pscopes small">{scopes.map((s) => <li key={s}>{t(`scope_${s}` as PocketKey)}</li>)}</ul>;
}

export function PeoplePage() {
  const { t, lang, me, setMe } = usePocket();
  const [kid, setKid] = useState({ firstName: '', lastName: '', birthDate: '' });
  const [pick, setPick] = useState<CompanionScope[]>(['booking_profile', 'passes', 'tickets_cobooked']);
  // Always part of an invitation: the details for booking, and the tickets bought together (the purchaser sees them anyway).
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [addingKid, setAddingKid] = useState(false);
  const [inviting, setInviting] = useState(false);
  // Once the other person accepted or declined (Pocket hears it live), the link is used up: no "Copy" left.
  useEffect(() => {
    const token = link.split('#invite/')[1];
    if (!token) return;
    let gone = false;
    void pocketApi.invitation(token).catch((e) => {
      if (!gone && (e as { status?: number }).status === 404) setLink('');
    });
    return () => {
      gone = true;
    };
  }, [me, link]);
  if (!me) return <p className="muted loading">{t('loading')}</p>;
  const run = (p: Promise<unknown>) => {
    setBusy(true);
    setErr('');
    return p.catch((x) => setErr(errText(x))).finally(() => setBusy(false));
  };
  const addKid = (e: FormEvent) => {
    e.preventDefault();
    void run(pocketApi.addWard(kid).then((v) => {
      setMe(v);
      setKid({ firstName: '', lastName: '', birthDate: '' });
      setAddingKid(false);
    }));
  };
  const makeLink = () => void run(pocketApi.invite(pick).then((r) => {
    setLink(`${location.origin}${location.pathname}#invite/${r.token}`);
    setCopied(false);
  }));
  return (
    <section className="stack">
      <h1>{t('tabPeople')}</h1>
      {err && <div className="notice warn">{err}</div>}

      <div className="pcols">
      <div className="stack-8">
        <h2>{t('children')}</h2>
        <p className="small muted">{t('childNote')}</p>
        {me.wards.map((w) => (
          <div key={w.account} className="card card-pad spread">
            <div className="stack-4"><b>{fullName(w)}</b>{w.birthDate && <span className="xs subtle">{isoDate(w.birthDate)}</span>}</div>
            <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(pocketApi.removeWard(w.account).then(setMe))}>{t('remove')}</button>
          </div>
        ))}
        {!addingKid && <button type="button" className="cta2 popen" onClick={() => setAddingKid(true)}>+ {t('addChild')}</button>}
        {addingKid && (
        <form className="card card-pad" onSubmit={addKid}>
          <b>{t('addChild')}</b>
          <div className="grid2">
            <label className="field">{t('firstName')}<input value={kid.firstName} onChange={(e) => setKid({ ...kid, firstName: e.target.value })} /></label>
            <label className="field">{t('lastName')}<input value={kid.lastName} onChange={(e) => setKid({ ...kid, lastName: e.target.value })} /></label>
            <label className="field span2">{t('birthDate')}<DateText value={kid.birthDate} onChange={(d) => setKid({ ...kid, birthDate: d })} /></label>
          </div>
          <div className="pbuttons">
            <button type="button" className="cta2" onClick={() => setAddingKid(false)}>{t('cancel')}</button>
            <button type="submit" className="cta" disabled={busy || !kid.firstName.trim() || !kid.lastName.trim() || !kid.birthDate}>{t('add')}</button>
          </div>
        </form>
        )}
      </div>

      <div className="stack-8">
        <h2>{t('bookForMe')}</h2>
        {me.given.length === 0 && <p className="muted small">{t('none')}</p>}
        {me.declined.map((x) => <div key={x.at} className="notice small">{t('declinedBy', { name: x.name || '—' })}</div>)}
        {me.given.map((g) => (
          <div key={g.id} className="card card-pad">
            <div className="spread"><b>{g.granteeName ?? '—'}</b><button type="button" className="linkbtn" disabled={busy} onClick={() => void run(pocketApi.revoke(g.id).then(setMe))}>{t('withdraw')}</button></div>
            <Scopes scopes={g.scopes} />
          </div>
        ))}
        {!inviting && !link && <button type="button" className="cta2 popen" onClick={() => setInviting(true)}>+ {t('inviteOpen')}</button>}
        {(inviting || link) && (
        <div className="card card-pad">
          <b>{t('invite')}</b>
          <p className="small muted">{t('inviteHelp')}</p>
          <span className="small">{t('inviteAllows')}</span>
          {SCOPES.map((s) => (
            <label key={s} className="check">
              <input
                type="checkbox"
                checked={pick.includes(s) || FIXED.includes(s)}
                disabled={FIXED.includes(s)}
                onChange={(e) => {
                  setPick(e.target.checked ? [...pick, s] : pick.filter((x) => x !== s));
                  setLink('');
                }}
              />
              <span>{t(`scope_${s}` as PocketKey)}</span>
            </label>
          ))}
          {link ? (
            <div className="stack-8">
              <div className="row plink">
                <input readOnly value={link} onFocus={(e) => e.target.select()} />
                <button type="button" className="cta2 cta-s" onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}>{copied ? t('copied') : t('copy')}</button>
              </div>
              <span className="xs subtle">{t('linkOnce')}</span>
            </div>
          ) : (
            <div className="pbuttons">
              <button type="button" className="cta2" onClick={() => setInviting(false)}>{t('cancel')}</button>
              <button type="button" className="cta" disabled={busy} onClick={makeLink}>{t('createLink')}</button>
            </div>
          )}
        </div>
        )}
      </div>

      <div className="stack-8">
        <h2>{t('iBookFor')}</h2>
        {me.received.length === 0 && <p className="muted small">{t('none')}</p>}
        {me.received.map((g) => (
          <div key={g.id} className="card card-pad">
            <div className="spread"><b>{g.ownerName}</b><button type="button" className="linkbtn" disabled={busy} onClick={() => void run(pocketApi.revoke(g.id).then(setMe))}>{t('giveUp')}</button></div>
            <Scopes scopes={g.scopes} />
          </div>
        ))}
        {me.received.length > 0 && <a className="cta2 wide" href={withLang(SHOP_URL, lang)}>{t('openPlaza')}</a>}
      </div>
      </div>
    </section>
  );
}

/** The permission screen of an invitation link: what the person who invites allows, and what not. */
export function InvitePage({ token, signIn, t, lang }: { token: string; signIn?: string; t: T; lang: string }) {
  const ctx = useContext(PocketCtxOrNull);
  const [inv, setInv] = useState<Invitation | null>(null);
  const [gone, setGone] = useState(false);
  const [done, setDone] = useState<'accepted' | 'declined' | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => void pocketApi.invitation(token).then(setInv).catch(() => setGone(true)), [token]);
  if (gone && !done) return <div className="notice warn">{t('inviteGone')}</div>;
  if (!inv) return <p className="muted loading">{t('loading')}</p>;
  const not = SCOPES.filter((s) => !inv.scopes.includes(s));
  return (
    <section className="stack">
      <div className="stack-4">
        <span className="lbl">{t('invitation')}</span>
        <h1>{t('inviteTitle', { name: inv.ownerName })}</h1>
        <p className="muted">{t('invitedBy', { name: inv.ownerName })}</p>
      </div>
      <div className="card card-pad stack-8">
        <span className="lbl">{t('allowed')}</span>
        <ul className="pscopes yes">{inv.scopes.map((s) => <li key={s}>{t(`scope_${s}` as PocketKey)}</li>)}</ul>
        <span className="lbl">{t('notAllowed')}</span>
        <ul className="pscopes no">
          {not.map((s) => <li key={s}>{t(`scope_${s}` as PocketKey)}</li>)}
          <li>{t('scopeHistory')}</li>
        </ul>
      </div>
      {signIn ? <p className="small muted">{t('invitedSignIn')}</p> : done ? (
        <div className={`notice ${done === 'accepted' ? 'ok' : ''}`}>
          {done === 'accepted' ? t('accepted', { name: inv.ownerName }) : t('declined')}
          {done === 'accepted' && <div><a href={withLang(SHOP_URL, lang)}>{t('openPlaza')}</a></div>}
        </div>
      ) : (
        <>
          {err && <div className="notice warn">{err}</div>}
          <div className="pbuttons">
            <button type="button" className="cta2" disabled={busy} onClick={() => {
              setBusy(true);
              pocketApi.decline(token).then(() => {
                setDone('declined');
                ctx?.reload();
              }).catch((x) => setErr(errText(x))).finally(() => setBusy(false));
            }}>{t('decline')}</button>
            <button type="button" className="cta" disabled={busy} onClick={() => {
              setBusy(true);
              pocketApi.accept(token).then(() => {
                setDone('accepted');
                ctx?.reload();
              }).catch((x) => setErr(errText(x))).finally(() => setBusy(false));
            }}>{t('accept')}</button>
          </div>
        </>
      )}
    </section>
  );
}

// ── Profile and providers ──

export function ProfilePage({ signOut }: { signOut: () => void }) {
  const { t, lang, me, setMe, customer, reload } = usePocket();
  const p = me?.profile;
  const [walk, setWalk] = useState<string>(p?.walkSpeed ?? 'normal');
  const [stepFree, setStepFree] = useState(!!p?.stepFree);
  const [bike, setBike] = useState(!!p?.bike);
  const [places, setPlaces] = useState<SavedPlace[]>(p?.savedPlaces ?? []);
  const [place, setPlace] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [err, setErr] = useState('');
  const [paths, setPaths] = useState('');
  useEffect(() => {
    if (!p) return;
    setWalk(p.walkSpeed ?? 'normal');
    setStepFree(!!p.stepFree);
    setBike(!!p.bike);
    setPlaces(p.savedPlaces ?? []);
  }, [p]);
  useEffect(() => void pocketApi.pathsOptions().then((r) => setPaths(r.o)).catch(() => setPaths('')), [p]);
  if (!me) return <p className="muted loading">{t('loading')}</p>;
  const dirty = () => setState('idle');
  const save = () => {
    setState('busy');
    setErr('');
    pocketApi.profile({ walkSpeed: walk, stepFree, bike, savedPlaces: places })
      .then((r) => {
        setMe({ ...me, profile: r.profile });
        setState('saved');
      })
      .catch((x) => {
        setErr(errText(x));
        setState('idle');
      });
  };
  const toggle = (id: string, on: boolean) => {
    setErr('');
    (on ? pocketApi.disconnect(id) : pocketApi.connect(id)).then((v) => {
      setMe(v);
      reload();
    }).catch((x) => setErr(errText(x)));
  };
  const plan = pathsHref(PATHS_URL, lang, `?plan=1${paths ? `&o=${paths}` : ''}`);
  return (
    <section className="stack">
      <h1>{t('profile')}</h1>
      <div className="pcols">
      <div className="stack">
      <div className="card card-pad">
        <div className="stack-4"><span className="lbl">{t('name')}</span><b>{fullName(me.profile ?? customer)}</b><span className="xs subtle">{t('nameFrom')}</span></div>
        <div className="stack-4">
          <span className="lbl">{t('walkSpeed')}</span>
          <div className="seg">
            {(['slow', 'normal', 'fast'] as const).map((w) => (
              <button key={w} type="button" aria-pressed={walk === w} onClick={() => { setWalk(w); dirty(); }}>{t(`walk_${w}`)}</button>
            ))}
          </div>
        </div>
        <label className="check"><input type="checkbox" checked={stepFree} onChange={(e) => { setStepFree(e.target.checked); dirty(); }} /><span>{t('stepFree')}</span></label>
        <label className="check"><input type="checkbox" checked={bike} onChange={(e) => { setBike(e.target.checked); dirty(); }} /><span>{t('bike')}</span></label>
        <div className="stack-8">
          <span className="lbl">{t('savedPlaces')}</span>
          {places.map((x, i) => (
            <div key={`${x.name}${i}`} className="spread small"><span>{x.name}</span><button type="button" className="linkbtn" onClick={() => { setPlaces(places.filter((_, j) => j !== i)); dirty(); }}>{t('remove')}</button></div>
          ))}
          <div className="row plink">
            <input value={place} placeholder={t('placeName')} onChange={(e) => setPlace(e.target.value)} />
            <button type="button" className="cta2 cta-s" disabled={!place.trim()} onClick={() => { setPlaces([...places, { name: place.trim() }]); setPlace(''); dirty(); }}>{t('add')}</button>
          </div>
        </div>
        {err && <div className="notice warn">{err}</div>}
        <button type="button" className="cta wide" disabled={state === 'busy'} onClick={save}>{state === 'saved' ? t('saved') : t('savePrefs')}</button>
      </div>

      <div className="card card-pad">
        <h2>{t('planTrip')}</h2>
        <p className="small muted">{t('planTripHelp')}</p>
        <a className="cta2 wide" href={plan}>{t('planTrip')}</a>
      </div>
      </div>

      <div className="stack-8">
        <h2>{t('providers')}</h2>
        <p className="small muted">{t('providerHelp')}</p>
        {me.perrons.map((x) => (
          <div key={x.id} className="card card-pad spread">
            <div className="stack-4"><b>{providerName(x.name, lang)}</b>{x.kind === 'marketplace' && <span className="xs subtle">{t('marketplaceNote')}</span>}{x.connected && <span className="chip ok">{t('connected')}</span>}</div>
            <button type="button" className={x.connected ? 'linkbtn' : 'cta cta-s'} onClick={() => toggle(x.id, x.connected)}>{x.connected ? t('disconnect') : t('connect')}</button>
          </div>
        ))}
      </div>
      </div>

      <a className="cta2 wide" href={withLang(SHOP_URL, lang)}>{t('openPlaza')}</a>
      <button type="button" className="linkbtn" onClick={signOut}>{t('signOut')}</button>
    </section>
  );
}
