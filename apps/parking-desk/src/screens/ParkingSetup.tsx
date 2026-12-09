import { useMemo, useState } from 'react';
import type { CarPark, CarParkKind, PoolCategory, SpacePool } from '@pareto/parking';
import type { CarParkInput, CompanySetup } from '@pareto/parking/contract';
import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { CarParkMap, type MapPoint } from '../components/DeskMap.js';
import { useAction, useReadOnly } from '../lib/data.js';
import { fmtNum } from '../lib/format.js';

export const POOL_ORDER: PoolCategory[] = ['yearly', 'occasional', 'visitor', 'carpool', 'reducedMobility', 'ev', 'motorbike', 'bike', 'reserve'];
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
};

/** A4: sites and car parks on a map, each car park's pools, and a form to add or change one. */
export function ParkingSetup() {
  const res = useRoute('GET /api/company', {});
  return <Show res={res}>{(c) => <SetupBody c={c} />}</Show>;
}

function SetupBody({ c }: { c: CompanySetup }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const total = c.carParks.reduce((a, p) => a + p.totalSpaces, 0);
  const points = useMemo<MapPoint[]>(
    () => [...c.sites.map((s) => ({ id: s.id, location: s.location, label: s.name, kind: 'site' as const })), ...c.carParks.map((p) => ({ id: p.id, location: p.location, label: `${p.name}, ${p.totalSpaces}`, kind: 'carPark' as const }))],
    [c],
  );
  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <ScreenHead id="A4" title={t('d.setup.title')} sub={t('d.setup.sub', { sites: c.sites.length, parks: c.carParks.length, spaces: total })} />
        {readOnly ? null : (
          <button type="button" className="pd-btn pri" onClick={() => setEditing('new')}>
            {t('d.setup.add')}
          </button>
        )}
      </header>
      <div className="dk-split">
        <div style={{ flex: '1 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <CarParkMap points={points} selected={selected} onPick={(id) => {
            setSelected(id);
            document.getElementById(`cp-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }} height={420} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }} aria-label={t('d.setup.legend')}>
            {POOL_ORDER.map((p) => (
              <span key={p} className="pd-k" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="dk-swatch" style={{ background: POOL_COLOUR[p] }} />
                {t(`d.pool.${p}`)}
              </span>
            ))}
          </div>
        </div>
        <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {editing === 'new' ? <CarParkForm c={c} onDone={() => setEditing(null)} /> : null}
          {c.carParks.map((p) =>
            editing === p.id ? (
              <CarParkForm key={p.id} c={c} park={p} onDone={() => setEditing(null)} />
            ) : (
              <CarParkCard key={p.id} c={c} park={p} selected={selected === p.id} onSelect={() => setSelected(p.id)} onEdit={readOnly ? undefined : () => setEditing(p.id)} />
            ),
          )}
        </div>
      </div>
    </>
  );
}

function CarParkCard({ c, park, selected, onSelect, onEdit }: { c: CompanySetup; park: CarPark; selected: boolean; onSelect(): void; onEdit?: () => void }) {
  const { t, lang } = useI18n();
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
            {park.address} · {site?.name} · {hours} · {t('d.setup.walk', { n: park.walkToSiteMin })}
          </div>
        </div>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="pd-pill" style={{ background: 'var(--bg-alt)', color: 'var(--slate)' }}>
            {t(`d.cpKind.${park.kind}`)}
          </span>
          <b>{t('d.setup.spacesN', { n: fmtNum(park.totalSpaces, lang) })}</b>
          {onEdit ? (
            <button type="button" className="pd-btn" onClick={onEdit}>
              {t('d.edit')}
            </button>
          ) : null}
        </span>
      </div>
      <div className="pd-bar" style={{ height: 14 }} aria-hidden="true">
        {pools.map((p) => (
          <span key={p.id} style={{ width: `${(p.spaces / Math.max(1, park.totalSpaces)) * 100}%`, background: POOL_COLOUR[p.category] }} />
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {pools.map((p) => (
          <span key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className="dk-swatch" style={{ background: POOL_COLOUR[p.category] }} />
            {t(`d.pool.${p.category}`)} <b>{p.spaces}</b>
          </span>
        ))}
      </div>
      {inPools !== park.totalSpaces ? <span className="pd-error">{t('d.setup.mismatch', { a: inPools, b: park.totalSpaces })}</span> : null}
      {park.notes ? <div className="pd-k">{park.notes}</div> : null}
    </section>
  );
}

type PoolDraft = Omit<SpacePool, 'id' | 'carParkId'>;

function CarParkForm({ c, park, onDone }: { c: CompanySetup; park?: CarPark; onDone(): void }) {
  const { t } = useI18n();
  const { run, busy, error } = useAction();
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
  const [pools, setPools] = useState<PoolDraft[]>(() => c.pools.filter((p) => p.carParkId === park?.id).map(({ category, spaces, namedSpaces }) => ({ category, spaces, ...(namedSpaces ? { namedSpaces } : {}) })));
  const inPools = pools.reduce((a, p) => a + p.spaces, 0);
  /** One pool per category: the API names pools by car park and category. */
  const unused = POOL_ORDER.find((k) => !pools.some((p) => p.category === k));
  const set = <K extends keyof Omit<CarPark, 'id'>>(k: K, v: Omit<CarPark, 'id'>[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    const { id: _id, ...rest } = { ...(f as CarPark) };
    const body: CarParkInput = { ...rest, totalSpaces: f.totalSpaces || inPools, pools };
    const r = park ? await run('PUT /api/carparks/:id', { params: { id: park.id }, body }) : await run('POST /api/carparks', { body });
    if (r) onDone();
  };
  return (
    <form
      className="pd-card"
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      aria-label={park ? t('d.setup.editTitle', { name: park.name }) : t('d.setup.add')}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2>{park ? t('d.setup.editTitle', { name: park.name }) : t('d.setup.add')}</h2>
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
        <label className="dk-field" style={{ gridColumn: '1 / -1' }}>
          <span className="pd-k">{t('d.setup.address')}</span>
          <input className="dk-input" value={f.address} onChange={(e) => set('address', e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.lat')}</span>
          <input className="dk-input" type="number" step="0.0001" value={f.location.lat} onChange={(e) => set('location', { ...f.location, lat: Number(e.target.value) })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.lon')}</span>
          <input className="dk-input" type="number" step="0.0001" value={f.location.lon} onChange={(e) => set('location', { ...f.location, lon: Number(e.target.value) })} />
        </label>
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
                <input className="dk-input" type="time" aria-label={t('d.setup.opens')} value={f.accessHours.from} onChange={(e) => set('accessHours', { from: e.target.value, to: (f.accessHours as { to: string }).to })} />
                <input className="dk-input" type="time" aria-label={t('d.setup.closes')} value={f.accessHours.to} onChange={(e) => set('accessHours', { from: (f.accessHours as { from: string }).from, to: e.target.value })} />
              </>
            )}
          </span>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.setup.total')}</span>
          <input className="dk-input" type="number" min={0} value={f.totalSpaces} onChange={(e) => set('totalSpaces', Number(e.target.value))} />
        </label>
        <label className="dk-field" style={{ gridColumn: '1 / -1' }}>
          <span className="pd-k">{t('d.setup.notes')}</span>
          <input className="dk-input" value={f.notes ?? ''} onChange={(e) => setF((x) => { const { notes: _n, ...rest } = x; return e.target.value ? { ...rest, notes: e.target.value } : rest; })} />
        </label>
      </div>
      <fieldset className="dk-fieldset">
        <legend className="pd-k">{t('d.setup.pools', { n: inPools })}</legend>
        {pools.map((p, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="dk-swatch" style={{ background: POOL_COLOUR[p.category] }} />
            <select className="pd-select" aria-label={t('d.setup.poolKind')} value={p.category} onChange={(e) => setPools(pools.map((x, j) => (j === i ? { ...x, category: e.target.value as PoolCategory } : x)))}>
              {POOL_ORDER.filter((k) => k === p.category || !pools.some((x) => x.category === k)).map((k) => (
                <option key={k} value={k}>
                  {t(`d.pool.${k}`)}
                </option>
              ))}
            </select>
            <input className="dk-input dk-num" type="number" min={0} aria-label={t('d.setup.poolSpaces')} value={p.spaces} onChange={(e) => setPools(pools.map((x, j) => (j === i ? { ...x, spaces: Number(e.target.value) } : x)))} />
            <button type="button" className="pd-btn dk-icon" aria-label={t('d.rules.remove')} onClick={() => setPools(pools.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="pd-btn dk-link"
          disabled={!unused}
          onClick={() => unused && setPools([...pools, { category: unused, spaces: 0 }])}
        >
          {t('d.setup.addPool')}
        </button>
        {f.totalSpaces && inPools !== f.totalSpaces ? <span className="pd-error">{t('d.setup.mismatch', { a: inPools, b: f.totalSpaces })}</span> : null}
      </fieldset>
      {error ? <p className="pd-error">{error}</p> : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="pd-btn pri" disabled={busy}>
          {t('d.save')}
        </button>
        <button type="button" className="pd-btn" onClick={onDone}>
          {t('d.cancel')}
        </button>
      </div>
    </form>
  );
}
