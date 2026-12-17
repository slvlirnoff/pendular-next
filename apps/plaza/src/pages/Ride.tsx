import { useEffect, useMemo, useState } from 'react';
import { api, type Catalogue, type CataloguePlace, type RideOption, type Zone } from '../api';
import { Link, useApp } from '../App';
import { DateField, serviceTimes, TimeField } from '../components/Fields';
import { chf, hm, minutesBetween, zurichNow } from '../format';
import { fromPlace, PICKED } from '../ridePlace';


/**
 * Book an Andermatt ride: where, when, seats → the operator's pick-ups (±15 min) → basket. The places are
 * mybuxi's virtual stops, by fare zone; the summer zones only on days of their season.
 */
/** `from` from Paths (a virtual stop: stop number, place id or "lon,lat") preselects From. */
export function RidePage({ basketId, from, fromName }: { basketId: string | null; from?: string | null; fromName?: string | null }) {
  const { t, lang, go } = useApp();
  const [places, setPlaces] = useState<CataloguePlace[]>([]);
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [hours, setHours] = useState<Zone['hours']>();
  const soon = zurichNow(60);
  soon.time = `${soon.time.slice(0, 3)}${String(Math.ceil(Number(soon.time.slice(3)) / 5) * 5 % 60).padStart(2, '0')}`;
  const [q, setQ] = useState({ from: '', to: '', date: soon.date, time: soon.time, seats: 1, luggage: false });
  const [options, setOptions] = useState<RideOption[] | null>(null);
  const [picked, setPicked] = useState<number>(-1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api
      .catalogue()
      .then((c) => {
        const ps = c.places.filter((p) => p.zone === 'gotthard');
        setCat(c);
        setHours(c.zones.find((z) => z.id === 'gotthard')?.hours);
        setPlaces(ps);
        setQ((x) => ({ ...x, from: x.from || c.defaults.from, to: x.to || c.defaults.to }));
        if (from || fromName) {
          const { picked, hit } = fromPlace(ps, from, fromName);
          if (picked) setPlaces([picked, ...ps]);
          if (hit) setQ((x) => ({ ...x, from: hit.id, to: x.to === hit.id ? ps.find((p) => p.id !== hit.id)!.id : x.to }));
        }
      })
      .catch((e: Error) => setErr(e.message));
  }, []);
  // Only the times the zone runs, and today not sooner than the booking notice (30 min, rounded up to 5).
  const times = useMemo(() => {
    const today = zurichNow(0).date;
    const now = zurichNow(30);
    // After about 23:30 the notice already ends tomorrow: today has no time left ('24:00').
    const m = now.date === today ? Math.ceil((Number(now.time.slice(0, 2)) * 60 + Number(now.time.slice(3, 5))) / 5) * 5 : 1440;
    const earliest = q.date === today ? (m < 1440 ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : '24:00') : undefined;
    return serviceTimes(q.date, hours, earliest);
  }, [q.date, hours]);
  useEffect(() => {
    if (times.length && !times.includes(q.time)) setQ((x) => ({ ...x, time: times.find((t) => t >= x.time) ?? times[0]! }));
  }, [times, q.time]);
  // Summer zones on days of their season only; a place picked on the map in Paths stays.
  const md = q.date.slice(5);
  const season = cat?.summerSeason;
  const inSeason = !season || (season.from <= season.to ? md >= season.from && md <= season.to : md >= season.from || md <= season.to);
  const shown = places.filter((p) => inSeason || !p.summer || p.id === q.from || p.id === q.to);
  const dm = (s: string) => `${s.slice(3)}.${s.slice(0, 2)}.`;
  const groups = useMemo(() => {
    const out: { label: string; items: CataloguePlace[] }[] = [];
    const picked = shown.filter((p) => !p.fareZone);
    if (picked.length) out.push({ label: '', items: picked });
    for (const z of cat?.fareZones ?? []) {
      const items = shown.filter((p) => p.fareZone === z.id);
      if (items.length) out.push({ label: z.summer ? `${z.name} *` : z.name, items });
    }
    return out;
  }, [shown, cat]);
  const outOfSeason = !inSeason && [q.from, q.to].some((id) => places.find((p) => p.id === id)?.summer);
  const options_ = (
    <>
      {groups.map((g) => (g.label ? (
        <optgroup key={g.label} label={g.label}>{g.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
      ) : g.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)))}
    </>
  );
  const set = (k: keyof typeof q, v: string | number | boolean) => {
    setQ((x) => ({ ...x, [k]: v }));
    setOptions(null);
  };

  async function check() {
    setBusy(true);
    setErr('');
    try {
      const place = (id: string) => places.find((p) => p.id === id);
      const own = (id: string) => (id === PICKED && place(id)?.coord ? { name: place(id)!.name, coord: place(id)!.coord! } : undefined);
      const fromPlace = own(q.from);
      const toPlace = own(q.to);
      const r = await api.searchRides({ from: q.from, to: q.to, date: q.date, time: q.time, seats: q.seats, ...(fromPlace ? { fromPlace } : {}), ...(toPlace ? { toPlace } : {}), ...(basketId ? { basketId } : {}) });
      setOptions(r.options);
      const asked = Date.parse(r.at);
      const free = r.options.map((o, i) => ({ i, d: Math.abs(Date.parse(o.window.start) - asked), ok: o.fits })).filter((x) => x.ok).sort((a, b) => a.d - b.d);
      setPicked(free[0]?.i ?? -1);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    const option = options?.[picked];
    if (!option) return;
    setBusy(true);
    try {
      const b = await api.addRide({ ...(basketId ? { basketId } : {}), option, seats: q.seats, ...(q.luggage ? { extras: ['luggage'] } : {}), lang });
      go(`/basket/${b.id}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="stack-4">
        <Link to="/" className="small">← {t('back')}</Link>
        <h1>{t('rideTitle')}</h1>
      </div>
      <div className="cols">
        <section className="col-main card card-pad">
          <div className="grid2">
            <label className="field">{t('from')}
              <select value={q.from} onChange={(e) => set('from', e.target.value)}>{options_}</select>
            </label>
            <label className="field">{t('to')}
              <select value={q.to} onChange={(e) => set('to', e.target.value)}>{options_}</select>
            </label>
            <DateField label={t('date')} labels={{ prev: t('prevMonth'), next: t('nextMonth') }} value={q.date} lang={lang} onChange={(v) => set('date', v)} />
            <TimeField label={t('pickupAround')} value={q.time} times={times} onChange={(v) => set('time', v)} />
            <div className="field">{t('seats')}
              <div className="seg" role="group" aria-label={t('seats')}>
                {[1, 2, 3, 4, 5, 6, 7].map((n) => <button key={n} type="button" aria-pressed={q.seats === n} onClick={() => set('seats', n)}>{n}</button>)}
              </div>
            </div>
            <label className="check" style={{ alignSelf: 'end', minHeight: 44, alignItems: 'center' }}>
              <input type="checkbox" checked={q.luggage} onChange={(e) => set('luggage', e.target.checked)} /> {t('luggage')}
            </label>
          </div>
          {season && <span className="xs subtle">* {t('summerZones', { from: dm(season.from), to: dm(season.to) })}</span>}
          {outOfSeason && season && <div className="notice warn">{t('notInSeason', { from: dm(season.from), to: dm(season.to) })}</div>}
          <div><button type="button" className="cta" disabled={busy || q.from === q.to || outOfSeason} onClick={() => void check()}>{t('check')}</button></div>
          {err && <div className="notice warn">{err}</div>}
        </section>
        <aside className="col-side card card-pad">
          <h2>{t('choosePickup')}</h2>
          {!options && <p className="muted small" style={{ margin: 0 }}>{t('ridePrompt')}</p>}
          {options && options.length === 0 && <p className="muted small" style={{ margin: 0 }}>{t('noRides')}</p>}
          {options && options.length > 0 && (
            <div className="stack-8">
              {options.map((o, i) => {
                const full = !o.fits;
                return (
                  <button key={o.tripId} type="button" className="slot" disabled={full} aria-pressed={picked === i} onClick={() => setPicked(i)}>
                    <span className="stack-4">
                      <b className="tab">{hm(o.window.start)}–{hm(o.window.end)}</b>
                      <span className="xs subtle">{t('slotPickup')} · {t('slotRide', { n: minutesBetween(o.departure, o.arrival) })}{o.seats !== undefined && !full ? ` · ${t('seatsLeft', { n: o.seats })}` : ''}</span>
                      {(o.walk?.toPickup || o.walk?.fromDropOff) && (
                        <span className="xs subtle">
                          {[o.walk.toPickup ? `${t('walkToStop', { n: o.walk.toPickup.minutes })} ${o.from.name}` : '', o.walk.fromDropOff ? `${t('walkFromStop', { n: o.walk.fromDropOff.minutes })} ${o.to.name}` : ''].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                    <span className={full ? 'chip' : 'chip ok'}>{full ? t('full') : t('available')}</span>
                  </button>
                );
              })}
              {(() => {
                // The operator's zones: CHF 8 for one, then 5 a zone (the offer in the basket prices each traveller).
                const z = options.find((o) => o.zones?.length)?.zones;
                if (!z || !cat) return null;
                const price = cat.fare.price + cat.fare.extraZone * (z.length - 1);
                return <span className="small">{t('rideFare', { price: chf(price), zones: t(z.length === 1 ? 'rideZone' : 'rideZones', { n: z.length, zones: z.map((x) => x.name).join(', ') }) })}</span>;
              })()}
              <button type="button" className="cta wide" disabled={busy || picked < 0} onClick={() => void add()}>{t('holdAndPay')}</button>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
