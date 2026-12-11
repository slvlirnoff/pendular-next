/**
 * K3 on My commute: the vehicles I declare, and the carpool opt-in profile (off by default; only
 * opted-in colleagues of my site ever see me, as first name, initial and commune).
 */
import { useEffect, useRef, useState } from 'react';
import type { CarpoolProfile, Vehicle, VehicleKind } from '@pareto/parking/types';
import { searchAddress, useI18n, useRoute, type AddressHit, TimeField, DateField } from '@pareto/parking-ui';
import { CAR_OFFER_TYPES, normalPlate, pendingCarRequest } from '@pareto/parking/contract';
import { carsOf, drives, profileBody, profileDraft, profileMissing, seatsMaxOf, shownAs, WEEKDAYS, type ProfileDraft } from '../lib/carpool.js';
import { carRow, emptyRow, isTemporaryRow, loosesCheck, motoRow, rowsOf, temporaryRow, vehiclesBody, vehiclesMissing, type VehicleRow } from '../lib/vehicles.js';
import { Chip, sayDay, useAct } from '../lib/ui.js';

/** "YYYY-MM-DD" plus n days. */
const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
import { to } from '../lib/nav.js';

/** Vehicles: plate, kind, seats. The EV wish and the carpool car come from here. */
export function VehiclesCard() {
  const res = useRoute('GET /api/me/vehicles', {});
  const offers = useRoute('GET /api/me/offers', {});
  const requests = useRoute('GET /api/me/requests', {});
  if (res.state !== 'ok') return null;
  // A car parking request still being decided keeps the car (Cyprien, 10 Dec); the API refuses it too.
  const carOffers = offers.state === 'ok' ? offers.data.filter((m) => CAR_OFFER_TYPES.includes(m.offer.type)).map((m) => m.offer) : [];
  const keepCar = requests.state === 'ok' && res.data.some((v) => v.kind !== 'motorbike') && pendingCarRequest(requests.data.map((x) => x.request), carOffers, requests.data[0]?.request.employeeId ?? '');
  return <VehiclesForm saved={res.data} keepCar={keepCar} />;
}

/** The car kinds a car row can take (the motorbike has its own row). */
const CAR_KINDS: VehicleKind[] = ['car', 'ev', 'phev'];

function VehiclesForm({ saved, keepCar }: { saved: Vehicle[]; keepCar: boolean }) {
  const { t, lang } = useI18n();
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const [rows, setRows] = useState<VehicleRow[]>(() => rowsOf(saved));
  const [editing, setEditing] = useState(false);
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, run } = useAct();
  useEffect(() => {
    if (!editing) setRows(rowsOf(saved));
  }, [saved, editing]);
  const miss = vehiclesMissing(rows, keepCar);
  const set = (i: number, p: Partial<VehicleRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p, ...(p.kind || p.plate ? { checked: false } : {}) } : r)));
  const save = () => {
    setTried(true);
    if (miss.length) return;
    // R4 (T-03): the saved line names what changed: a car for some days and its dates, new plates, or nothing for the gate.
    const before = new Set(saved.map((v) => normalPlate(v.plate)));
    const fresh = rows.filter((r) => !before.has(normalPlate(r.plate)));
    const temp = fresh.find((r) => isTemporaryRow(r) && r.from && r.until);
    const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const said = temp
      ? t('m.r4.veh.savedTemp', { plate: normalPlate(temp.plate), d0: sayDay(temp.from! > tomorrow ? temp.from! : tomorrow, lang), d1: sayDay(temp.until!, lang) })
      : fresh.length
        ? t('m.b8.veh.saved', { day: sayDay(tomorrow, lang) })
        : t('m.r4.veh.savedKind');
    void run((c) => c.call('PUT /api/me/vehicles', { body: vehiclesBody(rows) }), () => {
      setEditing(false);
      setTried(false);
      setDone(said);
    });
  };
  return (
    <section className="pd-card me-stack" aria-labelledby="veh-title" id="vehicles">
      <div className="me-opt-head">
        <b id="veh-title">{t('m.veh.title')}</b>
        {!editing ? (
          <button className="pd-btn" onClick={() => (setEditing(true), setDone(null))}>
            {t('m.veh.edit')}
          </button>
        ) : null}
      </div>
      {!editing ? (
        saved.length ? (
          <ul className="me-ul">
            {saved.map((v) => (
              <li key={v.plate}>
                {t('m.veh.line', { plate: v.plate, kind: t(`m.veh.kind.${v.kind}`) })}
                {v.from && v.until ? ` · ${t('m.b3.veh.span', { d0: sayDay(v.from, lang), d1: sayDay(v.until, lang) })}` : ''}
                {v.seats ? ` · ${t('m.veh.seatsN', { n: v.seats })}` : ''}
                {v.checkedAt ? <span className="pd-k"> · {t('m.veh.checked')}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <span className="pd-k">{t('m.veh.none')}</span>
        )
      ) : null}
      {/* R4 (T-03): a car for some days is added from the list, not only after Change. */}
      {!editing && saved.filter((v) => v.from || v.until).length < 3 ? (
        <div className="me-row">
          <button className="pd-btn" onClick={() => (setRows([...rowsOf(saved), temporaryRow(today, addDaysIso(today, 6))]), setEditing(true), setDone(null))} data-testid="veh-add-temp">
            {t('m.b3.veh.addTemp')}
          </button>
        </div>
      ) : null}
      {!editing ? null : (
        <form
          className="me-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {rows.map((r, i) => {
            const moto = r.kind === 'motorbike';
            const temp = isTemporaryRow(r);
            const locked = !moto && !temp && keepCar;
            return (
              <fieldset key={i} className="me-veh-row">
                <label>
                  <span>{moto ? t('m.veh.moto') : temp ? t('m.b3.veh.temp') : t('m.veh.kind')}</span>
                  {moto ? null : (
                    <select className="pd-select" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as VehicleKind })}>
                      {CAR_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`m.veh.kind.${k}`)}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
                <label>
                  <span>{t('m.form.plate')}</span>
                  <input value={r.plate} placeholder="VD 123456" autoComplete="off" onChange={(e) => set(i, { plate: e.target.value })} />
                </label>
                {!moto ? (
                  <label className="me-veh-seats">
                    <span>{t('m.veh.seats')}</span>
                    <input type="number" min={1} max={9} value={r.seats} placeholder="5" onChange={(e) => set(i, { seats: e.target.value })} />
                  </label>
                ) : (
                  <span />
                )}
                {locked ? (
                  <span />
                ) : (
                  <button type="button" className="pd-btn me-veh-x" title={t('m.form.remove')} aria-label={t('m.form.remove')} onClick={() => setRows(rows.filter((_, j) => j !== i))} data-testid="veh-remove">
                    ×
                  </button>
                )}
                {temp ? (
                  <div className="me-row me-veh-note">
                    <label>
                      <span>{t('m.b3.veh.from')}</span>
                      <DateField value={r.from ?? ''} min={today} onChange={(e) => set(i, { from: e.target.value })} />
                    </label>
                    <label>
                      <span>{t('m.b3.veh.until')}</span>
                      <DateField value={r.until ?? ''} min={r.from || today} onChange={(e) => set(i, { until: e.target.value })} />
                    </label>
                  </div>
                ) : null}
                {temp ? <small className="pd-k me-veh-note">{t('m.b3.veh.tempHelp')}</small> : null}
                {loosesCheck(r, saved) ? <small className="pd-k me-veh-note">{t('m.veh.recheck')}</small> : null}
                {locked ? <small className="pd-k me-veh-note">{t('m.veh.keepCar')}</small> : null}
              </fieldset>
            );
          })}
          <div className="me-row">
            {carRow(rows) < 0 ? (
              <button type="button" className="pd-btn" onClick={() => setRows([emptyRow('car'), ...rows])}>
                {t('m.veh.addCar')}
              </button>
            ) : null}
            {motoRow(rows) < 0 ? (
              <button type="button" className="pd-btn" onClick={() => setRows([...rows, emptyRow('motorbike')])}>
                {t('m.veh.addMoto')}
              </button>
            ) : null}
            {rows.filter(isTemporaryRow).length < 3 ? (
              <button type="button" className="pd-btn" onClick={() => setRows([...rows, temporaryRow(today, addDaysIso(today, 6))])}>
                {t('m.b3.veh.addTemp')}
              </button>
            ) : null}
          </div>
          <small className="pd-k">{t('m.veh.one')} {t('m.r4.veh.tempMax')}</small>
          <small className="pd-k">{t('m.veh.help')}</small>
          {tried && miss.length ? (
            <ul className="me-ul pd-error" role="alert">
              {miss.map((k) => (
                <li key={k}>{t(k)}</li>
              ))}
            </ul>
          ) : null}
          {error ? <p className="pd-error">{error}</p> : null}
          <div className="me-row">
            <button className="pd-btn pri" type="submit" disabled={busy}>
              {t('m.veh.save')}
            </button>
            <button type="button" className="pd-btn" onClick={() => (setEditing(false), setTried(false))}>
              {t('m.veh.cancel')}
            </button>
          </div>
        </form>
      )}
      {done ? (
        <span className="pd-k" role="status">
          {/* B8 (Y9, E-06): when the barrier knows the new plate (from tomorrow, as on the gate list). */}
          {done}
        </span>
      ) : null}
    </section>
  );
}

/** "I'm open to carpooling": the switch, then role, car, days, times and pick-up, and what others see. */
export function CarpoolProfileCard({ arrive, firstName, lastName, town }: { arrive?: { from: string; to: string }; firstName: string; lastName: string; town: string }) {
  const profile = useRoute('GET /api/me/carpool/profile', {});
  const vehicles = useRoute('GET /api/me/vehicles', {});
  if (profile.state !== 'ok' || vehicles.state !== 'ok') return null;
  return <ProfileForm saved={profile.data} vehicles={vehicles.data} arrive={arrive} who={shownAs(firstName, lastName)} town={town} />;
}

function ProfileForm({ saved, vehicles, arrive, who, town }: { saved: CarpoolProfile | null; vehicles: Vehicle[]; arrive?: { from: string; to: string }; who: string; town: string }) {
  const { t } = useI18n();
  const [d, setD] = useState<ProfileDraft>(() => profileDraft(saved, vehicles, arrive));
  const [tried, setTried] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const { busy, error, run } = useAct();
  const cars = carsOf(vehicles);
  const miss = profileMissing(d, vehicles);
  const set = (p: Partial<ProfileDraft>) => (setD({ ...d, ...p }), setSaid(null));
  const save = (next: ProfileDraft, msg: string) => {
    setTried(true);
    if (profileMissing(next, vehicles).length) return;
    void run((c) => c.call('PUT /api/me/carpool/profile', { body: profileBody(next, vehicles) }), () => {
      setTried(false);
      setSaid(msg);
    });
  };
  const toggle = (on: boolean) => {
    const next = { ...d, optedIn: on };
    setD(next);
    // Turning it off takes effect at once (out of every match); turning it on waits for Save.
    if (!on && saved?.optedIn) save(next, t('m.cpp.savedOff'));
    else setSaid(null);
  };
  const car = cars.find((v) => v.plate === d.plate) ?? cars[0];
  return (
    <section className="pd-card me-stack" aria-labelledby="cpp-title" id="carpool-profile">
      <div className="me-opt-head">
        <b id="cpp-title">{t('m.cpp.title')}</b>
        <span className="pd-pill" style={{ background: saved?.optedIn ? 'var(--accent-tint)' : 'var(--bg-alt)', color: saved?.optedIn ? 'var(--accent)' : 'var(--text-muted)' }}>
          {t(saved?.optedIn ? 'm.cpp.on' : 'm.cpp.off')}
        </span>
      </div>
      <label className="me-check">
        <input type="checkbox" role="switch" checked={d.optedIn} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span>
          <b>{t('m.cpp.switch')}</b>
          <br />
          <span className="pd-k">{t('m.cpp.switchHelp')}</span>
        </span>
      </label>
      {d.optedIn ? (
        <form
          className="me-form"
          onSubmit={(e) => {
            e.preventDefault();
            save(d, t('m.cpp.saved'));
          }}
        >
          <fieldset>
            <legend>{t('m.cpp.role')}</legend>
            <div className="me-row" role="group" aria-label={t('m.cpp.role')}>
              {(['driver', 'passenger', 'either'] as const).map((r) => (
                <Chip key={r} on={d.role === r} onClick={() => set({ role: r })}>
                  {t(`m.cpp.role.${r}`)}
                </Chip>
              ))}
            </div>
          </fieldset>
          {drives(d.role) ? (
            cars.length ? (
              <>
                {cars.length > 1 ? (
                  <label>
                    <span>{t('m.cpp.car')}</span>
                    <select className="pd-select" value={d.plate} onChange={(e) => set({ plate: e.target.value })}>
                      {cars.map((v) => (
                        <option key={v.plate} value={v.plate}>
                          {t('m.veh.line', { plate: v.plate, kind: t(`m.veh.kind.${v.kind}`) })}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className="pd-k">{t('m.cpp.carOne', { plate: car!.plate })}</span>
                )}
                <label>
                  <span>{t('m.cpp.seats')}</span>
                  <input type="number" min={1} max={seatsMaxOf(car)} value={d.seatsOffered} onChange={(e) => set({ seatsOffered: Math.max(1, Math.min(seatsMaxOf(car), Number(e.target.value) || 1)) })} />
                  <small className="pd-k">{t('m.cpp.seatsHelp', { n: seatsMaxOf(car) })}</small>
                </label>
              </>
            ) : (
              <div className="pd-banner">
                {t('m.cpp.noCar')} <a href={to.vehicles()}>{t('m.cpp.addCar')}</a>
              </div>
            )
          ) : null}
          <fieldset>
            <legend>{t('m.cpp.days')}</legend>
            <div className="me-row" role="group" aria-label={t('m.cpp.days')}>
              {WEEKDAYS.map((w) => (
                <Chip key={w} on={d.days.includes(w)} onClick={() => set({ days: d.days.includes(w) ? d.days.filter((x) => x !== w) : [...d.days, w] })}>
                  {t(`m.cpp.day.${w}`)}
                </Chip>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('m.cpp.arrive')}</legend>
            <div className="me-row">
              <TimeField aria-label={t('m.cpp.from')} value={d.arriveFrom} onChange={(e) => set({ arriveFrom: e.target.value })} />
              <span>–</span>
              <TimeField aria-label={t('m.cpp.to')} value={d.arriveTo} onChange={(e) => set({ arriveTo: e.target.value })} />
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('m.cpp.depart')}</legend>
            <div className="me-row">
              <TimeField aria-label={t('m.cpp.from')} value={d.departFrom} onChange={(e) => set({ departFrom: e.target.value })} />
              <span>–</span>
              <TimeField aria-label={t('m.cpp.to')} value={d.departTo} onChange={(e) => set({ departTo: e.target.value })} />
            </div>
          </fieldset>
          {d.role !== 'driver' ? (
            <fieldset>
              <legend>{t('m.cpp.pickUp')}</legend>
              <label className="me-check" style={{ alignItems: 'center' }}>
                <input type="radio" name="pickup" checked={d.pickUp === 'home'} onChange={() => set({ pickUp: 'home' })} />
                <span>{t('m.cpp.pickUp.home')}</span>
              </label>
              <label className="me-check" style={{ alignItems: 'center' }}>
                <input type="radio" name="pickup" checked={d.pickUp === 'station'} onChange={() => set({ pickUp: 'station' })} />
                <span>{t('m.cpp.pickUp.station')}</span>
              </label>
              {d.pickUp === 'station' ? <PlaceSearch name={d.pickUpName} onPick={(h) => set({ pickUpName: h.label, pickUpAt: { lat: h.lat, lon: h.lon } })} /> : null}
            </fieldset>
          ) : null}
          <div className="pd-banner" aria-label={t('m.cpp.othersSee')}>
            <b>{t('m.cpp.othersSee')}</b> {t('m.cpp.othersSeeLine', { name: who, town })}
            <br />
            {t('m.cpp.othersNever')}
          </div>
          {tried && miss.length ? (
            <ul className="me-ul pd-error" role="alert">
              {miss.map((k) => (
                <li key={k}>{t(k)}</li>
              ))}
            </ul>
          ) : null}
          {error ? <p className="pd-error">{error}</p> : null}
          <div className="me-row">
            <button className="pd-btn pri" type="submit" disabled={busy}>
              {t(saved?.optedIn ? 'm.cpp.save' : 'm.cpp.saveOn')}
            </button>
            
          </div>
        </form>
      ) : (
        <span className="pd-k">{t('m.cpp.offHelp')}</span>
      )}
      {said ? (
        <span className="pd-k" role="status">
          {said}
        </span>
      ) : null}
      {!d.optedIn && error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}

/** A station or P+R picked from the Swiss address search (only the typed text goes out). */
function PlaceSearch({ name, onPick }: { name: string; onPick(h: AddressHit): void }) {
  const { t } = useI18n();
  const [q, setQ] = useState(name);
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [failed, setFailed] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => {
    if (q === name || q.trim().length < 3) return setHits([]);
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    const id = setTimeout(() => {
      searchAddress(q, c.signal)
        .then((h) => (setHits(h), setFailed(false)))
        .catch(() => !c.signal.aborted && setFailed(true));
    }, 250);
    return () => clearTimeout(id);
  }, [q, name]);
  return (
    <label>
      <span>{t('m.cpp.pickUpName')}</span>
      <input value={q} placeholder={t('m.cpp.pickUpPlaceholder')} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      {hits.length ? (
        <ul className="me-ul" role="listbox">
          {hits.map((h) => (
            <li key={h.label}>
              <button type="button" className="pd-btn" onClick={() => (onPick(h), setQ(h.label), setHits([]))}>
                {h.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {failed ? <small className="pd-error">{t('m.cpp.searchFailed')}</small> : null}
    </label>
  );
}
