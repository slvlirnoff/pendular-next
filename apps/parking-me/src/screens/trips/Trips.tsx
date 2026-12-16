/**
 * F6, E8 Trip for work and E9 My vehicle booking. The search answer reads like Paths (panel over the
 * map, connection rows with line badges and prices), with the travel policy's verdict on each way to
 * go, and the question "could this be a video call?" with what it saves.
 *
 *   #trips                         search, my bookings, my trips
 *   #trips/<tripId>                options and connections
 *   #trips/<tripId>/train/<pathsTripId>   the train detail, the way back, "I'll take the train"
 *   #trips/<tripId>/car[/<categoryId>]    book a pool car or e-bike
 *   #trips/booking/<bookingId>     my vehicle booking: keys, check-out, return, damage, extend, cancel
 */
import { useEffect, useMemo, useState } from 'react';
import type { FleetBookingView, PlaceHit, TripConnection, TripView } from '@pareto/parking/contract';
import type { CarReason, TripOption, VerdictLevel } from '@pareto/parking';
import { href, Show, Tabs, useApi, useI18n, useRoute, DateField, TimeField } from '@pareto/parking-ui';
import { to, useScreenPath } from '../../lib/nav.js';
import { Claims } from '../Claims.js';
import { useModules } from '../../lib/modules.js';
import { fmtDay, useAct } from '../../lib/ui.js';
import { chf, clock, Crowd, dur, LegChain, LineBadge, ModeIcon, useTr } from '../../lib/travel.js';
import { TripMap } from './TripMap.js';
import { useWide } from '../../lib/layout.js';
import { BookingScreen } from './Booking.js';

const go = (...p: string[]) => {
  location.hash = href(...p);
};

/**
 * N11 Work trips: Plan (search), My trips (with pool car bookings), Claims (badge for trips to
 * claim). #trips, #trips/mine, #trips/claims; a trip or a booking opens below them.
 */
export function TripsTab() {
  const { t } = useI18n();
  const [, a, b, c] = useScreenPath();
  const home = useRoute('GET /api/me/home', { query: { days: 2 } });
  const mods = useModules();
  const toClaim = home.state === 'ok' ? (home.data.tripsToClaim ?? 0) : 0;
  const wide = useWide();
  if (a && a !== 'mine' && a !== 'claims') return <TripsScreen a={a} b={b} c={c} />;
  // Travel expense switched off: no Claims tab, its address shows Plan.
  const view = a === 'claims' && !mods.travelExpense ? 'plan' : (a ?? 'plan');
  return (
    <>
      <header className="me-head">
        <h1>{t('m.tab.trips')}</h1>
      </header>
      <Tabs
        label={t('m.tab.trips')}
        value={view}
        stretch={!wide}
        items={[
          { id: 'plan', label: t('m.wt.plan'), href: to.trips() },
          { id: 'mine', label: t('m.wt.mine'), href: to.myTrips() },
          ...(mods.travelExpense ? [{ id: 'claims', label: t('m.wt.claims'), href: to.claims(), badge: toClaim }] : []),
        ]}
      />
      {view === 'claims' ? (
        <Claims key={c ?? ''} addFor={b === 'add' ? c : undefined} />
      ) : view === 'mine' ? (
        <>
          <MyBookingsList />
          <MyTripsList />
        </>
      ) : (
        <SearchForm />
      )}
    </>
  );
}

function TripsScreen({ a, b, c }: { a: string; b?: string; c?: string }) {
  if (a === 'booking' && b) return <BookingScreen id={b} />;
  if (b === 'train' && c) return <TrainDetail tripId={a} pathsId={c} />;
  if (b === 'car') return <PoolCar tripId={a} categoryId={c ?? null} />;
  return <TripResults tripId={a} />;
}

// ---------------------------------------------------------------------------------------------
// #trips: search, bookings, trips
// ---------------------------------------------------------------------------------------------

/** The next working day after the demo's today. */
function nextDay(now: string | null): string {
  const d = new Date(`${(now ?? new Date().toISOString()).slice(0, 10)}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

/** The pictogram of a hit, as Paths draws its place list. */
function hitIcon(h: PlaceHit): string {
  if (h.place) return 'location-pin-small';
  const a = h.address!;
  if (a.kind === 'stop') {
    const m = a.modes ?? [];
    if (!m.length || m.includes('rail')) return 'train-station-small';
    if (m.includes('bus')) return 'bus-small';
    if (m.includes('tram')) return 'tram-small';
    if (m.includes('boat')) return 'boat-profile-small';
    return 'train-station-small';
  }
  return a.kind === 'place' ? 'location-pin-small' : 'house-small';
}

/**
 * Destination: company places and mine first, then stops, addresses and places from Paths (MOTIS)
 * as you type, in the Paths look (pictogram, name, the line under it). Arrows and Enter pick.
 */
/** Also used by the work requests (JM task 2): a new place's address, a taxi's pick-up and destination (`label`, `listId`). */
export function PlaceField({ value, onPick, near, label: fieldLabel, listId = 'tr-hits' }: { value: PlaceHit | null; onPick(h: PlaceHit | null): void; near?: { lat: number; lon: number } | null; label?: string; listId?: string }) {
  const { t, lang } = useI18n();
  const { client } = useApi();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    let live = true;
    setAsked(false);
    const timer = setTimeout(() => {
      client.call('GET /api/places', { query: { ...(q ? { q } : {}), ...(near ? { near: `${near.lat},${near.lon}` } : {}), lang } }).then(
        (h) => {
          if (!live) return;
          setHits(h);
          setActive(0);
          setAsked(true);
        },
        () => live && (setHits([]), setAsked(true)),
      );
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, q, lang, near?.lat, near?.lon]);
  const label = (h: PlaceHit) => (h.place ? `${h.place.name}, ${h.place.town}` : (h.address?.label ?? ''));
  const name = (h: PlaceHit) => (h.place ? h.place.name : h.address!.kind === 'address' ? h.address!.label.split(',')[0]! : h.address!.label);
  const detail = (h: PlaceHit) =>
    h.place
      ? [h.place.owner === 'company' ? t('m.pl.company') : t('m.pl.mine'), h.place.address.includes(h.place.town) ? h.place.address : `${h.place.address}, ${h.place.town}`].join(' · ')
      : [t(h.address!.kind === 'stop' ? 'm.pl.stop' : h.address!.kind === 'place' ? 'm.pl.place' : 'm.pl.address'), h.address!.detail ?? h.address!.town].filter(Boolean).join(' · ');
  const choose = (h: PlaceHit) => {
    onPick(h);
    setOpen(false);
  };
  const shown = open && !value;
  return (
    <div className="tr-place">
      <input
        className="tr-input"
        type="search"
        role="combobox"
        aria-expanded={shown && hits.length > 0}
        aria-controls={listId}
        aria-activedescendant={shown && hits[active] ? `${listId}-${active}` : undefined}
        aria-label={fieldLabel ?? t('m.tr.to')}
        placeholder={fieldLabel ? '' : t('m.tr.toPh')}
        autoComplete="off"
        value={value ? label(value) : q}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          onPick(null);
          setQ(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => (hits.length ? Math.min(a + 1, hits.length - 1) : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && shown && hits[active]) {
            e.preventDefault();
            choose(hits[active]!);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {shown && (hits.length || (asked && q.trim().length >= 2)) ? (
        <ul className="tr-hits" id={listId} role="listbox" aria-label={fieldLabel ?? t('m.tr.to')}>
          {hits.length === 0 ? <li className="tr-hit-none">{t('m.pl.none')}</li> : null}
          {hits.map((h, i) => (
            <li
              key={h.place?.id ?? `a${i}-${h.address?.location.lat},${h.address?.location.lon}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`tr-hit${i === active ? ' on' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(h);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <img src={`${import.meta.env.BASE_URL}icons/sbb/${hitIcon(h)}.svg`} alt="" width={20} height={20} />
              <span>
                <b>{name(h)}</b>
                <small className="pd-k">{detail(h)}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SearchForm() {
  const { t } = useI18n();
  const { demoNow, deskView } = useApi();
  // A3: in the desk view the API runs the search without keeping it, so the answer is shown here.
  const [tried, setTried] = useState<TripView | null>(null);
  const { busy, error, run } = useAct();
  const [to, setTo] = useState<PlaceHit | null>(null);
  const [from, setFrom] = useState<'site' | 'home'>('site');
  const [date, setDate] = useState(() => nextDay(demoNow ?? null));
  const [arriveBy, setArriveBy] = useState('10:00');
  const [back, setBack] = useState(true);
  const [returnAt, setReturnAt] = useState('15:30');
  const [purpose, setPurpose] = useState('');
  const submit = () =>
    void run(async (c) => {
      if (!to) throw new Error(t('m.tr.pickPlace'));
      const target = to.place ? { placeId: to.place.id } : { label: to.address!.label, location: to.address!.location };
      const v = await c.call('POST /api/me/trips/search', { body: { to: target, from: { kind: from }, date, arriveBy, returnAt: back ? returnAt : null, ...(purpose.trim() ? { purpose: purpose.trim() } : {}) } });
      if (deskView) setTried(v);
      else go('trips', v.trip.id);
    });
  return (
    <>
      <section className="pd-card tr-form" aria-labelledby="tr-search">
        <h2 id="tr-search">{t('m.tr.search')}</h2>
        <label className="tr-field">
          <span>{t('m.tr.to')}</span>
          <PlaceField value={to} onPick={setTo} />
        </label>
        <div className="tr-two">
          <label className="tr-field">
            <span>{t('m.tr.from')}</span>
            <select className="tr-input" value={from} onChange={(e) => setFrom(e.target.value as 'site' | 'home')}>
              <option value="site">{t('m.tr.fromSite')}</option>
              <option value="home">{t('m.tr.fromHome')}</option>
            </select>
          </label>
          <label className="tr-field">
            <span>{t('m.tr.date')}</span>
            <DateField className="tr-input" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <div className="tr-two">
          <label className="tr-field">
            <span>{t('m.tr.arriveBy')}</span>
            <TimeField className="tr-input" value={arriveBy} onChange={(e) => setArriveBy(e.target.value)} />
          </label>
          <label className="tr-field">
            <span>
              <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /> {t('m.tr.leaveAt')}
            </span>
            <TimeField className="tr-input" value={returnAt} disabled={!back} onChange={(e) => setReturnAt(e.target.value)} />
          </label>
        </div>
        <label className="tr-field">
          <span>{t('m.tr.purpose')}</span>
          <input className="tr-input" value={purpose} placeholder={t('m.tr.purposePh')} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        {error ? <p className="pd-error" role="alert">{error}</p> : null}
        <button type="button" className="pd-btn pri tr-wide" disabled={busy || !to} onClick={submit}>
          {busy ? t('m.tr.searching') : t('m.tr.searchBtn')}
        </button>
      </section>
      {tried ? <Results key={tried.trip.id} v={tried} /> : null}
    </>
  );
}

function MyBookingsList() {
  const { t, lang } = useI18n();
  const tr = useTr();
  const res = useRoute('GET /api/me/fleet-bookings', {});
  if (res.state !== 'ok' || !res.data.bookings.length) return null;
  return (
    <section aria-labelledby="tr-bk">
      <h2 id="tr-bk" className="tr-h2">{t('m.tr.myBookings')}</h2>
      <div className="me-list">
        {res.data.bookings.map((b) => (
          <a key={b.booking.id} className="pd-card tr-bookrow" href={href('trips', 'booking', b.booking.id)}>
            <ModeIcon mode={b.vehicle.kind === 'ebike' || b.vehicle.kind === 'cargoBike' ? 'ebike' : 'car'} size={22} />
            <span>
              <b>{b.vehicle.name}</b> · {fmtDay(b.booking.from.slice(0, 10), lang)} {clock(b.booking.from)}–{clock(b.booking.to)}
              <span className="pd-k tr-block">
                {b.trip ? `${b.trip.toLabel} · ` : ''}
                {tr(b.whereText)}
              </span>
            </span>
            <span className={`pd-pill tr-st ${b.booking.status}`}>{t(`m.tr.bst.${b.booking.status}`)}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

function MyTripsList() {
  const { t, lang } = useI18n();
  const tr = useTr();
  const res = useRoute('GET /api/me/trips', {});
  if (res.state !== 'ok') return null;
  const { upcoming, past } = res.data;
  const rows = (list: typeof upcoming) => (
    <div className="me-list">
      {list.map((r) => (
        <a key={r.trip.id} className="pd-card tr-triprow" href={r.claimable || r.trip.recordedAfter ? to.claims() : href('trips', r.trip.id)}>
          <span>
            <b>{r.toLabel}</b>
            <span className="pd-k tr-block">
              {fmtDay(r.trip.date, lang)}
              {r.mode ? ` · ${t(`travel.mode.${r.mode}`, { name: '', category: '' })}` : ''}
            </span>
          </span>
          <span className={`tr-line${r.claimable ? ' claim' : ''}`}>{tr(r.line)}</span>
        </a>
      ))}
    </div>
  );
  return (
    <>
      {upcoming.length ? (
        <section aria-labelledby="tr-up">
          <h2 id="tr-up" className="tr-h2">{t('m.tr.upcoming')}</h2>
          {rows(upcoming)}
        </section>
      ) : null}
      {past.length ? (
        <section aria-labelledby="tr-past">
          <h2 id="tr-past" className="tr-h2">{t('m.tr.past')}</h2>
          {rows(past.slice(0, 8))}
        </section>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// #trips/<id>: options and connections over the map
// ---------------------------------------------------------------------------------------------

const PILL: Record<VerdictLevel, string> = { pick: 'pick', allowed: 'ok', reason: 'warn', approval: 'warn', notRefunded: 'muted', notOffered: 'muted' };

/** Without travel expense, only pool vehicles keep a verdict (and anything not offered says so). */
export function useShowsVerdict() {
  const mods = useModules();
  return (o: TripOption) => mods.travelExpense || o.mode === 'fleetCar' || o.mode === 'fleetBike' || o.verdict.level === 'notOffered';
}

export function VerdictPill({ o }: { o: TripOption }) {
  const { t } = useI18n();
  const tr = useTr();
  const shows = useShowsVerdict();
  if (!shows(o)) return null;
  const short = o.verdict.level === 'pick' ? t('m.tr.v.pick') : o.verdict.level === 'reason' ? t('m.tr.v.reason') : o.verdict.level === 'approval' ? t('m.tr.v.approval') : o.verdict.level === 'notRefunded' ? t('m.tr.v.notRefunded') : o.verdict.level === 'notOffered' ? t('m.tr.v.notOffered') : t('m.tr.v.allowed');
  return (
    <span className={`pd-pill tr-v ${PILL[o.verdict.level]}`} title={tr(o.verdict.text)}>
      {short}
    </span>
  );
}

const ICON: Record<TripOption['mode'], string> = { pt: 'rail', fleetCar: 'car', ownCar: 'car', fleetBike: 'ebike', partner: 'car', video: 'walk' };

function OptionCard({ o, on, onClick }: { o: TripOption; on: boolean; onClick(): void }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  return (
    <button type="button" className={`tr-opt${on ? ' on' : ''}${o.verdict.level === 'notOffered' ? ' off' : ''}`} aria-pressed={on} onClick={onClick}>
      <span className="tr-opt-name">
        {o.mode === 'video' ? <VideoIcon /> : <ModeIcon mode={ICON[o.mode]} size={14} />} {tr(o.label)}
      </span>
      <b>{o.mode === 'video' ? '0 min' : dur(o.durationMin)}</b>
      {/* F10 (V4): car sharing is priced in the partner's app; CHF 0.00 read as free. */}
      <span className="pd-k">{o.mode === 'partner' ? t('m.tr.priceInApp') : chf(o.costChf, lang)}</span>
      <VerdictPill o={o} />
    </button>
  );
}

function VideoIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="M16 10l6-3v10l-6-3z" />
    </svg>
  );
}

function TripHead({ v }: { v: TripView }) {
  const { t, lang } = useI18n();
  const tr = v.trip;
  return (
    <div className="pd-card tr-head">
      <div className="tr-head-top">
        {/* Layout round 2 (M8): the trip page's title is the trip itself. */}
        <h1 className="tr-title">
          {tr.from.label} → {tr.to.label}
        </h1>
        <span className="pd-pill tr-cc">{tr.costCentre}</span>
      </div>
      <span className="pd-k">
        {tr.time.departAt ? t('m.tr.leave', { day: fmtDay(tr.date, lang), time: tr.time.departAt }) : t('m.tr.arrive', { day: fmtDay(tr.date, lang), time: tr.time.arriveBy ?? '' })}
        {tr.returnAt ? ` · ${t('m.tr.back', { time: tr.returnAt })}` : ` · ${t('m.tr.oneWay')}`}
      </span>
    </div>
  );
}

function TripResults({ tripId }: { tripId: string }) {
  const res = useRoute('GET /api/me/trips/:id', { params: { id: tripId } });
  return <Show res={res}>{(v) => <Results v={v} />}</Show>;
}

function Results({ v }: { v: TripView }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const options = v.options;
  const chosen = v.trip.chosen?.optionId;
  const first = options.find((o) => o.id === chosen) ?? options.find((o) => o.verdict.level === 'pick') ?? options[0];
  const [sel, setSel] = useState(first?.id ?? 'pt');
  const o = options.find((x) => x.id === sel) ?? first;
  const pick = v.pt?.out.find((c) => c.policyPick) ?? v.pt?.out[0];
  const [hover, setHover] = useState<string | null>(null);
  const shown = v.pt?.out.find((c) => c.trip.id === hover)?.trip ?? (o?.mode === 'pt' ? pick?.trip : null) ?? null;
  const video = options.find((x) => x.mode === 'video');
  const ptOpt = options.find((x) => x.mode === 'pt');
  const policyOn = useModules().travelExpense;
  const ends = { from: { ...v.trip.from.location, label: v.trip.from.label }, to: { ...v.trip.to.location, label: v.trip.to.label } };
  return (
    <div className="tr-over">
      <a className="tr-back" href={href('trips')}>
        ← {t('m.tr.title')}
      </a>
      <TripMap from={ends.from} to={ends.to} trip={shown} />
      <div className="tr-panel">
        <TripHead v={v} />
        <Planned v={v} />
        <div className="me-row me-scroll tr-opts" role="group" aria-label={t('m.tr.ways')}>
          {options
            .filter((x) => x.mode !== 'video')
            .map((x) => (
              // Feedback 10 Dec: every card does the same thing: it opens its way to go below.
              <OptionCard key={x.id} o={x} on={x.id === o?.id} onClick={() => setSel(x.id)} />
            ))}
        </div>
        {/* Feedback 10 Dec: the video call question high on the page, before the details. */}
        {video ? <VideoCard v={v} video={video} base={ptOpt?.verdict.level === 'pick' ? ptOpt : options.find((x) => x.verdict.level === 'pick')} /> : null}
        {o ? <ModeDetail key={o.id} v={v} o={o} onHover={setHover} /> : null}
        <p className="pd-k">
          {tr(v.basisText)} {policyOn ? tr(v.policyText) : null}
        </p>
        {(v.hints ?? []).map((h) => (
          <p key={h.key} className="pd-k tr-hint">
            {tr(h)}
          </p>
        ))}
        {/* An estimate already says so in its hint above. */}
        {v.source === 'estimate' ? null : <p className="pd-k tr-credit">{t('m.tr.credit')}</p>}
      </div>
    </div>
  );
  void lang;
}

/** The trip is planned: what was chosen, and cancel. */
function Planned({ v }: { v: TripView }) {
  const { t } = useI18n();
  const mods = useModules();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const tr = useTr();
  const { busy, error, run } = useAct();
  const [sure, setSure] = useState(false);
  const c = v.trip.chosen;
  if (!c || v.trip.status === 'draft') return null;
  const o = v.options.find((x) => x.id === c.optionId);
  return (
    <div className={`pd-card tr-planned ${v.trip.status}`} role="status">
      <b>{v.trip.status === 'cancelled' ? t('m.tr.cancelled') : v.trip.approval === 'pending' ? t('m.tr.waitingDesk') : v.trip.approval === 'refused' ? t('m.tr.refused') : t('m.tr.planned', { mode: o ? tr(o.label) : c.mode })}</b>
      {v.trip.fleetBookingId ? (
        <a href={href('trips', 'booking', v.trip.fleetBookingId)} className="tr-block">
          {t('m.tr.openBooking')}
        </a>
      ) : null}
      {/* J2 (Cyprien 10 Dec): a trip takes several claims; any cost is added from the trip itself. */}
      {mods.travelExpense && v.trip.status !== 'cancelled' && v.trip.approval !== 'refused' && v.trip.approval !== 'pending' && v.trip.date <= today ? (
        <a href={to.addCost(v.trip.id)} className="tr-block">
          {t('m.cl.addCostTrip')}
        </a>
      ) : null}
      {v.trip.status === 'planned' ? (
        sure ? (
          <span className="me-row">
            <button type="button" className="pd-btn" disabled={busy} onClick={() => void run((cl) => cl.call('DELETE /api/me/trips/:id', { params: { id: v.trip.id } }))}>
              {t('m.tr.cancelYes')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setSure(false)}>
              {t('m.tr.keep')}
            </button>
          </span>
        ) : (
          <button type="button" className="me-linkbtn" onClick={() => setSure(true)}>
            {t('m.tr.cancelTrip')}
          </button>
        )
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
    </div>
  );
}

function Connections({ v, rows, onHover }: { v: TripView; rows: TripConnection[]; onHover(id: string | null): void }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  // Feedback 10 Dec: no row stands out as "the policy's"; the one taken says so once chosen.
  const chosenOut = v.trip.chosen?.mode === 'pt' && v.trip.status !== 'cancelled' && v.trip.status !== 'draft' ? v.trip.chosen.ptTripIds?.out : undefined;
  return (
    <section className="pd-card tr-conns" aria-labelledby="tr-going">
      <div className="tr-conns-head" id="tr-going">
        <b>{v.trip.time.departAt ? t('m.tr.goingLeave', { time: v.trip.time.departAt }) : t('m.tr.going', { time: v.trip.time.arriveBy ?? '' })}</b>
      </div>
      <ol className="tr-rows">
        {rows.map((c) => {
          const first = c.trip.legs.find((l) => l.line);
          return (
            <li key={c.trip.id}>
              <a className={`tr-row${chosenOut === c.trip.id ? ' pick' : ''}`} href={href('trips', v.trip.id, 'train', c.trip.id)} onMouseEnter={() => onHover(c.trip.id)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(c.trip.id)}>
                <span className="tr-row-top">
                  <b className="tr-span">
                    {clock(c.trip.departure)} → {clock(c.trip.arrival)}
                  </b>
                  <span className="pd-k">
                    {dur(c.trip.durationMin)} · {c.trip.changes === 0 ? t('m.tr.direct') : t(c.trip.changes === 1 ? 'm.trip.change' : 'm.trip.changes', { n: c.trip.changes })}
                  </span>
                </span>
                <span className="tr-row-mid">
                  <LegChain trip={c.trip} />
                  <Crowd trip={c.trip} />
                  <b className="tr-price">{chf(c.priceChf, lang)}</b>
                </span>
                <span className="pd-k tr-row-foot">
                  {first ? t('m.tr.fromStop', { stop: first.from.name }) : ''}
                  {first?.from.platform ? `, ${t('m.leg.platform', { p: first.from.platform })}` : ''}
                  {c.coveredText ? ` · ${tr(c.coveredText)}` : ''}
                  {chosenOut === c.trip.id ? <span className="pd-pill tr-v pick">{t('m.pl.chosen')}</span> : null}
                </span>
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function VideoCard({ v, video, base }: { v: TripView; video: TripOption; base: TripOption | undefined }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const { busy, error, run } = useAct();
  const [done, setDone] = useState<string | null>(null);
  const s = video.saves;
  const held = v.trip.chosen?.mode === 'video';
  return (
    <section className="pd-card tr-video" aria-labelledby="tr-video-h">
      <VideoIcon />
      <div>
        <b id="tr-video-h">{held ? t('m.tr.videoHeld') : t('m.tr.videoQ')}</b>
        {s ? <div className="pd-k">{t('m.tr.videoSaves', { time: dur(s.minutes), mode: base ? tr(base.label) : '', chf: chf(s.chf, lang), kg: s.co2Kg })}</div> : null}
        {done ? <div className="me-ok">{done}</div> : null}
        {error ? <div className="pd-error">{error}</div> : null}
      </div>
      {!held && v.trip.status !== 'cancelled' ? (
        <button type="button" className="pd-btn" disabled={busy} onClick={() => void run(async (c) => setDone(tr((await c.call('POST /api/me/trips/:id/choose', { params: { id: v.trip.id }, body: { optionId: video.id } })).done)))}>
          {t('m.tr.videoBtn')}
        </button>
      ) : null}
    </section>
  );
}

/**
 * Feedback 10 Dec: one detail for every way to go, the same shape: what it takes (time, km, cost,
 * CO2), the policy's word, then one action. Train: the connections (a row opens it, "take the
 * train" is there); pool car or e-bike: book it; own car: use it or ask the desk; car sharing: its app.
 */
function ModeDetail({ v, o, onHover }: { v: TripView; o: TripOption; onHover(id: string | null): void }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const { busy, error, run } = useAct();
  const [done, setDone] = useState<string | null>(null);
  const shows = useShowsVerdict();
  const off = o.verdict.level === 'notOffered';
  const fleet = o.mode === 'fleetCar' || o.mode === 'fleetBike';
  const choose = () => void run(async (c) => setDone(tr((await c.call('POST /api/me/trips/:id/choose', { params: { id: v.trip.id }, body: { optionId: o.id } })).done)));
  const held = v.trip.chosen?.optionId === o.id && v.trip.status !== 'cancelled' && v.trip.status !== 'draft';
  const action = off || held || v.trip.status === 'cancelled' ? null : fleet ? (
    o.free === 0 ? (
      <button type="button" className="pd-btn pri tr-wide" disabled>
        {o.mode === 'fleetBike' ? t('m.pl.bookBike') : t('m.pl.bookPool')}
      </button>
    ) : (
      <a className="pd-btn pri tr-wide" href={href('trips', v.trip.id, 'car', o.categoryId ?? '')}>
        {o.mode === 'fleetBike' ? t('m.pl.bookBike') : t('m.pl.bookPool')}
      </a>
    )
  ) : o.mode === 'ownCar' ? (
    <button type="button" className="pd-btn pri tr-wide" disabled={busy} onClick={choose}>
      {o.verdict.level === 'approval' ? t('m.pl.askCar') : t('m.pl.useCar')}
    </button>
  ) : o.mode === 'partner' ? (
    <>
      {o.link ? (
        <a className="pd-btn tr-wide" href={o.link} target="_blank" rel="noreferrer">
          {t('m.tr.openPartner')}
        </a>
      ) : null}
      <button type="button" className="pd-btn pri tr-wide" disabled={busy} onClick={choose}>
        {o.verdict.level === 'approval' ? t('m.tr.askDesk') : t('m.pl.usePartner')}
      </button>
    </>
  ) : null;
  const facts = [o.mode === 'pt' ? null : dur(o.durationMin), o.km ? `${o.km} km` : null, o.mode === 'partner' ? t('m.tr.priceInApp') : o.costChf ? chf(o.costChf, lang) : null, o.costBasis ? tr(o.costBasis) : null, `${o.co2Kg} kg CO2e`].filter(Boolean);
  return (
    <>
      <section className="pd-card tr-detail" aria-label={tr(o.label)}>
        <div className="tr-detail-top">
          <b>
            <ModeIcon mode={ICON[o.mode]} size={16} /> {tr(o.label)}
          </b>
          <VerdictPill o={o} />
        </div>
        <span className="pd-k">{facts.join(' · ')}</span>
        {shows(o) ? <span className="pd-k">{tr(o.verdict.text)}</span> : null}
        {fleet && !off ? <span className="pd-k">{o.free ? t('m.pl.free', { n: o.free }) : t('m.pl.noneFree')}</span> : null}
        {action}
        {done ? <p className="me-ok" role="status">{done}</p> : null}
        {error ? <p className="pd-error">{error}</p> : null}
      </section>
      {o.mode === 'pt' && v.pt ? <Connections v={v} rows={v.pt.out} onHover={onHover} /> : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// #trips/<id>/train/<pathsId>: the train detail
// ---------------------------------------------------------------------------------------------

function TrainDetail({ tripId, pathsId }: { tripId: string; pathsId: string }) {
  const res = useRoute('GET /api/me/trips/:id', { params: { id: tripId } });
  return <Show res={res}>{(v) => <Train v={v} pathsId={pathsId} />}</Show>;
}

function Train({ v, pathsId }: { v: TripView; pathsId: string }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const { busy, error, run } = useAct();
  const [done, setDone] = useState<string | null>(null);
  const c = v.pt?.out.find((x) => x.trip.id === pathsId);
  const backs = v.pt?.back ?? [];
  const [backId, setBackId] = useState(() => backs.find((b) => b.policyPick)?.trip.id ?? backs[0]?.trip.id ?? '');
  const back = backs.find((b) => b.trip.id === backId);
  const opt = v.options.find((o) => o.mode === 'pt');
  if (!c || !opt) return <p className="pd-k">{t('m.tr.gone')}</p>;
  const trip = c.trip;
  const last = trip.legs[trip.legs.length - 1]!;
  return (
    <div className="tr-over">
      <a className="tr-back" href={href('trips', v.trip.id)}>
        ← {t('m.tr.connections')}
      </a>
      <TripMap from={{ ...v.trip.from.location, label: v.trip.from.label }} to={{ ...v.trip.to.location, label: v.trip.to.label }} trip={trip} height={170} />
      <div className="tr-panel">
        <header>
          <h1 className="tr-span">
            {clock(trip.departure)} → {clock(trip.arrival)}
          </h1>
          <span className="pd-k">
            {fmtDay(v.trip.date, lang)} · {dur(trip.durationMin)} · {trip.changes === 0 ? t('m.tr.direct') : t(trip.changes === 1 ? 'm.trip.change' : 'm.trip.changes', { n: trip.changes })}
          </span>
          <div>
            <LegChain trip={trip} />
          </div>
        </header>
        <div className="pd-card tr-pricecard">
          <div className="tr-head-top">
            <b>{t('m.tr.eachWay', { chf: chf(c.priceChf, lang) })}</b>
          </div>
          <span className="pd-k">
            {tr(opt.costBasis ?? opt.reference?.basisText)}
            {c.coveredText ? `. ${tr(c.coveredText)}.` : ''}
          </span>
        </div>
        <ol className="pd-card me-legs tr-legs">
          {trip.legs.map((l, i) => (
            <li key={i} className={`me-leg ${l.line ? 'transit' : 'street'}${l.mode === 'rail' ? ' rail' : ''}`}>
              <span className="me-leg-time">{clock(l.departure)}</span>
              <span className="me-leg-line" aria-hidden="true" />
              <div>
                <div className="me-leg-title">
                  {i === 0 ? v.trip.from.label : l.from.name}
                  {l.from.platform ? `, ${t('m.leg.platform', { p: l.from.platform })}` : ''}
                </div>
                <div className="pd-k">
                  {l.line ? <LineBadge name={l.line.name} {...(l.line.category ? { category: l.line.category } : {})} mode={l.mode} /> : null} {l.line ? t('m.tr.towards', { to: l.to.name }) : t('m.tr.walk', { min: l.durationMin, m: Math.round(l.distanceM / 10) * 10 })}
                  {l.line ? ` · ${l.durationMin} min` : ''}
                </div>
              </div>
            </li>
          ))}
          <li className="me-leg end">
            <span className="me-leg-time">{clock(last.arrival)}</span>
            <span className="me-leg-line" aria-hidden="true" />
            <div>
              <div className="me-leg-title">{v.trip.to.label}</div>
              {c.earlyMin !== undefined ? <div className="pd-k">{t('m.tr.early', { n: c.earlyMin })}</div> : null}
            </div>
          </li>
        </ol>
        {/* Feedback 10 Dec: the way back is chosen in a connection list like the way there. */}
        {v.trip.returnAt ? (
          <section className="pd-card tr-conns" aria-labelledby="tr-backh">
            <div className="tr-conns-head" id="tr-backh">
              <b>{t('m.pl.back', { time: v.trip.returnAt })}</b>
            </div>
            {backs.length ? (
              <ol className="tr-rows" role="radiogroup" aria-labelledby="tr-backh">
                {backs.map((b) => {
                  const firstRide = b.trip.legs.find((l) => l.line);
                  const on = b.trip.id === backId;
                  return (
                    <li key={b.trip.id}>
                      <button type="button" role="radio" aria-checked={on} className={`tr-row${on ? ' on' : ''}`} onClick={() => setBackId(b.trip.id)}>
                        <span className="tr-row-top">
                          <b className="tr-span">
                            {clock(b.trip.departure)} → {clock(b.trip.arrival)}
                          </b>
                          <span className="pd-k">
                            {dur(b.trip.durationMin)} · {b.trip.changes === 0 ? t('m.tr.direct') : t(b.trip.changes === 1 ? 'm.trip.change' : 'm.trip.changes', { n: b.trip.changes })}
                          </span>
                        </span>
                        <span className="tr-row-mid">
                          <LegChain trip={b.trip} />
                          <Crowd trip={b.trip} />
                          <b className="tr-price">{chf(b.priceChf, lang)}</b>
                        </span>
                        <span className="pd-k tr-row-foot">
                          {firstRide ? t('m.tr.fromStop', { stop: firstRide.from.name }) : ''}
                          {firstRide?.from.platform ? `, ${t('m.leg.platform', { p: firstRide.from.platform })}` : ''}
                          {b.coveredText ? ` · ${tr(b.coveredText)}` : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="pd-k" style={{ padding: '0 14px 10px' }}>{t('m.pl.noBack', { time: v.trip.returnAt })}</p>
            )}
          </section>
        ) : null}
        {done ? (
          <p className="me-ok" role="status">
            {done}
          </p>
        ) : (
          <button type="button" className="pd-btn pri tr-wide" disabled={busy || v.trip.status === 'cancelled'} onClick={() => void run(async (cl) => setDone(tr((await cl.call('POST /api/me/trips/:id/choose', { params: { id: v.trip.id }, body: { optionId: opt.id, ptTripIds: { out: trip.id, ...(back ? { back: back.trip.id } : {}) } } })).done)))}>
            {t('m.tr.takeTrain')}
          </button>
        )}
        {error ? <p className="pd-error">{error}</p> : null}
        {/* The refund is the policy's reference for the whole trip (what the claim checks), not the connections' sum. */}
        <p className="pd-k tr-center">{t(v.trip.returnAt != null ? 'm.pl.noteReturn' : 'm.pl.noteOne', { chf: chf(opt.costChf, lang) })}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// #trips/<id>/car: book a pool car or e-bike
// ---------------------------------------------------------------------------------------------

function PoolCar({ tripId, categoryId }: { tripId: string; categoryId: string | null }) {
  const res = useRoute('GET /api/me/trips/:id/fleet', { params: { id: tripId }, query: categoryId ? { categoryId } : {} });
  const trip = useRoute('GET /api/me/trips/:id', { params: { id: tripId } });
  return <Show res={res}>{(f) => <PoolCarForm f={f} v={trip.state === 'ok' ? trip.data : null} />}</Show>;
}

function PoolCarForm({ f, v }: { f: import('@pareto/parking/contract').FleetChoice; v: TripView | null }) {
  const { t, l, lang } = useI18n();
  const tr = useTr();
  const { busy, error, run } = useAct();
  const [vid, setVid] = useState(f.vehicles[0]?.vehicle.id ?? '');
  const [from, setFrom] = useState(f.from.slice(11, 16));
  const [to, setTo] = useState(f.to.slice(11, 16));
  const [reason, setReason] = useState<CarReason | ''>('');
  const [note, setNote] = useState('');
  const [done, setDone] = useState<{ text: string; bookingId?: string } | null>(null);
  useEffect(() => setVid(f.vehicles[0]?.vehicle.id ?? ''), [f.category.id, f.vehicles]);
  const day = f.from.slice(0, 10);
  const at = (hm: string, iso: string) => `${day}T${hm}:00${iso.slice(19)}`;
  const vehicle = f.vehicles.find((x) => x.vehicle.id === vid)?.vehicle;
  const optionId = useMemo(() => v?.options.find((o) => o.categoryId === f.category.id)?.id ?? v?.options.find((o) => o.mode === (f.category.kind === 'ebike' || f.category.kind === 'cargoBike' ? 'fleetBike' : 'fleetCar'))?.id, [v, f.category]);
  const bike = f.category.kind === 'ebike' || f.category.kind === 'cargoBike';
  const book = () =>
    void run(async (c) => {
      if (!optionId) throw new Error(t('m.tr.gone'));
      const r = await c.call('POST /api/me/trips/:id/choose', { params: { id: f.tripId }, body: { optionId, categoryId: f.category.id, ...(vid ? { vehicleId: vid } : {}), from: at(from, f.from), to: at(to, f.to), ...(reason ? { reason: { kind: reason, ...(note.trim() ? { note: note.trim() } : {}) } } : {}) } });
      // F10 (V3): once booked, open the booking (key, place, check-out); the form would now say "none free".
      // Still waiting for the desk: stay and say the vehicle is held until it answers.
      if (r.booking && r.trip.approval !== 'pending') location.hash = href('trips', 'booking', r.booking.id);
      else setDone({ text: tr(r.done), ...(r.booking ? { bookingId: r.booking.id } : {}) });
    });
  const needsReason = f.reasonNeeded && !reason;
  return (
    <>
      <a className="tr-back" href={href('trips', f.tripId)}>
        ← {t('m.tr.connections')}
      </a>
      <header>
        <h1>{bike ? t('m.tr.bookBike') : t('m.tr.bookCar')}</h1>
        <span className="pd-k">
          {fmtDay(day, lang)}
          {v ? ` · ${v.trip.to.label}` : ''}
        </span>
      </header>
      {f.categories.length > 1 ? (
        <div className="me-row me-scroll" role="group" aria-label={t('m.tr.kind')}>
          {f.categories.map((c) => (
            <a key={c.category.id} className="me-chip" aria-pressed={c.category.id === f.category.id} href={href('trips', f.tripId, 'car', c.category.id)}>
              {l(c.category.label)} <span className="me-chip-sub">· {t('m.tr.free', { n: c.free })}</span>
            </a>
          ))}
        </div>
      ) : null}
      <section className="pd-card tr-vehicles" aria-labelledby="tr-veh">
        <b id="tr-veh">{l(f.category.label)}</b>
        {f.vehicles.length === 0 ? <p className="pd-k">{tr(f.verdict.text)}</p> : null}
        {f.vehicles.map(({ vehicle: x, whereText }) => (
          <label key={x.id} className={`tr-veh${x.id === vid ? ' on' : ''}`}>
            <input type="radio" name="veh" checked={x.id === vid} onChange={() => setVid(x.id)} />
            <span>
              <b>{x.name}</b>
              {x.plate ? ` · ${x.plate}` : ''}
              <span className="pd-k tr-block">
                {[x.energyPct !== undefined ? t('m.tr.battery', { n: x.energyPct }) : '', x.rangeKm ? t('m.tr.range', { n: x.rangeKm }) : '', tr(whereText)].filter(Boolean).join(' · ')}
              </span>
            </span>
          </label>
        ))}
        {f.vehicles.length > 1 ? <p className="pd-k">{t('m.tr.anyOfKind')}</p> : null}
      </section>
      <section className="pd-card">
        <div className="tr-two">
          <label className="tr-field">
            <span>{t('m.tr.pickUp')}</span>
            <TimeField className="tr-input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="tr-field">
            <span>{t('m.tr.return')}</span>
            <TimeField className="tr-input" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {f.bufferText ? <p className="pd-k">{tr(f.bufferText)}</p> : null}
      </section>
      {f.reasonNeeded || f.approvalNeeded ? (
        <section className="pd-card tr-reason">
          <b>{f.approvalNeeded ? t('m.tr.approvalQ') : t('m.tr.reasonQ', { why: tr(f.verdict.text) })}</b>
          <select className="tr-input" value={reason} onChange={(e) => setReason(e.target.value as CarReason | '')} aria-label={t('m.tr.reason')}>
            <option value="">{t('m.tr.pickReason')}</option>
            {f.reasons.map((r) => (
              <option key={r} value={r}>
                {t(`travel.reason.${r}`)}
              </option>
            ))}
          </select>
          {reason === 'other' ? <input className="tr-input" value={note} placeholder={t('m.tr.reasonNote')} onChange={(e) => setNote(e.target.value)} /> : null}
          <span className="pd-k">{f.approvalNeeded ? t('m.tr.approvalNote') : t('m.tr.reasonNote2')}</span>
        </section>
      ) : null}
      <div className="tr-sum">
        <span>{t('m.tr.charged', { cc: f.costCentre })}</span>
        <b>
          {t('m.tr.about', { chf: chf(f.estimateChf, lang) })} · {f.co2Kg} kg CO2e
        </b>
      </div>
      {done ? (
        <p className="me-ok" role="status">
          {done.text}{' '}
          {done.bookingId ? <a href={href('trips', 'booking', done.bookingId)}>{t('m.tr.openBooking')}</a> : null}
        </p>
      ) : (
        <button type="button" className="pd-btn pri tr-wide" disabled={busy || !vehicle || needsReason} onClick={book}>
          {f.approvalNeeded ? t('m.tr.askFor', { vehicle: vehicle?.name ?? '' }) : t('m.tr.book', { vehicle: vehicle?.name ?? '' })}
        </button>
      )}
      {error ? <p className="pd-error">{error}</p> : null}
      {f.alternative ? (
        <a className="pd-card tr-alt" href={href('trips', f.tripId)}>
          <ModeIcon mode="rail" size={20} />
          <span>
            <b>{t('m.tr.orTrain', { time: dur(f.alternative.durationMin), chf: chf(f.alternative.costChf, lang) })}</b>
            <span className="pd-k tr-block">{t('m.tr.orTrainSub', { kg: f.alternative.co2Kg })}</span>
          </span>
          <span aria-hidden="true">›</span>
        </a>
      ) : null}
    </>
  );
}

export type { FleetBookingView };
