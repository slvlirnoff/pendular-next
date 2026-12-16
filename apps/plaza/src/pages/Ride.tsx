import { useEffect, useState } from 'react';
import { api, type CataloguePlace, type RideOption } from '../api';
import { Link, useApp } from '../App';
import { DaySelect, TimeSelect } from '../components/Fields';
import { hm, minutesBetween, zurichNow } from '../format';

/** Book an Andermatt ride: where, when, seats → the operator's pick-ups (±15 min) → basket. */
/** `from` from Paths (a virtual stop: stop number, place id or "lon,lat") preselects From. */
export function RidePage({ basketId, from, fromName }: { basketId: string | null; from?: string | null; fromName?: string | null }) {
  const { t, lang, go } = useApp();
  const [places, setPlaces] = useState<CataloguePlace[]>([]);
  const soon = zurichNow(60);
  soon.time = `${soon.time.slice(0, 3)}${String(Math.ceil(Number(soon.time.slice(3)) / 5) * 5 % 60).padStart(2, '0')}`;
  const [q, setQ] = useState({ from: 'andermatt-station', to: 'realp', date: soon.date, time: soon.time, seats: 1, luggage: false });
  const [options, setOptions] = useState<RideOption[] | null>(null);
  const [picked, setPicked] = useState<number>(-1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api
      .catalogue()
      .then((c) => {
        const ps = c.places.filter((p) => p.zone === 'gotthard');
        setPlaces(ps);
        if (from || fromName) {
          // Paths sends "lat,lon"; accept "lon,lat" too (Swiss latitudes are above 45, longitudes below 11)
          const [a1, a2] = (from ?? '').split(',').map(Number);
          const [lon, lat] = a1 && a2 && a1 > a2 ? [a2, a1] : [a1, a2];
          const near = lon && lat ? [...ps].filter((p) => p.coord).sort((a, b) => Math.hypot(a.coord![0] - lon, a.coord![1] - lat!) - Math.hypot(b.coord![0] - lon, b.coord![1] - lat!))[0] : undefined;
          const hit = ps.find((p) => p.id === from || (p.stop && p.stop === from)) ?? near ?? ps.find((p) => fromName && p.name.toLowerCase().startsWith(fromName.toLowerCase()));
          if (hit) setQ((x) => ({ ...x, from: hit.id, to: x.to === hit.id ? ps.find((p) => p.id !== hit.id)!.id : x.to }));
        }
      })
      .catch((e: Error) => setErr(e.message));
  }, []);
  const set = (k: keyof typeof q, v: string | number | boolean) => {
    setQ((x) => ({ ...x, [k]: v }));
    setOptions(null);
  };

  async function check() {
    setBusy(true);
    setErr('');
    try {
      const r = await api.searchRides({ from: q.from, to: q.to, date: q.date, time: q.time, seats: q.seats, ...(basketId ? { basketId } : {}) });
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
              <select value={q.from} onChange={(e) => set('from', e.target.value)}>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </label>
            <label className="field">{t('to')}
              <select value={q.to} onChange={(e) => set('to', e.target.value)}>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </label>
            <label className="field">{t('date')}<DaySelect value={q.date} lang={lang} onChange={(v) => set('date', v)} /></label>
            <label className="field">{t('pickupAround')}<TimeSelect value={q.time} onChange={(v) => set('time', v)} /></label>
            <div className="field">{t('seats')}
              <div className="seg" role="group" aria-label={t('seats')}>
                {[1, 2, 3, 4].map((n) => <button key={n} type="button" aria-pressed={q.seats === n} onClick={() => set('seats', n)}>{n}</button>)}
              </div>
            </div>
            <label className="check" style={{ alignSelf: 'end', minHeight: 44, alignItems: 'center' }}>
              <input type="checkbox" checked={q.luggage} onChange={(e) => set('luggage', e.target.checked)} /> {t('luggage')}
            </label>
          </div>
          <div><button type="button" className="cta" disabled={busy || q.from === q.to} onClick={() => void check()}>{t('check')}</button></div>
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
                    </span>
                    <span className={full ? 'chip' : 'chip ok'}>{full ? t('full') : t('available')}</span>
                  </button>
                );
              })}
              <button type="button" className="cta wide" disabled={busy || picked < 0} onClick={() => void add()}>{t('holdAndPay')}</button>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
