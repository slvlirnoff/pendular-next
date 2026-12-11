/**
 * Fleet screens (11 Dec 2026): one Fleet screen instead of a calendar plus a vehicle list.
 * Header: three tiles (out, free, off service) that filter, the Needs you block, type chips, site,
 * search, Book for someone. Views Week | Day | List (`#/fleet/week|day|list`) show the same rows
 * with the same label (FleetParts). The fleet manager lands here (no Dashboard for that role).
 */
import { useState } from 'react';
import { addDays } from '@pareto/parking/dates';
import { mondayOf, type FleetCalendarRow, type FleetNow, type FleetOverview, type FleetVehicleRow } from '@pareto/parking/contract';
import { formatToday, type FleetVehicleShape, type IsoDate } from '@pareto/parking';
import { DataTable, DateField, href, ScreenHead, Show, StatTile, StatTiles, Tabs, useI18n, useRoute, VehicleIcon, type Column } from '@pareto/parking-ui';
import { fmtDate } from '../../lib/format.js';
import { useCompany } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { VehicleForm } from './VehicleForm.js';
import { BookFor, BookingPanel, Grid, Legend } from './FleetCalendar.js';
import { FleetTabs } from './FleetTabs.js';
import { marksOf, NeedsYou, NowLine, SHAPES, VehicleLabel, when, type VehicleMarks } from './FleetParts.js';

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
  const [siteId, setSiteId] = useState('');
  const [shape, setShape] = useState<FleetVehicleShape | ''>('');
  const [state, setState] = useState<StateFilter>('');
  const [find, setFind] = useState('');
  const [booking, setBooking] = useState(false);
  const [adding, setAdding] = useState(false);
  const site = siteId ? { siteId } : {};
  const ov = useRoute('GET /api/fleet/overview', { query: site });
  const o = ov.state === 'ok' ? ov.data : undefined;
  const marks = marksOf(o, t, lang);
  const toggle = (f: StateFilter) => setState((x) => (x === f ? '' : f));
  const filters = { shape, state, find, marks };
  return (
    <>
      <ScreenHead
        id="A15"
        title={t('d.fl.title')}
        actions={
          <span style={{ display: 'flex', gap: 8 }}>
            {view === 'list' ? (
              <button type="button" className="pd-btn" disabled={!canWrite || adding} onClick={() => setAdding(true)}>
                {t('d.fx.v.add')}
              </button>
            ) : null}
            <button type="button" className="pd-btn pri" disabled={!canWrite} onClick={() => setBooking((x) => !x)}>
              {t('d.fl.bookFor')}
            </button>
          </span>
        }
      />
      <FleetTabs at="vehicles" />
      {booking ? <BookFor onDone={() => setBooking(false)} /> : null}
      {adding ? (
        <VehicleForm
          onDone={(id) => {
            setAdding(false);
            if (id) location.hash = href('fleet-vehicles', id);
          }}
        />
      ) : null}
      {o ? <Header o={o} state={state} onState={toggle} /> : null}
      {o ? <NeedsYou items={o.needsYou} canWrite={canWrite} /> : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '12px 0 8px' }}>
        <Tabs
          label={t('d.fs.views')}
          value={view}
          items={VIEWS.map((x) => ({ id: x, label: t(`d.fs.view.${x}`), href: href('fleet', x) }))}
        />
        <span role="group" aria-label={t('d.fs.types')} style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
          {(['', ...SHAPES] as const).map((s) => (
            <button
              key={s || 'all'}
              type="button"
              className={`pd-chip${shape === s ? ' on' : ''}`}
              aria-pressed={shape === s}
              onClick={() => setShape(s)}
              style={{ display: 'inline-flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}
            >
              {s ? <VehicleIcon shape={s} /> : null}
              {t(`d.fs.shape.${s || 'all'}`)}
              {s && o?.byShape[s] ? <span className="pd-k">{o.byShape[s]}</span> : null}
            </button>
          ))}
        </span>
        <select className="pd-select" aria-label={t('d.fl.site')} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t('d.fl.allSites')}</option>
          {company?.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <input className="dk-input" type="search" aria-label={t('d.r3.fl.search')} placeholder={t('d.r3.fl.search')} value={find} onChange={(e) => setFind(e.target.value)} style={{ width: 180 }} />
      </div>
      {view === 'list' ? <ListView siteId={siteId} f={filters} canWrite={canWrite} /> : <CalendarView view={view} siteId={siteId} f={filters} canWrite={canWrite} />}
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
      <StatTile label={t('d.fs.free')} value={o.free.count} sub={t('d.fs.freeSub', { n: o.free.noBookingToday })} tone="ok" active={state === 'free'} onClick={() => onState('free')} />
      <StatTile label={t('d.fs.off')} value={o.offService.count} sub={offNames || undefined} active={state === 'off'} onClick={() => onState('off')} />
    </StatTiles>
  );
}

function CalendarView({ view, siteId, f, canWrite }: { view: 'week' | 'day'; siteId: string; f: Filters; canWrite: boolean }) {
  const { t } = useI18n();
  const today = formatToday();
  const [week, setWeek] = useState<IsoDate>(() => mondayOf(today));
  const [day, setDay] = useState<IsoDate>(today);
  const [open, setOpen] = useState<string | null>(null);
  const range = view === 'day' ? { from: day, to: day } : { from: week, to: addDays(week, 4) };
  const res = useRoute('GET /api/fleet/calendar', { query: { ...range, ...(siteId ? { siteId } : {}) } });
  const step = (n: number) => (view === 'day' ? setDay(addDays(day, n)) : setWeek(addDays(week, n * 7)));
  const q = squash(f.find);
  const keep = (r: FleetCalendarRow) => (!f.shape || r.shape === f.shape) && inState(r.now, f.state) && (!q || squash(`${r.vehicle.name} ${r.vehicle.plate ?? ''}`).includes(q));
  return (
    <>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <button type="button" className="pd-btn" aria-label={t(view === 'day' ? 'd.fs.prevDay' : 'd.fl.prevWeek')} onClick={() => step(-1)}>
          ‹
        </button>
        <button type="button" className="pd-btn" onClick={() => (view === 'day' ? setDay(today) : setWeek(mondayOf(today)))}>
          {t(view === 'day' ? 'd.fs.today' : 'd.fl.thisWeek')}
        </button>
        <button type="button" className="pd-btn" aria-label={t(view === 'day' ? 'd.fs.nextDay' : 'd.fl.nextWeek')} onClick={() => step(1)}>
          ›
        </button>
        <DateField
          className="dk-input"
          aria-label={t(view === 'day' ? 'd.fs.view.day' : 'd.r3.fl.week')}
          value={view === 'day' ? day : week}
          onChange={(e) => e.target.value && (view === 'day' ? setDay(e.target.value as IsoDate) : setWeek(mondayOf(e.target.value as IsoDate)))}
        />
      </div>
      <Show res={res}>
        {(c) => {
          const rows = c.rows.filter(keep);
          const count = (s: FleetVehicleShape | undefined) => rows.filter((r) => r.shape === s).length;
          const shown = { ...c, rows };
          return (
            <>
              <Grid
                c={shown}
                find=""
                canWrite={canWrite}
                onOpen={setOpen}
                groupOf={(r) => t('d.fs.group', { type: t(`d.fs.shape.${r.shape ?? 'car'}`), n: count(r.shape) })}
                label={(r) => <VehicleLabel id={r.vehicle.id} name={r.vehicle.name} shape={r.shape} electric={r.electric} siteName={r.siteName} space={r.vehicle.space} now={r.now} marks={f.marks[r.vehicle.id]} />}
              />
              {f.find && !rows.length ? <p className="pd-k">{t('d.r3.fl.noMatch', { q: f.find.trim() })}</p> : null}
              <Legend c={c} />
              {open ? <BookingPanel id={open} c={c} canWrite={canWrite} onClose={() => setOpen(null)} /> : null}
            </>
          );
        }}
      </Show>
    </>
  );
}

function UseBar({ u }: { u: FleetVehicleRow['use90'] }) {
  const { t } = useI18n();
  if (!u) return null;
  const hours = u.measure === 'hours';
  // Bikes: the bar's full width is twice the target (or 1 trip a day).
  const scale = hours ? 100 : Math.max(1, (u.target ?? 0.5) * 2);
  const pct = Math.min(100, (u.value / scale) * 100);
  const tick = u.target !== undefined ? Math.min(100, (u.target / scale) * 100) : null;
  const value = hours ? `${u.value} %` : t('d.fs.perDay', { n: u.value.toLocaleString('de-CH', { maximumFractionDigits: 2 }) });
  const target = u.target !== undefined ? (hours ? `${u.target} %` : t('d.fs.perDay', { n: u.target })) : '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 150 }} title={target ? t('d.fs.target', { v: target }) : undefined}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span style={{ position: 'relative', width: 90, height: 8, borderRadius: 4, background: 'var(--bg-alt, #F1F3F6)', flex: 'none' }}>
          <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, borderRadius: 4, background: u.low ? '#C9A227' : '#41618B' }} />
          {tick !== null ? <span aria-hidden="true" style={{ position: 'absolute', left: `${tick}%`, top: -3, bottom: -3, width: 2, background: 'var(--fg, #1F2937)' }} /> : null}
        </span>
        <b style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{value}</b>
      </div>
      <span className="pd-k" style={{ fontSize: 11 }}>
        {t('d.fs.trips', { n: u.trips })}
        {u.low ? <> · <span style={{ color: '#8A6D00' }}>{t('d.fs.low')}</span></> : null}
      </span>
    </div>
  );
}

function ListView({ siteId, f, canWrite }: { siteId: string; f: Filters; canWrite: boolean }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/fleet/vehicles', { query: siteId ? { siteId } : {} });
  const q = squash(f.find);
  const keep = (r: FleetVehicleRow) => (!f.shape || r.shape === f.shape) && inState(r.now, f.state) && (!q || squash(`${r.vehicle.name} ${r.vehicle.plate ?? ''}`).includes(q));
  const columns: Column<FleetVehicleRow>[] = [
    {
      key: 'vehicle',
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
    { key: 'now', head: t('d.fl.now'), minWidth: 200, cell: (r) => (r.vehicle.status === 'retired' ? '–' : <NowLine now={r.now} />) },
    {
      key: 'next',
      head: t('d.fs.col.next'),
      minWidth: 170,
      cell: (r) =>
        r.next ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ whiteSpace: 'nowrap' }}>{when(r.next.from, lang)}</span>
            <span className="pd-k" style={{ fontSize: 11 }}>
              {r.next.who.name}
            </span>
          </div>
        ) : (
          '–'
        ),
    },
    { key: 'use', head: t('d.fs.col.use'), minWidth: 170, cell: (r) => <UseBar u={r.use90} /> },
  ];
  const actions = (r: FleetVehicleRow) => [
    { label: t('d.fs.act.open'), href: href('fleet-vehicles', r.vehicle.id) },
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
        const rows = all.filter(keep);
        const groups = SHAPES.map((s) => ({ s, rows: rows.filter((r) => (r.shape ?? 'car') === s) })).filter((g) => g.rows.length);
        if (!rows.length) return f.find ? <p className="pd-k">{t('d.r3.fl.noMatch', { q: f.find.trim() })}</p> : null;
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {groups.map((g) => (
              <section key={g.s} className="pd-card" style={{ padding: 0 }} aria-label={t(`d.fs.shape.${g.s}`)}>
                <div data-group style={{ padding: '6px 12px', fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--muted, #6B7280)', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <VehicleIcon shape={g.s} /> {t('d.fs.group', { type: t(`d.fs.shape.${g.s}`), n: g.rows.length })}
                </div>
                <DataTable rows={g.rows} columns={columns} rowKey={(r) => r.vehicle.id} actions={actions} actionsLabel={t('d.fs.menu')} />
              </section>
            ))}
          </div>
        );
      }}
    </Show>
  );
}

