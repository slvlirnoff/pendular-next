/**
 * F10 / V1 (A16): add a pool vehicle, change it (place, price, keys, MFK and service dates, tyres),
 * or retire it. Retiring a vehicle with bookings is refused by the API: take it off service until
 * further notice first, which moves them.
 */
import { useState } from 'react';
import type { FleetVehicleBody } from '@pareto/parking/contract';
import { categoryLabel } from '@pareto/parking/contract';
import { companyConfigOf, poolPurposeOf, travelPolicyOf, type FleetVehicle, type FleetVehicleKind, type VehicleEnergy, type VehicleKeys } from '@pareto/parking';
import { href, useApi, useI18n, DateField } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';
import { useCompany } from '../../lib/data.js';

const KINDS: FleetVehicleKind[] = ['car', 'ev', 'van', 'ebike', 'cargoBike'];
const KEYS: VehicleKeys['kind'][] = ['reception', 'keyBox', 'digital'];
const TYRES = ['', 'summer', 'winter', 'allSeason'] as const;
const isBike = (k: FleetVehicleKind) => k === 'ebike' || k === 'cargoBike';
/** A typed number ("0,45" too); undefined when empty, NaN when not a number. */
const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.').trim()));
const bad = (s: string) => s.trim() !== '' && !Number.isFinite(num(s));

/** `vehicle` absent = a new one. `onDone(id)` after saving. */
export function VehicleForm({ vehicle, onDone }: { vehicle?: FleetVehicle; onDone(id?: string): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const company = useCompany();
  const policy = company ? travelPolicyOf(companyConfigOf(company.company)) : null;
  const v = vehicle;
  const [name, setName] = useState(v?.name ?? '');
  const [plate, setPlate] = useState(v?.plate ?? '');
  const [kind, setKind] = useState<FleetVehicleKind>(v?.kind ?? 'car');
  // Fleet screens: what a car or van runs on (the EV tag); bikes have none.
  const [energy, setEnergy] = useState<VehicleEnergy | ''>(v?.energy ?? (v?.kind === 'ev' ? 'electric' : ''));
  const [categoryId, setCategoryId] = useState(v?.categoryId ?? '');
  const [siteId, setSiteId] = useState(v?.siteId ?? '');
  const [carParkId, setCarParkId] = useState(v?.carParkId ?? '');
  const [space, setSpace] = useState(v?.space ?? '');
  const [seats, setSeats] = useState(v?.seats ? String(v.seats) : '');
  const [range, setRange] = useState(v?.rangeKm ? String(v.rangeKm) : '');
  const [perKm, setPerKm] = useState(v ? String(v.internalPrice.perKmChf) : '0.45');
  const [keys, setKeys] = useState<VehicleKeys['kind']>(v?.keys.kind ?? 'keyBox');
  const [box, setBox] = useState(v?.keys.box ?? '');
  const [mfk, setMfk] = useState(v?.mfkDue ?? '');
  const [serviceOn, setServiceOn] = useState(v?.serviceDue?.on ?? '');
  const [serviceKm, setServiceKm] = useState(v?.serviceDue?.atKm ? String(v.serviceDue.atKm) : '');
  const [tyres, setTyres] = useState<(typeof TYRES)[number]>(v?.tyres ?? '');
  const [odometer, setOdometer] = useState(v ? String(v.odometerKm) : '0');
  const [note, setNote] = useState(v?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  if (!company || !policy) return null;
  const badNumber = [seats, range, serviceKm, odometer].some(bad) || !Number.isFinite(num(perKm) ?? NaN) || (num(perKm) ?? 0) < 0;
  const categories = policy.categories.filter((c) => c.kind === kind);
  const cats = categories.length ? categories : policy.categories;
  const sites = company.sites;
  const site = siteId || sites[0]?.id || '';
  const carParks = company.carParks.filter((c) => c.siteId === site);
  const cp = carParkId && carParks.some((c) => c.id === carParkId) ? carParkId : (carParks[0]?.id ?? '');
  const cat = categoryId && cats.some((c) => c.id === categoryId) ? categoryId : (cats[0]?.id ?? '');
  // Cars and vans hold a space of the car park's fleet pool; bikes stand at a rack.
  const fleetPool = isBike(kind) ? undefined : company.pools.find((p) => p.carParkId === cp && poolPurposeOf(p) === 'fleet');

  const body = (status: FleetVehicle['status']): FleetVehicleBody => {
    // Bikes have no km service (the input is hidden): only the date stays.
    const atKm = isBike(kind) ? undefined : num(serviceKm);
    const serviceDue = serviceOn || atKm !== undefined ? { ...(serviceOn ? { on: serviceOn } : {}), ...(atKm !== undefined ? { atKm } : {}) } : undefined;
    const { id: _id, odometerKm: _o, energyPct: _e, bookableByText: _b, ...keep } = v ?? ({} as Partial<FleetVehicle>);
    return {
      ...keep,
      name: name.trim(),
      ...(plate.trim() && !isBike(kind) ? { plate: plate.trim() } : { plate: null }),
      kind,
      ...(energy && !isBike(kind) ? { energy } : { energy: null }),
      categoryId: cat,
      siteId: site,
      carParkId: cp,
      ...(isBike(kind) ? { poolId: null } : v?.carParkId === cp && v.poolId ? { poolId: v.poolId } : fleetPool ? { poolId: fleetPool.id } : { poolId: null }),
      ...(space.trim() ? { space: space.trim() } : { space: null }),
      ...(num(seats) && !isBike(kind) ? { seats: num(seats)! } : { seats: null }),
      ...(num(range) ? { rangeKm: num(range)! } : { rangeKm: null }),
      features: v?.features ?? [],
      internalPrice: { ...(v?.internalPrice ?? {}), perKmChf: num(perKm) ?? 0 },
      keys: { ...(v?.keys?.where ? { where: v.keys.where } : {}), kind: keys, ...(box.trim() ? { box: box.trim() } : {}) },
      ...(mfk && !isBike(kind) ? { mfkDue: mfk } : { mfkDue: null }),
      serviceDue: serviceDue ?? null,
      ...(tyres && !isBike(kind) ? { tyres } : { tyres: null }),
      ...(note.trim() ? { note: note.trim() } : { note: null }),
      status,
      odometerKm: num(odometer) ?? 0,
    } as FleetVehicleBody;
  };
  const save = async (status: FleetVehicle['status'], statusOnly = false) => {
    setError(null);
    setBusy(true);
    try {
      // Retire / put back changes only the status of the saved vehicle, never half-typed edits.
      const only = (x: FleetVehicle): FleetVehicleBody => {
        const { id: _i, odometerKm: _o, energyPct: _e, bookableByText: _b, ...rest } = x;
        return { ...rest, status };
      };
      const out = v
        ? await client.call('PUT /api/fleet/vehicles/:id', { params: { id: v.id }, body: statusOnly ? only(v) : body(status) })
        : await client.call('POST /api/fleet/vehicles', { body: body(status) });
      refresh();
      onDone(out.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // B2 (Y16, R9): a vehicle added by mistake can be deleted until it has bookings (the API checks).
  const remove = async () => {
    if (!v) return;
    setError(null);
    setBusy(true);
    try {
      await client.call('DELETE /api/fleet/vehicles/:id', { params: { id: v.id } });
      refresh();
      onDone();
      location.hash = href('fleet-vehicles');
    } catch (e) {
      setError(errorText(e));
      setAsking(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="pd-card"
      aria-label={v ? t('d.fx.v.edit') : t('d.fx.v.add')}
      style={{ display: 'flex', flexDirection: 'column', gap: 10, border: '1.5px solid var(--accent, #1D4ED8)' }}
      onSubmit={(e) => {
        e.preventDefault();
        void save(v?.status ?? 'active');
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 15 }}>{v ? t('d.fx.v.edit') : t('d.fx.v.add')}</div>
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.name')}</span>
          <input className="dk-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="VW ID.3" />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.kind')}</span>
          <select className="pd-select" value={kind} onChange={(e) => setKind(e.target.value as FleetVehicleKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`d.fx.v.kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
        {isBike(kind) ? null : (
          <label className="dk-field">
            <span className="pd-k">{t('d.fs.energy')}</span>
            <select className="pd-select" value={energy} onChange={(e) => setEnergy(e.target.value as VehicleEnergy | '')}>
              <option value="">–</option>
              {(['electric', 'hybrid', 'petrol', 'diesel'] as const).map((x) => (
                <option key={x} value={x}>
                  {t(`d.fs.energy.${x}`)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.category')}</span>
          <select className="pd-select" value={cat} onChange={(e) => setCategoryId(e.target.value)}>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {categoryLabel(c, lang)}
              </option>
            ))}
          </select>
        </label>
        {isBike(kind) ? null : (
          <label className="dk-field">
            <span className="pd-k">{t('d.fx.v.plate')}</span>
            <input className="dk-input" value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="VD 000 000" />
          </label>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.site')}</span>
          <select className="pd-select" value={site} onChange={(e) => setSiteId(e.target.value)}>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.carPark')}</span>
          <select className="pd-select" value={cp} onChange={(e) => setCarParkId(e.target.value)}>
            {carParks.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{isBike(kind) ? t('d.fx.v.rack') : t('d.fx.v.space')}</span>
          <input className="dk-input" value={space} onChange={(e) => setSpace(e.target.value)} placeholder={isBike(kind) ? 'rack 1' : 'F7'} />
        </label>
        {isBike(kind) ? null : (
          <label className="dk-field">
            <span className="pd-k">{t('d.fx.v.seats')}</span>
            <input className="dk-input" inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} />
          </label>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.range')}</span>
          <input className="dk-input" inputMode="numeric" value={range} onChange={(e) => setRange(e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.perKm')}</span>
          <input className="dk-input" inputMode="decimal" required value={perKm} onChange={(e) => setPerKm(e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.keys')}</span>
          <select className="pd-select" value={keys} onChange={(e) => setKeys(e.target.value as VehicleKeys['kind'])}>
            {KEYS.map((k) => (
              <option key={k} value={k}>
                {t(`d.fx.v.keys.${k}`)}
              </option>
            ))}
          </select>
        </label>
        {keys === 'keyBox' ? (
          <label className="dk-field">
            <span className="pd-k">{t('d.fx.v.box')}</span>
            <input className="dk-input" value={box} onChange={(e) => setBox(e.target.value)} />
          </label>
        ) : null}
        {isBike(kind) ? null : (
          <label className="dk-field">
            <span className="pd-k">{t('d.fx.v.mfk')}</span>
            <DateField className="dk-input" value={mfk} onChange={(e) => setMfk(e.target.value)} />
          </label>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.serviceOn')}</span>
          <DateField className="dk-input" value={serviceOn} onChange={(e) => setServiceOn(e.target.value)} />
        </label>
        {isBike(kind) ? null : (
          <label className="dk-field">
            <span className="pd-k">{t('d.fx.v.serviceKm')}</span>
            <input className="dk-input" inputMode="numeric" value={serviceKm} onChange={(e) => setServiceKm(e.target.value)} />
          </label>
        )}
        {isBike(kind) ? null : (
          <label className="dk-field">
            <span className="pd-k">{t('d.fx.v.tyres')}</span>
            <select className="pd-select" value={tyres} onChange={(e) => setTyres(e.target.value as (typeof TYRES)[number])}>
              {TYRES.map((k) => (
                <option key={k || 'none'} value={k}>
                  {k ? t(`d.fx.v.tyres.${k}`) : '–'}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.fx.v.odometer')}</span>
          <input className="dk-input" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(e.target.value)} />
        </label>
        <label className="dk-field" style={{ gridColumn: '1 / -1' }}>
          <span className="pd-k">{t('d.fl.note')}</span>
          <input className="dk-input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {!isBike(kind) && !fleetPool && !(v?.carParkId === cp && v.poolId) ? <p className="pd-k">{t('d.fx.v.noPool')}</p> : null}
      {badNumber ? <p className="pd-error">{t('d.fx.v.badNumber')}</p> : null}
      {error ? (
        <p role="alert" className="pd-banner">
          {error}
        </p>
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span>
          {v && v.status === 'active' ? (
            <button type="button" className="pd-btn" disabled={busy} onClick={() => void save('retired', true)}>
              {t('d.fx.v.retire')}
            </button>
          ) : null}
          {v && v.status === 'retired' ? (
            <button type="button" className="pd-btn" disabled={busy} onClick={() => void save('active', true)}>
              {t('d.fx.v.reactivate')}
            </button>
          ) : null}
          {v ? (
            asking ? (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 8 }}>
                <b>{t('d.b2.fleet.deleteAsk', { name: v.name })}</b>
                <button type="button" className="pd-btn" disabled={busy} onClick={() => void remove()}>
                  {t('d.b2.fleet.delete')}
                </button>
                <button type="button" className="pd-btn dk-link" onClick={() => setAsking(false)}>
                  {t('d.fl.close')}
                </button>
              </span>
            ) : (
              <button type="button" className="pd-btn dk-link" style={{ marginLeft: 8 }} title={t('d.b2.fleet.deleteHint')} disabled={busy} onClick={() => setAsking(true)}>
                {t('d.b2.fleet.delete')}
              </button>
            )
          ) : null}
        </span>
        <span style={{ display: 'flex', gap: 8 }}>
          {v ? null : (
            <a className="pd-btn" href={href('fleet-vehicles')} onClick={() => onDone()}>
              {t('d.fl.close')}
            </a>
          )}
          {v ? (
            <button type="button" className="pd-btn" onClick={() => onDone()}>
              {t('d.fl.close')}
            </button>
          ) : null}
          <button type="submit" className="pd-btn pri" disabled={busy || !name.trim() || !cat || !cp || badNumber}>
            {t('d.fx.v.save')}
          </button>
        </span>
      </div>
    </form>
  );
}
