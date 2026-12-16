import { useCallback, useEffect, useState } from 'react';
import { api, keepToken, type BasketView, type RideOption, type Traveller } from '../api';
import { Link, useApp } from '../App';
import { DateText } from '../components/Fields';
import { SegmentRow } from '../components/SegmentRow';
import { chf, countdown, day, hm } from '../format';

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
  const [contact, setContact] = useState({ firstName: '', lastName: '', email: '', email2: '', phone: '', accept: false });
  const [busy, setBusy] = useState(false);
  const [rides, setRides] = useState<{ seg: string; options: RideOption[] } | null>(null);
  const [saved, setSaved] = useState<Traveller[]>([]);
  const now = useNow();

  useEffect(() => setPanelBasket(id), [id, setPanelBasket]);
  useEffect(() => refreshMe(), [refreshMe]);
  useEffect(() => {
    if (customer) api.companions().then((r) => setSaved(r.companions)).catch(() => setSaved([]));
  }, [customer]);
  useEffect(() => {
    if (!b) return;
    if (b.status === 'confirmed' || b.status === 'failed' || b.status === 'refunded') go(`/order/${b.id}`);
    setTravellers((cur) =>
      cur.length
        ? cur
        : b.travellers.length
          ? b.travellers
          : b.party?.length
            ? b.party.map((p, i) => ({ ...blank(i + 1), card: p.card, ...(i === 0 && customer?.birthDate ? { firstName: customer.firstName, lastName: customer.lastName, birthDate: customer.birthDate } : {}) }))
            : [blank(1)],
    );
    setContact((c) => {
      const who = b.customer ?? customer;
      return c.email || c.firstName
        ? c
        : { ...c, firstName: who?.firstName ?? '', lastName: who?.lastName ?? '', email: who?.email ?? '', email2: who?.email ?? '', phone: who?.phone ?? '' };
    });
  }, [b, customer, go]);

  if (err) return <div className="notice warn">{err === 'notFound' ? t('notFound') : t('error', { msg: err })}</div>;
  if (!b) return <p className="muted">{t('loading')}</p>;

  const run = async (fn: () => Promise<BasketView>, after?: (x: BasketView) => void) => {
    setBusy(true);
    setErr('');
    try {
      const x = await fn();
      setB(x);
      after?.(x);
    } catch (e) {
      setErr((e as Error).message);
      void api.basket(id).then(setB).catch(() => undefined);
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
  const travellersOk = travellers.length > 0 && travellers.every((x) => x.firstName.trim() && x.lastName.trim() && /^\d{4}-\d{2}-\d{2}$/.test(x.birthDate));
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email.trim()) && contact.email.trim() === contact.email2.trim();
  const contactOk = !!contact.firstName.trim() && !!contact.lastName.trim() && emailOk;
  const contactBody = { firstName: contact.firstName.trim(), lastName: contact.lastName.trim(), email: contact.email.trim(), ...(contact.phone.trim() ? { phone: contact.phone.trim() } : {}) };
  const first = b.segments[0];
  const last = b.segments[b.segments.length - 1];
  const setT = (i: number, k: keyof Traveller, v: string) => setTravellers((ts) => ts.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  async function toPayment() {
    await run(
      async () => {
        // The contact goes with the travellers: the gateways record the person booking on the hold (OSDM purchaser).
        await api.travellers(id, travellers, contactBody);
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
      {first && last && (
        <div className="stack-4">
          <h1>{first.from.name} → {last.to.name}</h1>
          <p className="muted" style={{ margin: 0 }}>{day(first.departure, lang)}, <span className="tab">{hm(first.departure)} → {hm(last.arrival)}</span></p>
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
                  <h2>{t('travellers')}</h2>
                  {customer ? (
                    <span className="small muted">{t('signedInAs', { name: `${customer.firstName} ${customer.lastName}` })}</span>
                  ) : (
                    <span className="row small">
                      <a className="cta2 cta-s" href={api.loginUrl(`/basket/${id}`, id, lang)}>{t('signIn')}</a>
                      <span className="subtle">{t('later')}</span>
                    </span>
                  )}
                </div>
                <span className="small muted">{t('travellersHint')}</span>
                {saved.some((c) => !travellers.some((x) => x.companionId === c.id)) && (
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
                  const group = age === null ? null : age < 6 ? 'ageUnder6' : age < 16 ? 'ageYouth' : 'ageAdult';
                  return (
                  <div key={i} className="grid2">
                    {travellers.length > 1 && <span className="lbl span2">{i + 1}. {group ? t(group) : t('travellers')}</span>}
                    <label className="field">{t('firstName')}<input value={x.firstName} autoComplete="given-name" onChange={(e) => setT(i, 'firstName', e.target.value)} /></label>
                    <label className="field">{t('lastName')}<input value={x.lastName} autoComplete="family-name" onChange={(e) => setT(i, 'lastName', e.target.value)} /></label>
                    <label className="field">{t('birthDate')}<DateText value={x.birthDate} onChange={(v) => setT(i, 'birthDate', v)} /></label>
                    <label className="field">{t('reduction')}
                      <select value={x.card} onChange={(e) => setT(i, 'card', e.target.value)}>
                        <option value="none">{t('cardNone')}</option>
                        <option value="half-fare">{t('cardHalf')}</option>
                        <option value="ga">{t('cardGa')}</option>
                        {(x.card === 'junior' || group === 'ageYouth') && <option value="junior">{t('cardJunior')}</option>}
                      </select>
                    </label>
                    {group === 'ageUnder6' && <span className="xs subtle span2">{t('ageInfant')}</span>}
                    {travellers.length > 1 && (
                      <div className="span2"><button type="button" className="linkbtn" onClick={() => setTravellers((ts) => ts.filter((_, j) => j !== i))}>{t('removeTraveller')}</button></div>
                    )}
                  </div>
                  );
                })}
                <div className="row">
                  <button type="button" className="linkbtn" onClick={() => setTravellers((ts) => [...ts, blank(ts.length + 1)])}>{t('addTraveller')}</button>
                  {dirty && travellersOk && <button type="button" className="cta2 cta-s" disabled={busy} onClick={() => void run(() => api.travellers(id, travellers))}>{t('updatePrices')}</button>}
                </div>
              </section>
              <section className="card card-pad">
                <h2>{t('booker')}</h2>
                <span className="small muted">{t('bookerHint')}</span>
                <div className="grid2">
                  <label className="field">{t('firstName')}<input value={contact.firstName} autoComplete="given-name" readOnly={!!customer} onChange={(e) => setContact({ ...contact, firstName: e.target.value })} /></label>
                  <label className="field">{t('lastName')}<input value={contact.lastName} autoComplete="family-name" readOnly={!!customer} onChange={(e) => setContact({ ...contact, lastName: e.target.value })} /></label>
                  <label className="field">{t('email')}<input type="email" autoComplete="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></label>
                  <label className="field">{t('emailRepeat')}<input type="email" autoComplete="email" value={contact.email2} onChange={(e) => setContact({ ...contact, email2: e.target.value })} /></label>
                  <label className="field span2">{t('phone')}<input type="tel" autoComplete="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></label>
                </div>
                {contact.email2 && contact.email.trim() !== contact.email2.trim() && <div className="notice warn">{t('emailMismatch')}</div>}
              </section>
            </>
          )}
          {pay && (
            <section className="card card-pad">
              <h2>{t('payment')}</h2>
              <span className="lbl">{t('whereTickets')}</span>
              <span className="small">{b.customer ? `${b.customer.firstName} ${b.customer.lastName} · ${b.customer.email}` : contact.email}</span>
              <label className="check"><input type="checkbox" checked={contact.accept} onChange={(e) => setContact({ ...contact, accept: e.target.checked })} /> {t('accept')}</label>
              <div className="notice">
                <div className="spread"><b>{t('cardOrTwint')}</b><span className="chip">{t('stripeTest')}</span></div>
                <span className="small">{t('payNote')}</span>
              </div>
              <button type="button" className="cta" disabled={busy || !contact.accept} onClick={() => void toStripe()}>
                {t('pay', { amount: chf(b.total) })}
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
                <span>{s.kind === 'train' ? t('sumTrain', { n }) : t('sumRide', { n: s.seats ?? n })}</span>
                <span className="tab">{s.offer ? chf(s.offer.price.amount).replace('CHF ', '') : '–'}</span>
              </div>
            ))}
          </div>
          <div className="sumtotal"><span>{t('total')}</span><span className="tab">{chf(b.total)}</span></div>
          {!b.travellers.length && !b.party?.length && <span className="xs subtle">{t('previewPrice')}</span>}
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
