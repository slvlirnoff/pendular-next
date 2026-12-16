/**
 * Fleet screens (11 Dec 2026): one Fleet screen instead of a calendar plus a vehicle list.
 * Header: three tiles (out, free, off service) that filter, the Needs you block, type chips, site,
 * search, Book for someone. Views Week | Day | List (`#/fleet/week|day|list`) show the same rows
 * with the same label (FleetParts). The fleet manager lands here (no Dashboard for that role).
 */
import { useState } from 'react';
import '../../reports/reports.css';
import { addDays } from '@pareto/parking/dates';
import { mondayOf, type FleetCalendarRow, type FleetNow, type FleetOverview, type FleetVehicleRow } from '@pareto/parking/contract';
import { formatToday, type FleetVehicleShape, type IsoDate } from '@pareto/parking';
import { ClearFilters, DataTable, DateField, FilterMenu, href, ScreenHead, SearchBox, Show, StatTile, StatTiles, useI18n, useRoute, VehicleIcon, type Column } from '@pareto/parking-ui';
import { sortRows, type ListSort } from '@pareto/parking/contract';
import { ListExport } from '../../components/ListExport.js';
import { fmtDate, fmtDay } from '../../lib/format.js';
import { useCompany } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { VehicleForm } from './VehicleForm.js';
import { BookFor, BookingPanel, Grid, Legend } from './FleetCalendar.js';
import { FleetTabs } from './FleetTabs.js';
import { marksOf, NeedsYou, NowLine, SHAPES, UseBar, VehicleLabel, when, whoText, type VehicleMarks } from './FleetParts.js';

export type FleetView = 'week' | 'day' | 'list';
type StateFilter = '' | 'out' | 'free' | 'off';

const VIEWS: FleetView[] = ['week', 'day', 'list'];
export const viewOf = (x: string | undefined): FleetView => (VIEWS.includes(x as FleetView) ? (x as FleetView) : 'week');

const inState = (now: FleetNow | undefined, f: StateFilter) =>
  !f || (f === 'out' ? now?.state === 'out' || now?.state === 'booked' : f === 'free' ? now?.state === 'free' : now?.state === 'offService');

/** Lower case, no spaces, dots or dashes: "VD 123 456" and "vd123456" match. */
const squash = (x: string) => x.toLowerCase().replace(/[\s.\-]+/g, '');

export function FleetScreen({ view: v }: { view?: string }) {
  const { t, lang } = useI18n();
  const view = viewOf(v);
  const company = useCompany();
  const canWrite = useCanWrite('fleet');
  const today = formatToday();
  const [siteId, setSiteId] = useState('');
  const [shape, setShape] = useState<FleetVehicleShape | ''>('');
  const [state, setState] = useState<StateFilter>('');
  const [find, setFind] = useState('');
  const [booking, setBooking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [week, setWeek] = useState<IsoDate>(() => mondayOf(today));
  const [day, setDay] = useState<IsoDate>(today);
  const site = siteId ? { siteId } : {};
  const ov = useRoute('GET /api/fleet/overview', { query: site }, { keep: true });
  const o = ov.state === 'ok' ? ov.data : undefined;
  const marks = marksOf(o, t, lang);
  const toggle = (f: StateFilter) => setState((x) => (x === f ? '' : f));
  const filters = { shape, state, find, marks };
  const isDay = view === 'day';
  const step = (n: number) => (isDay ? setDay(addDays(day, n)) : setWeek(addDays(week, n * 7)));
  const total = o ? Object.values(o.byShape).reduce((a, n) => a + (n ?? 0), 0) : undefined;
  return (
    <>
      <ScreenHead
        id="A15"
        title={t('d.fl.title')}
        sub={total === undefined ? '\u00a0' : t('d.fs.sub', { n: total })}
        actions={
          // Same actions in every view (Cyprien 11 Dec); none for a role that cannot use them (R2).
          canWrite ? (
            <>
              <button type="button" className="pd-btn" disabled={adding} onClick={() => setAdding(true)}>
                {t('d.fx.v.add')}
              </button>
              <button type="button" className="pd-btn pri" onClick={() => setBooking((x) => !x)}>
                {t('d.fl.bookFor')}
              </button>
            </>
          ) : undefined
        }
      />
      <FleetTabs at={view} />
      {booking ? <BookFor onDone={() => setBooking(false)} /> : null}
      {adding ? (
        <VehicleForm
          onDone={(id) => {
            setAdding(false);
            if (id) location.hash = href('fleet-vehicles', id);
          }}
        />
      ) : null}
      {/* Layout round 2 (M3): tiles, Needs you, filters and the list show together, so nothing moves on load. */}
      {!o && ov.state !== 'error' ? (
        <p className="pd-k">…</p>
      ) : (
      <>
      {o ? <Header o={o} state={state} onState={toggle} /> : null}
      {o ? <NeedsYou items={o.needsYou} canWrite={canWrite} /> : null}
      {/* Filter row as on Requests and Grants: search first, then selects; week arrows as on Occupancy. */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }} data-testid="fleet-filters">
        {/* Tables review (TB5): the list's one search box and filter menus, as on every list. */}
        <SearchBox value={find} onChange={setFind} placeholder={t('d.r3.fl.search')} label={t('d.r3.fl.search')} testId="fleet-search" />
        <FilterMenu label={t('d.fs.types')} value={shape} onChange={(x) => setShape(x as FleetVehicleShape | '')} options={SHAPES.filter((x) => !o || o.byShape[x]).map((x) => ({ id: x, label: t(`d.fs.shape.${x}`), ...(o?.byShape[x] ? { count: o.byShape[x] } : {}) }))} testId="fleet-shape" />
        {(company?.sites.length ?? 0) > 1 ? <FilterMenu label={t('d.fl.site')} value={siteId} onChange={(x) => setSiteId(x as string)} options={(company?.sites ?? []).map((x) => ({ id: x.id, label: x.name }))} testId="fleet-site" /> : null}
        <ClearFilters show={!!(find || shape || siteId || state)} onClear={() => (setFind(''), setShape(''), setSiteId(''), setState(''))} />
        {view !== 'list' ? (
          <>
            <span className="rp-weeknav">
              <button type="button" className="pd-btn" aria-label={t(isDay ? 'd.fs.prevDay' : 'd.fl.prevWeek')} title={t(isDay ? 'd.fs.prevDay' : 'd.fl.prevWeek')} onClick={() => step(-1)}>
                ‹
              </button>
              <button type="button" className="pd-btn" onClick={() => (isDay ? setDay(today) : setWeek(mondayOf(today)))}>
                {t(isDay ? 'd.fs.today' : 'd.fl.thisWeek')}
              </button>
              <button type="button" className="pd-btn" aria-label={t(isDay ? 'd.fs.nextDay' : 'd.fl.nextWeek')} title={t(isDay ? 'd.fs.nextDay' : 'd.fl.nextWeek')} onClick={() => step(1)}>
                ›
              </button>
            </span>
            <DateField
              className="dk-input"
              aria-label={t(isDay ? 'd.fs.view.day' : 'd.r3.fl.week')}
              value={isDay ? day : week}
              onChange={(e) => e.target.value && (isDay ? setDay(e.target.value as IsoDate) : setWeek(mondayOf(e.target.value as IsoDate)))}
            />
            <span className="pd-k">{isDay ? fmtDay(day, lang) : `${fmtDate(week, lang)} – ${fmtDate(addDays(week, 4), lang)}`}</span>
          </>
        ) : null}
      </div>
      {view === 'list' ? <ListView siteId={siteId} f={filters} canWrite={canWrite} /> : <CalendarView from={isDay ? day : week} to={isDay ? day : addDays(week, 4)} siteId={siteId} f={filters} canWrite={canWrite} />}
      </>
      )}
    </>
  );
}

interface Filters {
  shape: FleetVehicleShape | '';
  state: StateFilter;
  find: string;
  marks: Record<string, VehicleMarks>;
}

function Header({ o, state, onState }: { o: FleetOverview; state: StateFilter; onState(f: StateFilter): void }) {
  const { t, lang } = useI18n();
  const offNames = o.offService.vehicles
    .slice(0, 2)
    .map((v) => (v.until ? t('d.fs.offUntil', { name: v.name, when: fmtDate(v.until.slice(0, 10), lang) }) : t('d.fs.offOpen', { name: v.name })))
    .join(' · ');
  return (
    <StatTiles label={t('d.fs.tiles')}>
      <StatTile
        label={t('d.fs.out')}
        value={o.out.count}
        sub={[o.out.late ? t('d.fs.outLate', { n: o.out.late }) : '', o.out.backBy ? t('d.fs.outBack', { when: when(o.out.backBy, lang) }) : ''].filter(Boolean).join(' · ') || undefined}
        tone={o.out.late ? 'warn' : undefined}
        active={state === 'out'}
        onClick={() => onState('out')}
      />
      <StatTile label={t('d.fs.free')} value={o.free.count} sub={t('d.fs.freeSub', { n: o.free.noBookingToday })} active={state === 'free'} onClick={() => onState('free')} />
      <StatTile label={t('d.fs.off')} value={o.offService.count} sub={offNames || undefined} active={state === 'off'} onClick={() => onState('off')} />
    </StatTiles>
  );
}

function CalendarView({ from, to, siteId, f, canWrite }: { from: IsoDate; to: IsoDate; siteId: string; f: Filters; canWrite: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const res = useRoute('GET /api/fleet/calendar', { query: { from, to, ...(siteId ? { siteId } : {}) } });
  const q = squash(f.find);
  const keep = (r: FleetCalendarRow) => (!f.shape || r.shape === f.shape) && inState(r.now, f.state) && (!q || squash(`${r.vehicle.name} ${r.vehicle.plate ?? ''}`).includes(q));
  return (
    <Show res={res}>
      {(c) => {
        const rows = c.rows.filter(keep);
        const count = (s: FleetVehicleShape | undefined) => rows.filter((r) => r.shape === s).length;
        return (
          <div>
            <Grid
              c={{ ...c, rows }}
              find=""
              canWrite={canWrite}
              onOpen={setOpen}
              groupOf={(r) => t('d.fs.group', { type: t(`d.fs.shape.${r.shape ?? 'car'}`), n: count(r.shape) })}
              label={(r) => <VehicleLabel id={r.vehicle.id} name={r.vehicle.name} shape={r.shape} electric={r.electric} siteName={r.siteName} space={r.vehicle.space} now={r.now} marks={f.marks[r.vehicle.id]} />}
            />
            {f.find && !rows.length ? <p className="pd-k">{t('d.r3.fl.noMatch', { q: f.find.trim() })}</p> : null}
            <Legend c={c} />
            {open ? <BookingPanel id={open} c={c} canWrite={canWrite} onClose={() => setOpen(null)} /> : null}
          </div>
        );
      }}
    </Show>
  );
}

const NOW_RANK: Record<FleetNow['state'], number> = { out: 0, booked: 1, free: 2, offService: 3 };

function ListView({ siteId, f, canWrite }: { siteId: string; f: Filters; canWrite: boolean }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/fleet/vehicles', { query: siteId ? { siteId } : {} });
  const [sort, setSort] = useState<ListSort | undefined>();
  const q = squash(f.find);
  const keep = (r: FleetVehicleRow) => (!f.shape || r.shape === f.shape) && inState(r.now, f.state) && (!q || squash(`${r.vehicle.name} ${r.vehicle.plate ?? ''}`).includes(q));
  const columns: Column<FleetVehicleRow>[] = [
    {
      key: 'vehicle',
      sort: 'vehicle',
      head: t('d.fl.vehicle'),
      minWidth: 220,
      cell: (r) => (
        <VehicleLabel
          id={r.vehicle.id}
          name={r.vehicle.name}
          shape={r.shape}
          electric={r.electric}
          siteName={r.siteName}
          space={r.vehicle.space}
          marks={f.marks[r.vehicle.id]}
          extra={r.vehicle.status === 'retired' ? t('d.fx.v.retired') : r.vehicle.plate}
        />
      ),
    },
    { key: 'now', sort: 'now', head: t('d.fl.now'), minWidth: 200, cell: (r) => (r.vehicle.status === 'retired' ? '–' : <NowLine now={r.now} />) },
    {
      key: 'next',
      sort: 'next',
      head: t('d.fs.col.next'),
      minWidth: 170,
      cell: (r) =>
        r.next ? (
          <div className="fs-next">
            <span>{when(r.next.from, lang)}</span>
            <span>{whoText(r.next.who)}</span>
          </div>
        ) : (
          '–'
        ),
    },
    { key: 'use', sort: 'use', firstDir: 'desc', head: t('d.fs.col.use'), minWidth: 170, cell: (r) => <UseBar u={r.use90} /> },
  ];
  const actions = (r: FleetVehicleRow) => [
    // Layout rules: the vehicle name opens it; no "Open" action.
    ...(canWrite && r.vehicle.status !== 'retired'
      ? [
          { label: t('d.fl.takeOff'), href: href('fleet-vehicles', r.vehicle.id, 'off') },
          { label: t('d.fs.act.damage'), href: href('fleet-vehicles', r.vehicle.id, 'damage') },
          { label: t('d.fx.v.edit'), href: href('fleet-vehicles', r.vehicle.id, 'edit') },
        ]
      : []),
  ];
  return (
    <Show res={res}>
      {(all) => {
        const rows = sortRows(all.filter(keep), sort, (r, k) => (k === 'vehicle' ? r.vehicle.name : k === 'now' ? NOW_RANK[r.now.state] : k === 'next' ? r.next?.from : k === 'use' ? r.bookedPct90 : null));
        const groups = SHAPES.map((s) => ({ s, rows: rows.filter((r) => (r.shape ?? 'car') === s) })).filter((g) => g.rows.length);
        if (!rows.length) return f.find ? <p className="pd-k">{t('d.r3.fl.noMatch', { q: f.find.trim() })}</p> : null;
        const cols = [
          { key: 'vehicle.name', label: t('d.fl.vehicle') },
          { key: 'vehicle.plate', label: t('d.p8.col.plate') },
          { key: 'category.label', label: t('d.fs.types') },
          { key: 'siteName', label: t('d.fl.site') },
          { key: 'carParkName', label: t('d.tb.carPark') },
          { key: 'vehicle.space', label: t('d.tb.space') },
          { key: 'now.state', label: t('d.fl.now') },
          { key: 'next.from', label: t('d.fs.col.next') },
          { key: 'bookedPct90', label: t('d.fs.col.use') },
          { key: 'openDamage', label: t('d.tb.openDamage') },
        ];
        const values = Object.fromEntries((['free', 'out', 'booked', 'offService'] as const).map((x) => [`now.state.${x}`, t(`d.tb.now.${x}`)]));
        return (
          <div className="fs-list" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="dk-list-tools">
              <ListExport list="vehicles" file="fleet-vehicles" query={siteId ? { siteId } : {}} total={rows.length} view={cols} values={values} {...(rows.length < all.length ? { ids: rows.map((r) => r.vehicle.id) } : {})} />
            </div>
            {groups.map((g) => (
              <section key={g.s} className="pd-card" aria-label={t(`d.fs.shape.${g.s}`)}>
                <div data-group className="fs-group">
                  <VehicleIcon shape={g.s} size={20} /> {t('d.fs.group', { type: t(`d.fs.shape.${g.s}`), n: g.rows.length })}
                </div>
                <DataTable rows={g.rows} columns={columns} rowKey={(r) => r.vehicle.id} actions={actions} actionsLabel={t('d.fs.menu')} sort={sort} onSort={setSort} />
              </section>
            ))}
          </div>
        );
      }}
    </Show>
  );
}

