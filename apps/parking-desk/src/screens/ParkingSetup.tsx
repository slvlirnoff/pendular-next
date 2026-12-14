import { useMemo, useState } from 'react';
import type { CarPark, CarParkKind, PoolCategory, SpacePool } from '@pareto/parking';
import { spaceYearlyChfOf } from '@pareto/parking';
import type { CarParkInput, CompanySetup } from '@pareto/parking/contract';
import { CarParkSlots } from '../components/CarParkSlots.js';
import { SettingsLock } from '../components/SettingsLock.js';
import { FormActions, Panel, ScreenHead, Show, useApi, useI18n, useRoute, TimeField } from '@pareto/parking-ui';
import { CarParkMap, type MapPoint } from '../components/DeskMap.js';
import { AddressSearch } from '../components/AddressSearch.js';
import { useCallWithReason, useReadOnly } from '../lib/data.js';
import { errorText } from '../lib/errors.js';
import { fmtNum } from '../lib/format.js';
import { checkCarParkDraft } from './setupCheck.js';
import { PoolFeatures, PoolFeaturesEditor } from '../components/PoolFeatures.js';
import { featureProblems, NEW_POOL_KINDS } from '../lib/spaces.js';
import { ClosuresPanel } from './Closures.js';

export const POOL_ORDER: PoolCategory[] = ['yearly', 'occasional', 'visitor', 'carpool', 'reducedMobility', 'ev', 'motorbike', 'bike', 'reserve', 'fleet'];
export const POOL_COLOUR: Record<PoolCategory, string> = {
  yearly: 'var(--pool-yearly)',
  occasional: 'var(--pool-occasional)',
  visitor: 'var(--pool-visitor)',
  carpool: 'var(--pool-carpool)',
  reducedMobility: 'var(--pool-reduced)',
  ev: 'var(--pool-ev)',
  motorbike: 'var(--pool-motorbike)',
  bike: 'var(--pool-ev)',
  reserve: 'var(--pool-reserve)',
  fleet: 'var(--pool-reserve)',
};

/** A4: sites and car parks on a map, each car park's pools, and a form to add or change one. */
export function ParkingSetup() {
  const res = useRoute('GET /api/company', {});
  // Kept above the reload: saving reloads the company, which mounts SetupBody again.
  const [saved, setSaved] = useState<string | null>(null);
  return <Show res={res}>{(c) => <SetupBody c={c} saved={saved} setSaved={setSaved} />}</Show>;
}

function SetupBody({ c, saved, setSaved }: { c: CompanySetup; saved: string | null; setSaved(name: string | null): void }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [showMap, setShowMap] = useState(false);
  const edit = (id: string | 'new' | null) => {
    setEditing(id);
    setSaved(null);
  };
  const done = (name?: string) => {
    setEditing(null);
    setSaved(name ?? null);
  };
  const total = c.carParks.reduce((a, p) => a + p.totalSpaces, 0);
  const points = useMemo<MapPoint[]>(
    () => [...c.sites.map((s) => ({ id: s.id, location: s.location, label: s.name, kind: 'site' as const })), ...c.carParks.map((p) => ({ id: p.id, location: p.location, label: `${p.name}, ${p.totalSpaces}`, kind: 'carPark' as const }))],
    [c],
  );
  return (
    <>
      <ScreenHead
        id="A4"
        title={t('d.setup.title')}
        sub={t('d.setup.sub', { sites: c.sites.length, parks: c.carParks.length, spaces: total })}
        actions={
          <>
            <button type="button" className="pd-btn" aria-pressed={showMap} onClick={() => setShowMap((v) => !v)}>
              {showMap ? t('d.b4.setup.hideMap') : t('d.b4.setup.map')}
            </button>
            {readOnly ? (
              <span className="pd-k">{t('d.ro.setup')}</span>
            ) : (
              <button type="button" className="pd-btn pri" onClick={() => edit('new')}>
                {t('d.setup.add')}
              </button>
            )}
          </>
        }
      />
      {/* R2 (run 5 A-09): car parks and sites are settings; frozen, each change says why. */}
      <SettingsLock writersOnly />
      {/* N4a: the map is a toggle; car park cards take the full width (pools table carries the colours). */}
      {showMap ? (
        <CarParkMap
          points={points}
          selected={selected}
          onPick={(id) => {
            setSelected(id);
            document.getElementById(`cp-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }}
          height={360}
        />
      ) : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {saved ? (
            <p className="dk-note dk-ok" role="status">
              {t('d.setup.saved', { name: saved })}
            </p>
          ) : null}
          {editing === 'new' ? <CarParkForm c={c} onDone={done} /> : null}
          {c.carParks.map((p) => (
            <CarParkCard key={p.id} c={c} park={p} selected={selected === p.id} onSelect={() => setSelected(p.id)} onEdit={readOnly ? undefined : () => edit(p.id)} />
          ))}
          {editing && editing !== 'new' && c.carParks.some((p) => p.id === editing) ? <CarParkForm key={editing} c={c} park={c.carParks.find((p) => p.id === editing)!} onDone={done} /> : null}
      </div>
    </>
  );
}

function CarParkCard({ c, park, selected, onSelect, onEdit }: { c: CompanySetup; park: CarPark; selected: boolean; onSelect(): void; onEdit?: () => void }) {
  const { t, lang } = useI18n();
  const [adding, setAdding] = useState(false);
  const pools = c.pools.filter((p) => p.carParkId === park.id).sort((a, b) => POOL_ORDER.indexOf(a.category) - POOL_ORDER.indexOf(b.category));
  const site = c.sites.find((s) => s.id === park.siteId);
  const hours = park.accessHours === '24h' ? t('d.setup.h24') : t('d.setup.hours', { from: park.accessHours.from, to: park.accessHours.to });
  const inPools = pools.reduce((a, p) => a + p.spaces, 0);
  return (
    <section id={`cp-${park.id}`} className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10, outline: selected ? '2px solid var(--accent)' : undefined }} onClick={onSelect}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <h2>{park.name}</h2>
          <div className="pd-k">
            {[park.address, site?.name, hours, t('d.setup.walk', { n: park.walkToSiteMin })].filter(Boolean).join(' · ')}
          </div>
        </div>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="pd-pill" style={{ background: 'var(--bg-alt)', color: 'var(--slate)' }}>
            {t(`d.cpKind.${park.kind}`)}
          </span>
          <b>{t('d.setup.spacesN', { n: fmtNum(park.totalSpaces, lang) })}</b>
          {onEdit ? (
            <span className="pd-row" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="pd-btn pd-btn-s" onClick={() => setAdding(true)} disabled={adding}>
                {t('d.cl.add')}
              </button>
              <button type="button" className="pd-btn pd-btn-s" onClick={onEdit}>
                {t('d.edit')}
              </button>
            </span>
          ) : null}
        </span>
      </div>
      <div className="pd-bar" style={{ height: 14 }} aria-hidden="true">
        {pools.map((p) => (
          <span key={p.id} style={{ width: `${(p.spaces / Math.max(1, park.totalSpaces)) * 100}%`, background: POOL_COLOUR[p.category] }} />
        ))}
      </div>
      <PoolFeatures pools={pools} />
      {inPools !== park.totalSpaces ? <span className="pd-error">{t('d.setup.mismatch', { a: inPools, b: park.totalSpaces })}</span> : null}
      {park.notes ? <div className="pd-k">{park.notes}</div> : null}
      {/* Cyprien 10 Dec: each car park sells its own slots (linked to its site's shifts or not). */}
      <CarParkSlots c={c} park={park} />
      <ClosuresPanel c={c} park={park} readOnly={!onEdit} adding={adding} onAdding={setAdding} />
    </section>
  );
}

type PoolDraft = Omit<SpacePool, 'id' | 'carParkId'>;

function CarParkForm({ c, park, onDone }: { c: CompanySetup; park?: CarPark; onDone(savedName?: string): void }) {
  const { t, lang } = useI18n();
  const { refresh } = useApi();
  const callWithReason = useCallWithReason();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const site0 = c.sites[0]!;
  const [f, setF] = useState<Omit<CarPark, 'id'>>(
    () =>
      park ?? {
        siteId: site0.id,
        name: '',
        address: '',
        location: { ...site0.location },
        kind: 'owned',
        accessHours: { from: '06:00', to: '22:00' },
        totalSpaces: 0,
        walkToSiteMin: 2,
      },
  );
  // K4: purpose, features, unusedGoesTo, openToDaily and dailyFirst travel with the pool (they were dropped on save before).
  const [pools, setPools] = useState<PoolDraft[]>(() => c.pools.filter((p) => p.carParkId === park?.id).map(({ id: _id, carParkId: _cp, ...rest }) => rest));
  const [featuresOpen, setFeaturesOpen] = useState<number | null>(null);
  /** Pools the car park had when the form opened: their kind is shown as text, not a picker. */
  const [saved] = useState(() => new Set(c.pools.filter((p) => p.carParkId === park?.id).map((p) => p.category)));
  const inPools = pools.reduce((a, p) => a + (Number.isFinite(p.spaces) ? p.spaces : 0), 0);
  /** One pool per category: the API names pools by car park and category. */
  const unused = NEW_POOL_KINDS.find((k) => !pools.some((p) => p.category === k));
  const set = <K extends keyof Omit<CarPark, 'id'>>(k: K, v: Omit<CarPark, 'id'>[K]) => setF((x) => ({ ...x, [k]: v }));
  const problems = checkCarParkDraft({ name: f.name, totalSpaces: f.totalSpaces, pools });
  const poolProblem = (k: PoolCategory) => problems.find((p) => p.pool === k);
  const save = async () => {
    setTried(true);
    setError(null);
    // U10: a feature conflict goes to the API, which refuses it with the pool and feature named,
    // shown next to Save (it returned here silently before).
    if (problems.length) return;
    const { id: _id, ...rest } = { ...(f as CarPark) };
    const body: CarParkInput = { ...rest, totalSpaces: f.totalSpaces || inPools, pools };
    // U4: a cost taken off goes back to the company's figure (the API keeps a field the body leaves out).
    if (park?.spaceYearlyChf !== undefined && f.spaceYearlyChf === undefined) (body as { spaceYearlyChf?: number | null }).spaceYearlyChf = null;
    setBusy(true);
    try {
      // R2 (A-09): car parks are settings; frozen, the save asks why.
      const done = park ? await callWithReason('PUT /api/carparks/:id', { params: { id: park.id }, body }) : await callWithReason('POST /api/carparks', { body });
      if (!done) return;
      refresh();
      onDone(f.name);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={park ? t('d.setup.editTitle', { name: park.name }) : t('d.setup.add')}
      onClose={() => onDone()}
      testId="car-park-form"
      footer={
        <FormActions onCancel={() => onDone()} cancelLabel={t('d.cancel')}>
          <button type="submit" form="car-park-form" className="pd-btn pri" disabled={busy}>
            {t('d.save')}
          </button>
        </FormActions>
      }
    >
    <form
      id="car-park-form"
      className="pd-stack"
      aria-label={park ? t('d.setup.editTitle', { name: park.name }) : t('d.setup.add')}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.name')}</span>
          <input className="dk-input" required value={f.name} onChange={(e) => set('name', e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.site')}</span>
          <select className="pd-select" value={f.siteId} onChange={(e) => set('siteId', e.target.value)}>
            {c.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <div style={{ gridColumn: '1 / -1' }}>
          <AddressSearch label={t('d.setup.address')} value={f.address} onText={(v) => set('address', v)} onPick={(h) => setF((x) => ({ ...x, address: h.label, location: { lat: h.lat, lon: h.lon } }))} />
          <span className="pd-k">
            {fmtNum(f.location.lat, lang, 5)}, {fmtNum(f.location.lon, lang, 5)} · {t('d.addr.source')}
          </span>
        </div>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.kind')}</span>
          <select className="pd-select" value={f.kind} onChange={(e) => set('kind', e.target.value as CarParkKind)}>
            {(['owned', 'rented', 'external'] as CarParkKind[]).map((k) => (
              <option key={k} value={k}>
                {t(`d.cpKind.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.walkMin')}</span>
          <input className="dk-input" type="number" min={0} value={f.walkToSiteMin} onChange={(e) => set('walkToSiteMin', Number(e.target.value))} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.access')}</span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" aria-label={t('d.setup.h24')} checked={f.accessHours === '24h'} onChange={(e) => set('accessHours', e.target.checked ? '24h' : { from: '06:00', to: '22:00' })} />
            {f.accessHours === '24h' ? (
              t('d.setup.h24')
            ) : (
              <>
                <TimeField className="dk-input" aria-label={t('d.setup.opens')} value={f.accessHours.from} onChange={(e) => set('accessHours', { from: e.target.value, to: (f.accessHours as { to: string }).to })} />
                <TimeField className="dk-input" aria-label={t('d.setup.closes')} value={f.accessHours.to} onChange={(e) => set('accessHours', { from: (f.accessHours as { from: string }).from, to: e.target.value })} />
              </>
            )}
          </span>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.total')}</span>
          <input className="dk-input" type="number" min={0} value={f.totalSpaces} onChange={(e) => set('totalSpaces', Number(e.target.value))} />
        </label>
        {/* U4 (reports review, 14 Dec): this car park's yearly cost of one space; empty = the company's figure. */}
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.spaceCost')}</span>
          <input
            className="dk-input"
            type="number"
            min={0}
            step={10}
            value={f.spaceYearlyChf ?? ''}
            placeholder={String(spaceYearlyChfOf(undefined, c.company.config ?? {}))}
            onChange={(e) => setF((x) => { const { spaceYearlyChf: _s, ...rest } = x; return e.target.value === '' ? rest : { ...rest, spaceYearlyChf: Math.max(0, Number(e.target.value)) }; })}
          />
          <span className="pd-k">{t('d.setup.spaceCostHelp', { chf: spaceYearlyChfOf(undefined, c.company.config ?? {}) })}</span>
        </label>
        <label className="dk-field" style={{ gridColumn: '1 / -1' }}>
          <span className="pd-k">{t('d.setup.notes')}</span>
          <input className="dk-input" value={f.notes ?? ''} onChange={(e) => setF((x) => { const { notes: _n, ...rest } = x; return e.target.value ? { ...rest, notes: e.target.value } : rest; })} />
        </label>
      </div>
      <fieldset className="dk-fieldset">
        <legend className="pd-k">{t('d.setup.pools', { n: inPools })}</legend>
        {pools.map((p, i) => {
          const name = t(`d.pool.${p.category}`);
          const bad = poolProblem(p.category);
          return (
            <div key={i} className="dk-pool-row">
              <span className="dk-swatch" style={{ background: POOL_COLOUR[p.category] }} />
              {saved.has(p.category) ? (
                <span className="dk-pool-name">{name}</span>
              ) : (
                <select className="pd-select dk-pool-name" aria-label={t('d.setup.poolKind')} value={p.category} onChange={(e) => setPools(pools.map((x, j) => (j === i ? { ...x, category: e.target.value as PoolCategory } : x)))}>
                  {NEW_POOL_KINDS.filter((k) => k === p.category || !pools.some((x) => x.category === k)).map((k) => (
                    <option key={k} value={k}>
                      {t(`d.pool.${k}`)}
                    </option>
                  ))}
                </select>
              )}
              <input
                className="dk-input dk-num"
                type="number"
                min={0}
                step={1}
                aria-label={t('d.setup.poolSpacesOf', { pool: name })}
                aria-invalid={bad ? true : undefined}
                value={Number.isNaN(p.spaces) ? '' : p.spaces}
                onChange={(e) => setPools(pools.map((x, j) => (j === i ? { ...x, spaces: e.target.value === '' ? NaN : Number(e.target.value) } : x)))}
              />
              <span className="pd-k">{t('d.setup.spacesUnit')}</span>
              <button type="button" className="pd-linkbtn" aria-expanded={featuresOpen === i} onClick={() => setFeaturesOpen(featuresOpen === i ? null : i)}>
                {t('d.k4.editFeatures', { n: (p.features ?? []).length })}
              </button>
              <button type="button" className="pd-btn dk-icon" aria-label={t('d.setup.removePool', { pool: name })} title={t('d.setup.removePool', { pool: name })} onClick={() => setPools(pools.filter((_, j) => j !== i))}>
                ×
              </button>
              {bad && tried ? <span className="pd-error">{t(bad.key, { pool: name })}</span> : null}
              {featuresOpen === i || featureProblems(p).length ? (
                <PoolFeaturesEditor pool={p} poolName={name} onChange={(next) => setPools(pools.map((x, j) => (j === i ? next : x)))} />
              ) : null}
            </div>
          );
        })}
        <button
          type="button"
          className="pd-linkbtn"
          disabled={!unused}
          onClick={() => unused && setPools([...pools, { category: unused, spaces: 0 }])}
        >
          {t('d.setup.addPool')}
        </button>
        {f.totalSpaces && inPools < f.totalSpaces ? <span className="pd-k">{t('d.setup.unpooled', { n: f.totalSpaces - inPools })}</span> : null}
      </fieldset>
      {problems.filter((p) => !p.pool).map((p) => (
        <p key={p.key} className="pd-error" role="alert">
          {t(p.key, p.params ?? {})}
        </p>
      ))}
      {error ? (
        <p className="pd-error" role="alert">
          {t('d.setup.notSaved', { message: error })}
        </p>
      ) : null}
    </form>
    </Panel>
  );
}
