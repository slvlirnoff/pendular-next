import { useCallback, useEffect, useState } from 'react';
import { api, keepToken, type BasketView, type OwnedPass, type PassKind, type PocketPerson, type RideOption, type Traveller } from '../api';
import { Link, useApp } from '../App';
import { takePassForRide } from '../passCarry';
import { DateText } from '../components/Fields';
import { passValidity, SegmentRow } from '../components/SegmentRow';
import { productTitle, segmentValidity } from '../components/SbbProducts';
import { chf, countdown, day, ddmmyyyy, hm, isoDate } from '../format';
import type { Key } from '../i18n';

const PASS_KINDS: PassKind[] = ['mybuxi-week', 'mybuxi-month', 'mybuxi-10', 'gotthard-member', 'andermatt-guest'];
/** What mybuxi wrote on the offer part, without the "mybuxi ride, adult," lead. */
const appliedText = (x: string) => x.replace(/^mybuxi ride, /, '').replace(/^(adult|young person 12-15, half price), /, '');

type Step = 'basket' | 'pay';

/** Age on the travel day (Swiss fares: under 6 free, 6-15 child). */
export function ageOn(birth: string, on: string): number {
  const b = new Date(`${birth}T00:00:00Z`);
  const d = new Date(on);
  let a = d.getUTCFullYear() - b.getUTCFullYear();
  if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) a -= 1;
  return a;
}

const blank = (i: number): Traveller => ({ id: `T${i}`, firstName: '', lastName: '', birthDate: '', card: 'none' });

export function useBasket(id: string, token: string | null) {
  const [b, setB] = useState<BasketView | null>(null);
  const [err, setErr] = useState('');
  if (token) keepToken(id, token);
  const load = useCallback(() => api.basket(id).then(setB).catch((e: Error & { status?: number }) => setErr(e.status === 404 ? 'notFound' : e.message)), [id]);
  useEffect(() => void load(), [load]);
  return { b, setB, err, setErr, load };
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return now;
}

export function Steps({ at }: { at: 1 | 2 | 3 }) {
  const { t } = useApp();
  return (
    <ol className="steps">
      {(['step1', 'step2', 'step3'] as const).map((k, i) => (
        <li key={k} aria-current={at === i + 1 ? 'step' : undefined}>{i + 1} {t(k)}</li>
      ))}
    </ol>
  );
}

export function BasketPage({ id, step, token }: { id: string; step: Step; token: string | null }) {
  const { t, lang, go, customer, setPanelBasket, refreshMe } = useApp();
  const { b, setB, err, setErr } = useBasket(id, token);
  const [travellers, setTravellers] = useState<Traveller[]>([]);
  const [contact, setContact] = useState({ email: '', email2: '', phone: '', accept: false });
  const [busy, setBusy] = useState(false);
  const [rides, setRides] = useState<{ seg: string; options: RideOption[] } | null>(null);
  const [saved, setSaved] = useState<Traveller[]>([]);
  const [pocketPeople, setPocketPeople] = useState<PocketPerson[]>([]);
  const [owned, setOwned] = useState<OwnedPass[]>([]);
  const now = useNow();

  // The demo dashboard follows only a basket this browser can open (not one a Reset forgot).
  useEffect(() => setPanelBasket(b ? id : null), [b ? id : null, setPanelBasket]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => refreshMe(), [refreshMe]);
  useEffect(() => {
    if (customer) api.companions().then((r) => setSaved(r.companions)).catch(() => setSaved([]));
    if (customer) api.pocketPeople().then((r) => setPocketPeople(r.people)).catch(() => setPocketPeople([]));
    if (customer) api.myPasses().then((r) => setOwned(r.passes)).catch(() => setOwned([]));
  }, [customer]);
  useEffect(() => {
    if (!b) return;
    if (b.status === 'confirmed' || b.status === 'failed' || b.status === 'refunded') go(`/order/${b.id}`);
    // A ride booked from a pass's "Book a ride with it": its holder and number fill the first line (rides only).
    const carried = !b.travellers.length && !b.party?.length && b.segments.every((s) => s.kind === 'ondemand') ? takePassForRide() : null;
    setTravellers((cur) =>
      cur.length
        ? cur
        : b.travellers.length
          ? b.travellers
          : b.party?.length
            ? b.party.map((p, i) => ({ ...blank(i + 1), card: p.card, ...(i === 0 && customer?.birthDate ? { firstName: customer.firstName, lastName: customer.lastName, birthDate: customer.birthDate } : {}) }))
            : [carried ? { ...blank(1), ...carried } : blank(1)],
    );
    setContact((c) => {
      const who = b.customer ?? customer;
      return c.email ? c : { ...c, email: who?.email ?? '', email2: who?.email ?? '', phone: who?.phone ?? '' };
    });
  }, [b, customer, go]);
  // Signed in after the lines were made (the account loads after the basket): the customer fills the first empty line.
  useEffect(() => {
    if (!customer?.birthDate || !b || b.travellers.length || b.segments.some((s) => s.kind === 'pass' && !s.product)) return;
    setTravellers((ts) => {
      const head = ts[0];
      if (!head || head.firstName || head.lastName || head.birthDate || ts.some((x) => x.firstName === customer.firstName && x.lastName === customer.lastName)) return ts;
      return [{ ...head, firstName: customer.firstName, lastName: customer.lastName, birthDate: customer.birthDate! }, ...ts.slice(1)];
    });
  }, [customer, b?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Without a basket the message is the page; with one (a refused step) it shows above the basket.
  if (err && !b) return <div className="notice warn">{err === 'notFound' ? t('notFound') : t('error', { msg: err })}</div>;
  if (!b) return <p className="muted loading">{t('loading')}</p>;

  const run = async (fn: () => Promise<BasketView>, after?: (x: BasketView) => void) => {
    setBusy(true);
    setErr('');
    try {
      const x = await fn();
      setB(x);
      after?.(x);
    } catch (e) {
      setErr((e as Error).message);
      // A card cancelled at SwissPass: the server repriced the basket; show its travellers, not the ones typed.
      const changed = (e as { code?: string }).code === 'card_changed';
      void api.basket(id).then((x) => {
        setB(x);
        if (changed) setTravellers(x.travellers);
      }).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const ended = b.status === 'expired' || b.status === 'cancelled';
  if (ended) {
    return (
      <div className="card card-pad">
        <h1>{b.status === 'expired' ? t('expiredTitle') : t('cancelledTitle')}</h1>
        <p className="muted" style={{ margin: 0 }}>{t('expiredText')}</p>
        <div><Link to="/" className="cta">{t('navCatalogue')}</Link></div>
      </div>
    );
  }

  const held = (b.status === 'held' || b.status === 'paying') && b.holdUntil;
  const left = held ? Date.parse(b.holdUntil!) - now : 0;
  const pay = step === 'pay' && held && left > 0;
  const dirty = JSON.stringify(travellers.map(({ id: _i, ...x }) => x)) !== JSON.stringify(b.travellers.map(({ id: _i, ...x }) => x));
  // Lines left empty (more seats picked than people named) are dropped when the travellers are sent.
  const named = travellers.filter((x) => x.firstName.trim() || x.lastName.trim() || x.birthDate);
  const travellersOk = named.length > 0 && named.every((x) => x.firstName.trim() && x.lastName.trim() && /^\d{4}-\d{2}-\d{2}$/.test(x.birthDate) && (!x.pass || /^[A-Za-z0-9-]{4,24}$/.test(x.pass.number.trim())));
  // The e-mail SwissPass gave needs no second typing; any other is typed twice.
  const emailKnown = !!customer?.email && contact.email.trim() === customer.email;
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email.trim()) && (emailKnown || contact.email.trim() === contact.email2.trim());
  const contactOk = emailOk;
  const contactBody = { email: contact.email.trim(), ...(contact.phone.trim() ? { phone: contact.phone.trim() } : {}) };
  const first = b.segments[0];
  const last = b.segments[b.segments.length - 1];
  const setT = (i: number, k: keyof Traveller, v: string) => setTravellers((ts) => ts.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const setPass = (i: number, pass: Traveller['pass'] | undefined) =>
    setTravellers((ts) => ts.map((x, j) => {
      if (j !== i) return x;
      const { pass: _old, ...rest } = x;
      return pass ? { ...rest, pass } : rest;
    }));
  // A basket that buys a pass has one traveller, the holder; a basket with a ride asks each traveller for a mybuxi pass or card.
  const forPass = b.segments.some((s) => s.kind === 'pass' && !s.product);
  const ride = b.segments.find((s) => s.kind === 'ondemand');
  const hasTrain = b.segments.some((s) => s.kind === 'train');
  // SBB prices (a train, a day pass): the SBB age groups and the travel card.
  const sbb = b.segments.some((s) => s.gateway === 'smapi');
  const productSeg = b.segments.find((s) => s.product);
  const passSeg = b.segments.find((s) => s.kind === 'pass');

  async function toPayment() {
    await run(
      async () => {
        // The contact goes with the travellers: the gateways record the person booking on the hold (OSDM purchaser).
        await api.travellers(id, named, contactBody);
        if (named.length !== travellers.length) setTravellers(named);
        return api.hold(id);
      },
      () => go(`/basket/${id}?step=pay`),
    );
  }
  async function toStripe() {
    await run(
      () => api.checkout(id, { email: b!.customer?.email ?? contact.email.trim(), ...(b!.customer?.phone ? { phone: b!.customer.phone } : contact.phone ? { phone: contact.phone } : {}), accept: contact.accept }),
      (x) => {
        if (x.payment?.url) location.href = x.payment.url;
      },
    );
  }
  async function openRides(seg: string) {
    setBusy(true);
    try {
      const r = await api.rides(id, seg);
      setRides({ seg, options: r.options });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const n = Math.max(1, b.travellers.length || b.party?.length || 0);
  return (
    <>
      <Steps at={pay ? 2 : 1} />
      {passSeg?.pass ? (
        <div className="stack-4">
          <h1>{t(`pass_${passSeg.pass.product}` as Key)} · mybuxi Gotthard</h1>
          <p className="muted" style={{ margin: 0 }}>{passValidity(passSeg, t)}</p>
        </div>
      ) : productSeg ? (
        <div className="stack-4">
          <h1>{productTitle(productSeg, t)}</h1>
          <p className="muted" style={{ margin: 0 }}>{segmentValidity(productSeg, t)}</p>
        </div>
      ) : first && last && (
        <div className="stack-4">
          <h1>{first.from.name} → {last.to.name}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {day(first.departure, lang)}{first.kind === 'ondemand' && first.window ? ' · ' : ', '}
            {/* A shuttle first: its pick-up window, not the earliest departure (the arrival follows the window). */}
            <span className="tab">{first.kind === 'ondemand' && first.window ? t('pickup', { from: hm(first.window.start), to: hm(first.window.end) }) : `${hm(first.departure)} → ${hm(last.arrival)}`}</span>
          </p>
        </div>
      )}
      {err && <div className="notice warn">{err}</div>}
      <div className="cols">
        <div className="col-main">
          {!pay && (
            <>
              <section className="card">
                {b.segments.map((s) => (
                  <SegmentRow key={s.id} s={s} travellers={n}>
                    {s.kind === 'ondemand' && b.status !== 'paying' && (
                      <div className="row">
                        <button type="button" className="linkbtn" disabled={busy} onClick={() => void openRides(s.id)}>{t('changePickup')}</button>
                        {b.segments.length > 1 && <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(() => api.removeSegment(id, s.id))}>{t('remove')}</button>}
                      </div>
                    )}
                    {rides?.seg === s.id && (
                      <div className="stack-8">
                        {rides.options.map((o) => (
                          <button key={o.tripId} type="button" className="slot" aria-pressed={o.tripId === s.tripId} disabled={busy || !o.fits} onClick={() => void run(() => api.changeRide(id, s.id, o), () => setRides(null))}>
                            <b className="tab">{hm(o.window.start)}–{hm(o.window.end)}</b>
                            <span className={o.fits ? 'chip ok' : 'chip'}>{o.fits ? t('available') : t('full')}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </SegmentRow>
                ))}
              </section>
              <section className="card card-pad">
                <div className="spread">
                  <h2>{forPass ? t('passHolder') : t('travellers')}</h2>
                  {customer ? (
                    <span className="small muted">{t('signedInAs', { name: `${customer.firstName} ${customer.lastName}` })}</span>
                  ) : (
                    <span className="row small">
                      <a className="cta2 cta-s" href={api.loginUrl(`/basket/${id}`, id, lang)}>{t('signIn')}</a>
                      <span className="subtle">{t('later')}</span>
                    </span>
                  )}
                </div>
                <span className="small muted">{forPass ? (passSeg?.pass?.product === 'MYBUXI_10' ? t('pass10Hint') : t('passHolderHint')) : t('travellersHint')}</span>
                {!forPass && pocketPeople.some((p) => !travellers.some((x) => x.pocket?.account === p.account)) && (
                  <div className="row">
                    <span className="lbl">{t('fromPocket')}</span>
                    {pocketPeople.filter((p) => !travellers.some((x) => x.pocket?.account === p.account)).map((p) => (
                      <button
                        key={p.account}
                        type="button"
                        className="cta2 cta-s"
                        onClick={() => {
                          const next = ((ts: Traveller[]) => {
                            // Their own mybuxi pass from Pocket pays the ride at once (the first one valid that day).
                            const own = ride ? pocketOwned(p, ride.departure)[0] : undefined;
                            const add: Traveller = { id: `T${ts.length + 1}`, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate ?? '', card: 'none', pocket: { account: p.account, via: p.via }, ...(own ? { pass: { kind: own.kind, number: own.number } } : {}) };
                            const emptyAt = ts.findIndex((x) => !x.firstName && !x.lastName && !x.birthDate);
                            return emptyAt >= 0 ? ts.map((x, j) => (j === emptyAt ? add : x)) : [...ts, add];
                          })(travellers);
                          setTravellers(next);
                          // The card comes from the person's own SwissPass: priced at once.
                          if (next.every((x) => x.firstName.trim() && x.lastName.trim() && /^\d{4}-\d{2}-\d{2}$/.test(x.birthDate))) {
                            void run(() => api.travellers(id, next), (x) => setTravellers(x.travellers));
                          }
                        }}
                      >
                        + {p.firstName} {p.lastName}
                      </button>
                    ))}
                  </div>
                )}
                {!forPass && saved.some((c) => !travellers.some((x) => x.companionId === c.id)) && (
                  <div className="row">
                    <span className="lbl">{t('savedPeople')}</span>
                    {saved.filter((c) => !travellers.some((x) => x.companionId === c.id)).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="cta2 cta-s"
                        onClick={() =>
                          setTravellers((ts) => {
                            const add = { ...c, id: `T${ts.length + 1}`, companionId: c.id };
                            const emptyAt = ts.findIndex((x) => !x.firstName && !x.lastName && !x.birthDate);
                            return emptyAt >= 0 ? ts.map((x, j) => (j === emptyAt ? add : x)) : [...ts, add];
                          })
                        }
                      >
                        + {c.firstName} {c.lastName}
                      </button>
                    ))}
                  </div>
                )}
                {travellers.map((x, i) => {
                  const age = x.birthDate && first ? ageOn(x.birthDate, first.departure) : null;
                  // With a train: the SBB age groups. A shuttle only: mybuxi's (under 12 free with an adult, 12-15 half).
                  const group = age === null ? null : sbb ? (age < 6 ? 'ageUnder6' : age < 16 ? 'ageYouth' : 'ageAdult') : age < 12 ? 'ageRideFree' : age < 16 ? 'ageRideHalf' : 'ageAdult';
                  return (
                  <div key={i} className="grid2 tline">
                    {travellers.length > 1 && (
                      <div className="span2 spread">
                        <span className="lbl">{i + 1}.{group ? ` ${t(group)}` : ''}</span>
                        <button type="button" className="linkbtn small" onClick={() => setTravellers((ts) => ts.filter((_, j) => j !== i))}>{t('removeTraveller')}</button>
                      </div>
                    )}
                    {x.pocket ? (
                      // From Pocket: name and birth date come from the person's own record (filled on the server), not typed.
                      <div className="span2 tlocked">
                        <b>{x.firstName} {x.lastName}</b>
                        <span className="small muted tab">{x.birthDate ? isoDate(x.birthDate) : ''}</span>
                        <span className="xs subtle">{x.pocket.via === 'guardian' ? t('pocketGuardian') : t('pocketCompanion', { name: x.firstName })}</span>
                      </div>
                    ) : (
                      <>
                        <label className="field">{t('firstName')}<input value={x.firstName} autoComplete="given-name" onChange={(e) => setT(i, 'firstName', e.target.value)} /></label>
                        <label className="field">{t('lastName')}<input value={x.lastName} autoComplete="family-name" onChange={(e) => setT(i, 'lastName', e.target.value)} /></label>
                        <label className="field">{t('birthDate')}<DateText value={x.birthDate} onChange={(v) => setT(i, 'birthDate', v)} /></label>
                      </>
                    )}
                    {sbb && (
                    <label className="field">{t('reduction')}
                      <select value={x.card} disabled={!!x.cardFrom} onChange={(e) => setT(i, 'card', e.target.value)}>
                        <option value="none">{t('cardNone')}</option>
                        <option value="half-fare">{t('cardHalf')}</option>
                        <option value="ga">{t('cardGa')}</option>
                        {(x.card === 'junior' || group === 'ageYouth') && <option value="junior">{t('cardJunior')}</option>}
                      </select>
                    </label>
                    )}
                    {sbb && x.cardFrom && <span className="xs subtle span2">{x.cardFrom.validUntil ? t('cardFromSwissPassUntil', { date: isoDate(x.cardFrom.validUntil.slice(0, 10)) }) : t('cardFromSwissPass')}</span>}
                    {group === 'ageUnder6' && <span className="xs subtle span2">{t(productSeg ? 'ageInfantPass' : 'ageInfant')}</span>}
                    {productSeg?.offer?.perTraveller && !dirty && productSeg.offer.perTraveller[x.id] !== undefined && <span className="xs subtle span2">{chf(productSeg.offer.perTraveller[x.id]!)}</span>}
                    {group === 'ageRideFree' && <span className="xs subtle span2">{t('ageRideFreeNote')}</span>}
                    {ride && (
                      <PassField
                        x={x}
                        owned={[...owned, ...pocketOwned(pocketPeople.find((p) => p.account === x.pocket?.account), ride.departure)]}
                        onChange={(p) => setPass(i, p)}
                        applied={!dirty ? ride.offer?.applied?.[x.id] : undefined}
                        refused={!dirty ? ride.offer?.refused?.[x.id] : undefined}
                        note={hasTrain}
                      />
                    )}
                  </div>
                  );
                })}
                {ride?.seats && !forPass && named.length < travellers.length && named.some((x) => !(customer && x.firstName === customer.firstName && x.lastName === customer.lastName)) && (
                  <div className="notice small">{t('seatsFollowTravellers', { seats: ride.seats, n: named.length })}</div>
                )}
                <div className="row">
                  {!forPass && <button type="button" className="linkbtn" onClick={() => setTravellers((ts) => [...ts, blank(ts.length + 1)])}>{t('addTraveller')}</button>}
                  {dirty && travellersOk && named.length === travellers.length && <button type="button" className="cta2 cta-s" disabled={busy} onClick={() => void run(() => api.travellers(id, named), () => setTravellers(named))}>{t('updatePrices')}</button>}
                </div>
              </section>
              <section className="card card-pad">
                <h2>{t('booker')}</h2>
                <span className="small muted">{t('bookerHint')}</span>
                <div className="grid2">
                  <label className="field">{t('email')}<input type="email" autoComplete="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></label>
                  {!emailKnown && <label className="field">{t('emailRepeat')}<input type="email" autoComplete="email" value={contact.email2} onChange={(e) => setContact({ ...contact, email2: e.target.value })} /></label>}
                  <label className={emailKnown ? 'field' : 'field span2'}>{t('phone')}<input type="tel" autoComplete="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></label>
                </div>
                {!emailKnown && contact.email2 && contact.email.trim() !== contact.email2.trim() && <div className="notice warn">{t('emailMismatch')}</div>}
              </section>
            </>
          )}
          {pay && (
            <section className="card card-pad">
              <h2>{t('payment')}</h2>
              <span className="lbl">{t('whereTickets')}</span>
              <span className="small">{b.customer?.email ?? contact.email}</span>
              <label className="check"><input type="checkbox" checked={contact.accept} onChange={(e) => setContact({ ...contact, accept: e.target.checked })} /> <span>{t('accept')} <a href="/terms" target="_blank" rel="noreferrer">{t('termsLink')}</a></span></label>
              {b.total === 0 ? (
                <div className="notice stack-4">
                  <b>{t('freeTitle')}</b>
                  <span className="small">{t('freeNote')}</span>
                </div>
              ) : (
                <div className="notice stack-4">
                  <b>{t('cardOrTwint')}</b>
                  <span className="small">{t('payNote')}</span>
                </div>
              )}
              <button type="button" className="cta" disabled={busy || !contact.accept} onClick={() => void toStripe()}>
                {b.total === 0 ? t('bookFree') : t('pay', { amount: chf(b.total) })}
              </button>
              <div className="row">
                <Link to={`/basket/${id}`} className="small">{t('editBasket')}</Link>
                <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(() => api.cancel(id))}>{t('cancelBasket')}</button>
              </div>
            </section>
          )}
        </div>
        <aside className="col-side card card-pad">
          <h2>{pay ? t('yourOrder') : t('summary')}</h2>
          {pay && b.travellers.length > 0 && (
            <span className="small muted">{b.travellers.map((x) => `${x.firstName} ${x.lastName}`).join(', ')}</span>
          )}
          <div className="stack-8">
            {b.segments.map((s) => (
              <div key={s.id} className="sumline">
                <span>{s.kind === 'train' ? t('sumTrain', { n }) : s.product ? t('sumProduct', { name: t(`prod_${s.product.code}` as Key), n }) : s.kind === 'pass' ? t('sumPass') : t('sumRide', { n: s.seats ?? n })}</span>
                <span className="tab">{s.offer ? chf(s.offer.price.amount).replace('CHF ', '') : '–'}</span>
              </div>
            ))}
          </div>
          <div className="sumtotal"><span>{t('total')}</span><span className="tab">{chf(b.total)}</span></div>
          {!b.travellers.length && !b.party?.length && !b.segments.some((s) => s.kind === 'pass' && !s.product) && <span className="xs subtle">{t('previewPrice')}</span>}
          {!b.travellers.length && b.source === 'paths' && b.party?.length === 1 && b.party[0]!.card === 'half-fare' && <span className="xs subtle">{t('pathsHalfFare')}</span>}
          {held && left > 0 && (
            <div className="spread">
              <span className="chip od">{t('heldFor', { time: countdown(b.holdUntil!, now) })}</span>
              <button type="button" className="linkbtn" disabled={busy} onClick={() => void run(() => api.extend(id))}>{t('extend')}</button>
            </div>
          )}
          {held && left <= 0 && <span className="xs subtle">{t('holdEnded')}</span>}
          {!pay && (
            <button type="button" className="cta wide" disabled={busy || !travellersOk || !contactOk || b.segments.length === 0} onClick={() => void toPayment()}>
              {t('continuePay')}
            </button>
          )}
        </aside>
      </div>
    </>
  );
}

/** A Pocket person's mybuxi passes as owned passes, the ones valid at the ride's time (or now). */
function pocketOwned(p: PocketPerson | undefined, at?: string): OwnedPass[] {
  const when = at ? Date.parse(at) : Date.now();
  return (p?.passes ?? [])
    .filter((x) => !!x.number && (PASS_KINDS as string[]).includes(x.kind))
    .filter((x) => (!x.validFrom || Date.parse(x.validFrom) <= when) && (!x.validUntil || when < Date.parse(x.validUntil)) && (x.ridesLeft === undefined || x.ridesLeft > 0))
    .map((x) => ({
      number: x.number!,
      product: (x.kind === 'mybuxi-week' ? 'MYBUXI_WEEK' : x.kind === 'mybuxi-month' ? 'MYBUXI_MONTH' : 'MYBUXI_10') as OwnedPass['product'],
      kind: x.kind as PassKind,
      ...(x.kind === 'mybuxi-10' || !x.holder.birthDate ? {} : { holder: { firstName: x.holder.firstName, lastName: x.holder.lastName, birthDate: x.holder.birthDate } }),
      validFrom: x.validFrom ?? '',
      ...(x.validUntil ? { validUntil: x.validUntil } : {}),
      ...(typeof x.ridesLeft === 'number' ? { left: x.ridesLeft } : {}),
      orderId: '',
    }));
}

/**
 * The mybuxi pass or card a traveller shows on the ride: the kind and its number, or one of the signed-in
 * customer's passes in one click. After pricing, what mybuxi accepted (ride free, 10 % off) or why not.
 */
function PassField({ x, owned, onChange, applied, refused, note }: { x: Traveller; owned: OwnedPass[]; onChange: (p: Traveller['pass'] | undefined) => void; applied?: string; refused?: string; note: boolean }) {
  const { t } = useApp();
  // Personal passes fit their holder only; a 10-ride card fits anyone.
  const fits = owned.filter((p) => !p.holder || (p.holder.birthDate === x.birthDate && p.holder.lastName.toLowerCase() === x.lastName.trim().toLowerCase()));
  return (
    <div className="span2 stack-8">
      <div className="grid2">
        <label className="field">{t('passOrCard')}
          <select value={x.pass?.kind ?? ''} onChange={(e) => onChange(e.target.value ? { kind: e.target.value as PassKind, number: x.pass?.number ?? '' } : undefined)}>
            <option value="">{t('passNone')}</option>
            {PASS_KINDS.map((k) => <option key={k} value={k}>{t(`kind_${k}` as Key)}</option>)}
          </select>
        </label>
        {x.pass && (
          <label className="field">{t('passNumber')}
            <input value={x.pass.number} autoComplete="off" spellCheck={false} placeholder={x.pass.kind.startsWith('mybuxi') ? 'MBX-…' : ''} onChange={(e) => onChange({ kind: x.pass!.kind, number: e.target.value.toUpperCase() })} />
          </label>
        )}
      </div>
      {fits.filter((p) => p.number !== x.pass?.number).length > 0 && (
        <div className="row">
          {fits.filter((p) => p.number !== x.pass?.number).map((p) => (
            <button key={p.number} type="button" className="cta2 cta-s" onClick={() => onChange({ kind: p.kind, number: p.number })}>
              {t('passUse', { name: t(`kind_${p.kind}` as Key), number: p.number })}{typeof p.left === 'number' ? ` · ${t('passLeft', { n: p.left })}` : p.validUntil ? ` · ${ddmmyyyy(new Date(Date.parse(p.validUntil) - 1).toISOString())}` : ''}
            </button>
          ))}
        </div>
      )}
      {applied && <span className="chip ok" style={{ alignSelf: 'flex-start' }}>mybuxi: {appliedText(applied)}</span>}
      {refused && <span className="chip warn" style={{ alignSelf: 'flex-start' }}>{t('passRefused', { why: refused })}</span>}
      {note && x.pass && <span className="xs subtle">{t('passRidesNote')}</span>}
    </div>
  );
}
