/** Pocket's screens: tickets, notifications, passes, people (children, companions, invitation link), profile and providers. */
import { useContext, useEffect, useState, type FormEvent } from 'react';
import { DateText } from '../components/Fields';
import { Qr } from '../components/Qr';
import { chf, day, ddmmyyyy, hm, isoDate } from '../format';
import { DICTS, type Key as PlazaKey } from '../i18n';
import { statusLine } from '../ticketStatus';
import { pocketApi, type CompanionScope, type Invitation, type Pass, type PocketAlert, type PocketTicket, type SavedPlace } from './api';
import { PATHS_URL, PocketCtxOrNull, SHOP_URL, usePocket, type T } from './PocketApp';
import type { PocketKey } from './i18n';

const SCOPES: CompanionScope[] = ['booking_profile', 'passes', 'tickets_cobooked', 'tickets_all'];
const FIXED: CompanionScope[] = ['booking_profile', 'tickets_cobooked'];
const fullName = (p?: { firstName?: string; lastName?: string }) => [p?.firstName, p?.lastName].filter(Boolean).join(' ');
const errText = (e: unknown) => (e as Error).message;

// ── Tickets ──

export function TicketsPage() {
  const { t, me, tickets, go } = usePocket();
  if (!me || !tickets) return <p className="muted">{t('loading')}</p>;
  const none = !me.perrons.some((p) => p.kind === 'provider' && p.connected);
  // Mine (I travel), bought for others (I am only the purchaser), my children's, shared with me.
  const group = (k: PocketTicket) => (k.via === 'own' && k.role === 'purchaser' ? 'others' : k.via);
  const groups: [string, PocketKey][] = [['own', 'ticketsMine'], ['others', 'ticketsForOthers'], ['guardian', 'ticketsChildren'], ['companion', 'ticketsShared']];
  const name = (id: string) => me.perrons.find((p) => p.id === id)?.name ?? id;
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
      {!none && tickets.list.length === 0 && <p className="muted">{t('noTickets')}</p>}
      {groups.map(([via, title]) => {
        const list = tickets.list.filter((k) => group(k) === via);
        if (!list.length) return null;
        return (
          <div key={via} className="stack-8">
            <h2>{t(title)}</h2>
            {list.map((k) => <TicketCard key={`${k.perron}:${k.value.fulfillmentId}`} k={k} />)}
          </div>
        );
      })}
    </section>
  );
}

// ── Notifications ──

const KNOWN = new Set(['ticket_issued', 'ticket_cancelled', 'ticket_refunded', 'trip_changed', 'pass_revoked', 'order_paid', 'order_failed', 'refund_due', 'refund_paid']);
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
  if (!alerts) return <p className="muted">{t('loading')}</p>;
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
  const from = me?.perrons.find((p) => p.id === a.source)?.name ?? v.publisher.name;
  const title = KNOWN.has(v.kind) ? t(`a_${v.kind}` as PocketKey, { amount: money, provider: v.publisher.name }) : (v.text ?? v.kind);
  // Whom it is about: a child of mine (their space), a companion (named by the publisher).
  const ward = a.whose !== me?.account ? me?.wards.find((w) => w.account === a.whose) : undefined;
  const about = fullName(ward ?? v.person);
  const r = v.ride;
  const rideLine = r ? (r.status === 'WINDOW_NARROWED' && r.windowStart && r.windowEnd ? t('ride_WINDOW_NARROWED', { from: hm(r.windowStart), to: hm(r.windowEnd) }) : r.status === 'TIME_CONFIRMED' && r.windowStart ? t('ride_TIME_CONFIRMED', { time: hm(r.windowStart) }) : r.status === 'VEHICLE_ON_ITS_WAY' ? t('ride_VEHICLE_ON_ITS_WAY', { vehicle: r.vehicle ?? '' }) : '') : '';
  const reason = v.reason && CANCEL_REASONS.has(v.reason) ? t(`cancelReason_${v.reason}` as PlazaKey) : v.reason === 'cancelled_by_issuer' ? t('reasonIssuer') : v.reason === 'booking_failed' ? t('reasonFailed') : '';
  return (
    <article className={`card card-pad palert${fresh ? ' new' : ''}`}>
      <div className="spread"><b>{title}</b><span className="xs subtle">{day(v.createdAt, lang)} {hm(v.createdAt)}</span></div>
      {v.summary && <span className="small">{v.summary}{v.departure && v.kind !== 'trip_changed' ? ` · ${day(v.departure, lang)} ${hm(v.departure)}` : ''}</span>}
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

function TicketCard({ k }: { k: PocketTicket }) {
  const { t, lang } = usePocket();
  const [open, setOpen] = useState(false);
  const v = k.value;
  const who = fullName(v.passenger);
  const active = v.status === 'active';
  const ride = v.extras?.find((x) => x.$type.endsWith('#rideStatus')) as { status?: string; vehicle?: string } | undefined;
  const buyer = fullName(v.purchaser);
  const note = k.role === 'purchaser' ? t('boughtFor', { name: who }) : k.role === 'traveller' && buyer && buyer !== who ? t('boughtBy', { name: buyer }) : '';
  return (
    <article className={`ticket pticket${active ? '' : ' off'}`}>
      <div className="ticket-head">
        <div className="stack-4">
          <span className="lbl">{v.provider.name}</span>
          <b>{v.summary}</b>
        </div>
        <span className="small">{who}</span>
      </div>
      <div className="ticket-part stack-8">
        {v.legs && v.legs.length > 0 && (
          <ul className="timeline">
            {v.legs.flatMap((l, i) => [
              <li key={`${i}d`}><span className="t">{l.departure ? hm(l.departure) : ''}</span>{l.from}{l.line ? ` · ${l.line}` : ''}</li>,
              <li key={`${i}a`}><span className="t">{l.arrival ? hm(l.arrival) : ''}</span>{l.to}</li>,
            ])}
          </ul>
        )}
        {v.validFrom && (
          <span className="small">
            {!v.validUntil || day(v.validUntil, lang) === day(v.validFrom, lang) ? t('validOn', { day: day(v.validFrom, lang) }) : t('validFromTo', { from: day(v.validFrom, lang), until: day(v.validUntil, lang) })}
          </span>
        )}
        <div className="row">
          <span className={`chip${active ? ' ok' : ' warn'}`}>{statusLine(v, t)}</span>
          {active && ride?.status && <span className="chip od">{t(`status_${ride.status}` as PlazaKey)}{ride.vehicle ? ` · ${ride.vehicle}` : ''}</span>}
        </div>
        {note && <span className="xs subtle">{note}</span>}
        {active && v.barcode && (
          <>
            <button type="button" className="linkbtn" onClick={() => setOpen(!open)}>{open ? t('hideBarcode') : t('showBarcode')}</button>
            {open && (
              <figure className="pqr">
                <Qr value={v.barcode.data} label={`${t('showDriver')}: ${who}`} />
                {v.controlNumber && <figcaption className="xs subtle">{v.controlNumber}</figcaption>}
              </figure>
            )}
          </>
        )}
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

function PassLine({ p, onRemove }: { p: Pass; onRemove?: () => void }) {
  const { t } = usePocket();
  const ok = p.status === 'active' && (!p.validUntil || Date.parse(p.validUntil) >= Date.now());
  const state = p.status === 'revoked' ? t('passCancelled', { issuer: p.issuer.name }) : !ok ? t('passExpired') : p.validUntil ? t('passValidUntil', { date: ddmmyyyy(p.validUntil) }) : t('passValid');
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
  const { t, me, setMe, reload } = usePocket();
  const [perron, setPerron] = useState('');
  const [number, setNumber] = useState('');
  const [holder, setHolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!me) return <p className="muted">{t('loading')}</p>;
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
        reload();
      })
      .catch((x) => setErr(errText(x)))
      .finally(() => setBusy(false));
  };
  return (
    <section className="stack">
      <h1>{t('tabPasses')}</h1>
      <div className="stack-8">
        <h2>{t('cards')}</h2>
        {me.cards.length ? me.cards.map((c, i) => <PassLine key={c.number ?? i} p={c} />) : <p className="muted small">{t('noCards')}</p>}
      </div>
      <div className="stack-8">
        <h2>{t('otherPasses')}</h2>
        {me.passes.length ? me.passes.map((r) => (
          <PassLine key={r.uri} p={r.value} onRemove={r.value.number ? () => void pocketApi.unlinkPass(r.perron, r.value.number!, r.whose === me.account ? undefined : r.whose).then((v) => { setMe(v); reload(); }) : undefined} />
        )) : <p className="muted small">{t('noPasses')}</p>}
      </div>
      <form className="card card-pad" onSubmit={submit}>
        <h2>{t('linkPass')}</h2>
        <p className="small muted">{t('linkHelp')}</p>
        <label className="field">{t('provider')}
          <select value={at} onChange={(e) => setPerron(e.target.value)}>
            {linkable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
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
        <button type="submit" className="cta wide" disabled={busy || !number.trim()}>{t('link')}</button>
      </form>
    </section>
  );
}

// ── People ──

function Scopes({ scopes }: { scopes: CompanionScope[] }) {
  const { t } = usePocket();
  return <ul className="pscopes small">{scopes.map((s) => <li key={s}>{t(`scope_${s}` as PocketKey)}</li>)}</ul>;
}

export function PeoplePage() {
  const { t, me, setMe } = usePocket();
  const [kid, setKid] = useState({ firstName: '', lastName: '', birthDate: '' });
  const [pick, setPick] = useState<CompanionScope[]>(['booking_profile', 'passes', 'tickets_cobooked']);
  // Always part of an invitation: the details for booking, and the tickets bought together (the purchaser sees them anyway).
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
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
  if (!me) return <p className="muted">{t('loading')}</p>;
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

      <div className="stack-8">
        <h2>{t('children')}</h2>
        <p className="small muted">{t('childNote')}</p>
        {me.wards.map((w) => (
          <div key={w.account} className="card card-pad spread">
            <div className="stack-4"><b>{fullName(w)}</b>{w.birthDate && <span className="xs subtle">{isoDate(w.birthDate)}</span>}</div>
            <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(pocketApi.removeWard(w.account).then(setMe))}>{t('remove')}</button>
          </div>
        ))}
        <form className="card card-pad" onSubmit={addKid}>
          <b>{t('addChild')}</b>
          <div className="grid2">
            <label className="field">{t('firstName')}<input value={kid.firstName} onChange={(e) => setKid({ ...kid, firstName: e.target.value })} /></label>
            <label className="field">{t('lastName')}<input value={kid.lastName} onChange={(e) => setKid({ ...kid, lastName: e.target.value })} /></label>
            <label className="field span2">{t('birthDate')}<DateText value={kid.birthDate} onChange={(d) => setKid({ ...kid, birthDate: d })} /></label>
          </div>
          <button type="submit" className="cta2 wide" disabled={busy || !kid.firstName.trim() || !kid.lastName.trim() || !kid.birthDate}>{t('add')}</button>
        </form>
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
            <button type="button" className="cta2 wide" disabled={busy} onClick={makeLink}>{t('createLink')}</button>
          )}
        </div>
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
        {me.received.length > 0 && <a className="cta2 wide" href={SHOP_URL}>{t('openPlaza')}</a>}
      </div>
    </section>
  );
}

/** The permission screen of an invitation link: what the person who invites allows, and what not. */
export function InvitePage({ token, signIn, t }: { token: string; signIn?: string; t: T }) {
  const ctx = useContext(PocketCtxOrNull);
  const [inv, setInv] = useState<Invitation | null>(null);
  const [gone, setGone] = useState(false);
  const [done, setDone] = useState<'accepted' | 'declined' | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => void pocketApi.invitation(token).then(setInv).catch(() => setGone(true)), [token]);
  if (gone && !done) return <div className="notice warn">{t('inviteGone')}</div>;
  if (!inv) return <p className="muted">{t('loading')}</p>;
  const not = SCOPES.filter((s) => !inv.scopes.includes(s));
  return (
    <section className="stack">
      <h1>{t('invitation')}</h1>
      <p>{t('invitedBy', { name: inv.ownerName })}</p>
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
          {done === 'accepted' && <div><a href={SHOP_URL}>{t('openPlaza')}</a></div>}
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
  const { t, me, setMe, customer, reload } = usePocket();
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
  if (!me) return <p className="muted">{t('loading')}</p>;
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
  const plan = `${PATHS_URL}?plan=1${paths ? `&o=${paths}` : ''}`;
  return (
    <section className="stack">
      <h1>{t('profile')}</h1>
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
        <button type="button" className="cta wide" disabled={state === 'busy'} onClick={save}>{state === 'saved' ? t('saved') : t('save')}</button>
      </div>

      <div className="card card-pad">
        <h2>{t('planTrip')}</h2>
        <p className="small muted">{t('planTripHelp')}</p>
        <a className="cta2 wide" href={plan}>{t('planTrip')}</a>
      </div>

      <div className="stack-8">
        <h2>{t('providers')}</h2>
        <p className="small muted">{t('providerHelp')}</p>
        {me.perrons.map((x) => (
          <div key={x.id} className="card card-pad spread">
            <div className="stack-4"><b>{x.name}</b>{x.kind === 'marketplace' && <span className="xs subtle">{t('marketplaceNote')}</span>}{x.connected && <span className="chip ok">{t('connected')}</span>}</div>
            <button type="button" className={x.connected ? 'linkbtn' : 'cta cta-s'} onClick={() => toggle(x.id, x.connected)}>{x.connected ? t('disconnect') : t('connect')}</button>
          </div>
        ))}
      </div>

      <a className="cta2 wide" href={SHOP_URL}>{t('openPlaza')}</a>
      <button type="button" className="linkbtn" onClick={signOut}>{t('signOut')}</button>
    </section>
  );
}
