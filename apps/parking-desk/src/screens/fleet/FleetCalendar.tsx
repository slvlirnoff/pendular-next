/**
 * F5 (A15): the fleet calendar. One row per vehicle, one column per working day (the policy's
 * day hours), bars for bookings and blocks. A booking bar opens its panel (move to another
 * vehicle of the same kind, cancel); it can also be dragged onto another row of the same kind.
 * "Book for someone" books for a colleague who called. Rules: `contract/fleetDesk.ts`.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { addDays } from '@pareto/parking/dates';
import { ApiCallError, categoryLabel, localAt, mondayOf, type FleetBar, type FleetCalendar, type FleetCalendarRow } from '@pareto/parking/contract';
import { companyConfigOf, formatToday, travelPolicyOf, type FleetVehicleKind, type IsoDate } from '@pareto/parking';
import { href, ScreenHead, Show, useApi, useI18n, useRoute, DateField, TimeField } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';
import { fmtDate, fmtDateTime, fmtSpan } from '../../lib/format.js';
import { tr } from '../../lib/task.js';
import { useCompany, useStaff } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { PersonPick } from '../../components/PersonPick.js';
import { FleetTabs } from './FleetTabs.js';

const KINDS: FleetVehicleKind[] = ['car', 'ev', 'van', 'ebike', 'cargoBike'];
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export const LOOK: Record<FleetBar['look'], { bg: string; fg: string; border: string }> = {
  booking: { bg: '#EAF0FD', fg: '#1E3A8A', border: '1px solid #C7D7FB' },
  new: { bg: '#1D4ED8', fg: '#FFFFFF', border: '1px solid #1D4ED8' },
  moved: { bg: '#EAF0FD', fg: '#1E3A8A', border: '1px dashed #1D4ED8' },
  out: { bg: '#DCEFE6', fg: '#1F5D43', border: '1px solid #A9D5C0' },
  late: { bg: '#FBE3DA', fg: '#8A2D12', border: '1px solid #A84C2B' },
  offService: { bg: '#F6ECE7', fg: '#A84C2B', border: '1px solid #E7C7B8' },
};

export function FleetCalendarScreen() {
  const { t, lang } = useI18n();
  const company = useCompany();
  const [week, setWeek] = useState<IsoDate>(() => mondayOf(formatToday()));
  const [siteId, setSiteId] = useState('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  /** R3 (T-46): find a vehicle by name or plate when a driver calls about one. */
  const [find, setFind] = useState('');
  const query = { from: week, to: addDays(week, 4), ...(siteId ? { siteId } : {}), ...(kind ? { kind } : {}) };
  const res = useRoute('GET /api/fleet/calendar', { query });
  const canWrite = useCanWrite('fleet');
  return (
    <>
      <ScreenHead id="A15" title={t('d.fl.title')} sub={res.state === 'ok' ? t('d.fl.sub', { n: res.data.rows.length, week: fmtDate(week, lang), pct: res.data.tiles.bookedPct }) : undefined} />
      <FleetTabs at="calendar" />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="pd-select" aria-label={t('d.fl.site')} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t('d.fl.allSites')}</option>
          {company?.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select className="pd-select" aria-label={t('d.fl.kind')} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{t('d.fl.allKinds')}</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`d.fl.kind.${k}`)}
            </option>
          ))}
        </select>
        <span style={{ display: 'inline-flex', gap: 4 }}>
          <button type="button" className="pd-btn" aria-label={t('d.fl.prevWeek')} onClick={() => setWeek(addDays(week, -7))}>
            ‹
          </button>
          <button type="button" className="pd-btn" onClick={() => setWeek(mondayOf(formatToday()))}>
            {t('d.fl.thisWeek')}
          </button>
          <button type="button" className="pd-btn" aria-label={t('d.fl.nextWeek')} onClick={() => setWeek(addDays(week, 7))}>
            ›
          </button>
        </span>
        <DateField className="dk-input" aria-label={t('d.r3.fl.week')} value={week} onChange={(e) => e.target.value && setWeek(mondayOf(e.target.value as IsoDate))} />
        <input className="dk-input" type="search" aria-label={t('d.r3.fl.search')} placeholder={t('d.r3.fl.search')} value={find} onChange={(e) => setFind(e.target.value)} style={{ width: 180 }} />
        <span style={{ flex: 1 }} />
        <button type="button" className="pd-btn pri" disabled={!canWrite} onClick={() => setBooking((x) => !x)}>
          {t('d.fl.bookFor')}
        </button>
      </div>
      {booking ? <BookFor onDone={() => setBooking(false)} /> : null}
      <Show res={res}>
        {(c) => (
          <>
            <Tiles c={c} />
            <Grid c={c} find={find} canWrite={canWrite} onOpen={setOpen} />
            <Legend c={c} />
            {open ? <BookingPanel id={open} c={c} canWrite={canWrite} onClose={() => setOpen(null)} /> : null}
          </>
        )}
      </Show>
    </>
  );
}

function Tiles({ c }: { c: FleetCalendar }) {
  const { t } = useI18n();
  const x = c.tiles;
  const tile = (label: string, value: string, sub?: string, warn = false, link?: string) => {
    const body = (
      <>
        <div className="pd-k">{label}</div>
        <div style={{ fontSize: 20, fontWeight: 700, ...(warn ? { color: '#A84C2B' } : {}) }}>{value}</div>
        {sub ? <div className="pd-k">{sub}</div> : null}
      </>
    );
    const style = { padding: '10px 12px', ...(warn ? { borderColor: '#E7C7B8' } : {}) };
    return link ? (
      <a className="pd-card" href={link} style={{ ...style, color: 'inherit', textDecoration: 'none' }}>
        {body}
      </a>
    ) : (
      <div className="pd-card" style={style}>
        {body}
      </div>
    );
  };
  return (
    <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, margin: '12px 0' }} aria-label={t('d.fl.tiles')}>
      {tile(t('d.fl.freeNow'), t('d.fl.nOfM', { n: x.freeNow.free, m: x.freeNow.of }))}
      {tile(t('d.fl.offService'), String(x.offService.count), x.offService.text)}
      {tile(t('d.fl.bookings'), String(x.bookings.count), t('d.fl.movedByDesk', { n: x.bookings.movedByDesk }))}
      <ToDo n={x.needsYou} />
    </section>
  );
}

/** "L. Rossier" -> "LR", "Damage repair" -> "DR": what a chip too narrow for the name shows (the full label is its tooltip). */
const initials = (x: string) =>
  x
    .split(/[\s.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/** The "To do" tile: each thing to do on its own line, linked to the vehicle where it is done. */
function ToDo({ n }: { n: FleetCalendar['tiles']['needsYou'] }) {
  const { t, lang } = useI18n();
  const items = n.items ?? [];
  const text = (r: (typeof items)[number]['text']) => tr(t, { ...r, ...(r.params && typeof r.params.date === 'string' ? { params: { ...r.params, date: fmtDate(r.params.date, lang) } } : {}) });
  return (
    <div className="pd-card" style={{ padding: '10px 12px', gridColumn: 'span 2', ...(n.count ? { borderColor: '#E7C7B8' } : {}) }}>
      <div className="pd-k">
        {t('d.fl.needsYou')} {n.count ? <b style={{ color: '#A84C2B' }}>{n.count}</b> : null}
      </div>
      {items.length ? (
        <ul style={{ margin: '4px 0 0', paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
          {items.slice(0, 4).map((i, k) => (
            <li key={`${i.vehicleId}-${k}`} style={{ fontSize: 13 }}>
              <a href={href('fleet-vehicles', i.vehicleId)}>
                <b>{i.vehicleName}</b>
              </a>
              : {text(i.text)}
            </li>
          ))}
          {items.length > 4 ? (
            <li className="pd-k">
              <a href={href('fleet-vehicles')}>{t('d.fx.todo.more', { n: items.length - 4 })}</a>
            </li>
          ) : null}
        </ul>
      ) : (
        <div style={{ fontSize: 13, marginTop: 4 }}>{t('d.fx.todo.none')}</div>
      )}
    </div>
  );
}

function days(c: FleetCalendar): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = c.from; d <= c.to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d);
  }
  return out;
}

/** The parts of a bar inside each shown day's hours, as left/width in % of the row. */
function segments(bar: FleetBar, ds: IsoDate[], dayFrom: number, dayTo: number): { left: number; width: number }[] {
  const span = dayTo - dayFrom;
  const s = { d: bar.from.slice(0, 10), m: toMin(bar.from.slice(11, 16)) };
  const e = { d: bar.to.slice(0, 10), m: toMin(bar.to.slice(11, 16)) };
  const parts = ds.flatMap((d, i) => {
    if (d < s.d || d > e.d) return [];
    const a = Math.max(d === s.d ? s.m : dayFrom, dayFrom);
    const z = Math.min(d === e.d ? e.m : dayTo, dayTo);
    if (z <= a) return [];
    return [{ left: ((i + (a - dayFrom) / span) / ds.length) * 100, width: ((z - a) / span / ds.length) * 100 }];
  });
  // Cyprien 10 Dec: a booking or block over several days is one bar, across the nights in between.
  if (parts.length < 2) return parts;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  return [{ left: first.left, width: last.left + last.width - first.left }];
}

/** R5 (N-07): how long a moved booking can be moved back from the bar. */
const UNDO_MS = 10_000;

/** Lower case, no spaces, dots or dashes: "VD 123 456" and "vd123456" match. */
const squash = (x: string) => x.toLowerCase().replace(/[\s.\-]+/g, '');

function Grid({ c, find, canWrite, onOpen }: { c: FleetCalendar; find: string; canWrite: boolean; onOpen(id: string): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const [drag, setDrag] = useState<{ id: string; categoryId: string; vehicleId: string; employeeId?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // R5 (N-07): a drop asks to confirm with the person and the new vehicle; a move can be undone for a few seconds.
  const [confirm, setConfirm] = useState<{ id: string; name: string; fromId: string; fromName: string; toId: string; toName: string } | null>(null);
  const [undo, setUndo] = useState<{ id: string; name: string; backId: string; backName: string; toName: string } | null>(null);
  const staff = useStaff();
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);
  const ds = days(c);
  const from = toMin(c.dayFrom);
  const to = toMin(c.dayTo);
  const today = formatToday();
  const vName = (id: string) => c.rows.find((x) => x.vehicle.id === id)?.vehicle.name ?? id;
  const drop = (row: FleetCalendarRow, e: DragEvent) => {
    e.preventDefault();
    if (!drag) return;
    setDrag(null);
    if (drag.vehicleId === row.vehicle.id) return;
    // A drop on another kind of vehicle says why it does not move.
    if (drag.categoryId !== row.vehicle.categoryId) {
      const fromRow = c.rows.find((x) => x.vehicle.id === drag.vehicleId);
      setError(t('d.r5.dropOtherKind', { vehicle: row.vehicle.name, kind: categoryLabel(row.category, lang), other: fromRow ? categoryLabel(fromRow.category, lang) : '' }));
      return;
    }
    setError(null);
    setUndo(null);
    setConfirm({ id: drag.id, name: drag.employeeId ? (staff.names[drag.employeeId] ?? drag.employeeId) : '', fromId: drag.vehicleId, fromName: vName(drag.vehicleId), toId: row.vehicle.id, toName: row.vehicle.name });
  };
  const move = async (id: string, vehicleId: string): Promise<boolean> => {
    setError(null);
    try {
      await client.call('PUT /api/fleet/bookings/:id', { params: { id }, body: { vehicleId } });
      refresh();
      return true;
    } catch (x) {
      setError(errorText(x));
      return false;
    }
  };
  const grid = { display: 'grid', gridTemplateColumns: '180px minmax(0, 1fr)' } as const;
  const q = squash(find);
  const rows = q ? c.rows.filter((r) => squash(`${r.vehicle.name} ${r.vehicle.plate ?? ''}`).includes(q) || squash(r.vehicle.plate ?? '').includes(q)) : c.rows;
  return (
    <section className="pd-card" style={{ padding: 0, overflow: 'hidden' }} aria-label={t('d.fl.title')}>
      {error ? (
        <p role="alert" className="pd-banner" style={{ margin: 8 }}>
          {error}
        </p>
      ) : null}
      {confirm ? (
        <div role="alertdialog" aria-labelledby="fleet-move-q" className="dk-note" style={{ margin: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="fleet-move-confirm">
          <b id="fleet-move-q">{t('d.r5.moveAsk', { name: confirm.name, from: confirm.fromName, to: confirm.toName })}</b>
          <button
            type="button"
            className="pd-btn pri"
            onClick={async () => {
              const x = confirm;
              setConfirm(null);
              if (await move(x.id, x.toId)) setUndo({ id: x.id, name: x.name, backId: x.fromId, backName: x.fromName, toName: x.toName });
            }}
          >
            {t('d.r5.moveYes')}
          </button>
          <button type="button" className="pd-btn" onClick={() => setConfirm(null)}>
            {t('d.cancel')}
          </button>
        </div>
      ) : null}
      {undo ? (
        <div role="status" className="dk-note" style={{ margin: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="fleet-move-undo">
          <span>{t('d.r5.moved', { name: undo.name, to: undo.toName })}</span>
          <button
            type="button"
            className="pd-btn"
            onClick={async () => {
              const x = undo;
              setUndo(null);
              await move(x.id, x.backId);
            }}
          >
            {t('d.r5.undo', { vehicle: undo.backName })}
          </button>
        </div>
      ) : null}
      <div style={{ ...grid, background: 'var(--bg-alt)', borderBottom: '1px solid var(--border)' }}>
        <div style={{ padding: '6px 10px', fontSize: 12, fontWeight: 600 }}>{t('d.fl.vehicle')}</div>
        <div style={{ display: 'flex' }}>
          {ds.map((d) => (
            <div key={d} style={{ flex: 1, padding: '6px 8px', fontSize: 12, fontWeight: 600, color: d === today ? 'var(--accent, #1D4ED8)' : undefined }}>
              {fmtDate(d, lang)}
            </div>
          ))}
        </div>
      </div>
      {q && !rows.length ? (
        <p className="pd-k" style={{ margin: 0, padding: '10px' }}>
          {t('d.r3.fl.noMatch', { q: find.trim() })}
        </p>
      ) : null}
      {rows.map((r) => {
        const target = drag && drag.categoryId === r.vehicle.categoryId;
        const wrongKind = !!drag && !target;
        return (
          <div key={r.vehicle.id} style={{ ...grid, borderBottom: '1px solid var(--border)', minHeight: 50 }}>
            <a href={href('fleet-vehicles', r.vehicle.id)} style={{ padding: '6px 10px', borderRight: '1px solid var(--border)', color: 'inherit', textDecoration: 'none' }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{r.vehicle.name}</div>
              <div className="pd-k" style={{ fontSize: 11 }}>
                {[r.vehicle.plate, categoryLabel(r.category, lang), r.siteName, `${r.bookedPct} %`].filter(Boolean).join(' · ')}
              </div>
            </a>
            <div
              data-row={r.vehicle.id}
              onDragOver={(e) => (target || wrongKind) && e.preventDefault()}
              onDrop={(e) => drop(r, e)}
              style={{
                position: 'relative',
                background: `repeating-linear-gradient(90deg, transparent 0, transparent calc(${100 / ds.length}% - 1px), var(--border) calc(${100 / ds.length}% - 1px), var(--border) ${100 / ds.length}%)`,
                ...(target ? { outline: '2px dashed var(--accent, #1D4ED8)', outlineOffset: -2 } : {}),
              }}
            >
              {r.bars.flatMap((b) =>
                segments(b, ds, from, to).map((sg, i) => {
                  const look = LOOK[b.look];
                  const movable = canWrite && b.kind === 'booking' && b.status === 'confirmed';
                  const label = b.kind === 'block' ? `${t(`d.fl.reason.${b.reason ?? 'other'}`)}${b.label && b.label !== b.reason ? ` · ${b.label}` : ''}` : b.label;
                  return (
                    <button
                      type="button"
                      key={`${b.id}-${i}`}
                      title={`${label} · ${fmtSpan(b.from, b.to, lang)}`}
                      aria-label={`${label}, ${fmtSpan(b.from, b.to, lang)}`}
                      draggable={movable}
                      onDragStart={() => setDrag({ id: b.id, categoryId: r.vehicle.categoryId, vehicleId: r.vehicle.id, ...(b.employeeId ? { employeeId: b.employeeId } : {}) })}
                      onDragEnd={() => setDrag(null)}
                      onClick={() => (b.kind === 'booking' ? onOpen(b.id) : (window.location.hash = `#fleet-vehicles/${r.vehicle.id}`))}
                      style={{
                        position: 'absolute',
                        top: 4,
                        bottom: 4,
                        left: `${sg.left}%`,
                        width: `${sg.width}%`,
                        background: look.bg,
                        color: look.fg,
                        border: look.border,
                        borderRadius: 5,
                        fontSize: 11,
                        fontWeight: 600,
                        lineHeight: 1.15,
                        padding: '2px 4px',
                        overflow: 'hidden',
                        textAlign: 'left',
                        cursor: movable ? 'grab' : 'pointer',
                        minHeight: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'center',
                      }}
                    >
                      {/* N7: who on one line, where (or the note) on the next, so a half-day chip stays readable. */}
                      {/* R3 (T-46): a narrow chip shows the surname, not initials only. */}
                      {(sg.width < 2 ? [] : sg.width < 5 ? [b.lastName ?? initials(label.split(' · ')[0] ?? label)] : label.split(' · ').slice(0, 2)).map((part, k) => (
                        <span key={k} style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'clip', fontWeight: k ? 400 : 600 }}>
                          {part}
                        </span>
                      ))}
                    </button>
                  );
                }),
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Legend({ c }: { c: FleetCalendar }) {
  const { t } = useI18n();
  const item = (look: FleetBar['look']) => (
    <span key={look} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <span style={{ width: 16, height: 10, borderRadius: 3, background: LOOK[look].bg, border: LOOK[look].border }} />
      {t(`d.fl.look.${look}`)}
    </span>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <div className="pd-k">{t('d.fl.hint', { from: c.dayFrom, to: c.dayTo })}</div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12 }}>
        {(['booking', 'new', 'moved', 'out', 'late', 'offService'] as const).map(item)}
      </div>
      {c.spacesText ? <div className="pd-k">{tr(t, c.spacesText)}</div> : null}
    </div>
  );
}

/** A booking's panel: who, when, where; move to another vehicle of the same kind; cancel. */
function BookingPanel({ id, c, canWrite, onClose }: { id: string; c: FleetCalendar; canWrite: boolean; onClose(): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const { names } = useStaff();
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    void box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [id]);
  const row = c.rows.find((r) => r.bars.some((b) => b.id === id));
  const bar = row?.bars.find((b) => b.id === id);
  if (!row || !bar) return null;
  const same = c.rows.filter((r) => r.vehicle.categoryId === row.vehicle.categoryId && r.vehicle.id !== row.vehicle.id);
  const act = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
      refresh();
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const can = canWrite && bar.status === 'confirmed';
  return (
    <section ref={box} className="pd-card" role="dialog" aria-label={t('d.fl.booking')} style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8, borderColor: 'var(--accent, #1D4ED8)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>
          {bar.employeeId ? (
            <a href={href('people', bar.employeeId)}>{names[bar.employeeId] ?? bar.label}</a>
          ) : (
            bar.label
          )}
        </h2>
        <button type="button" className="pd-btn" onClick={onClose}>
          {t('d.fl.close')}
        </button>
      </div>
      <div>
        {row.vehicle.name} · {fmtSpan(bar.from, bar.to, lang)} · {t(`d.fl.status.${bar.status ?? 'confirmed'}`)}
      </div>
      <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 12px', margin: 0, fontSize: 13 }}>
        {row.vehicle.plate ? <Fact k={t('d.r3.fl.plate')} v={row.vehicle.plate} /> : null}
        {bar.department ? <Fact k={t('d.r3.fl.department')} v={bar.department} /> : null}
        {bar.phone ? <Fact k={t('d.r3.fl.phone')} v={<a href={`tel:${bar.phone.replace(/\s+/g, '')}`}>{bar.phone}</a>} /> : null}
        {bar.purpose ? <Fact k={t('d.r3.fl.purpose')} v={bar.purpose} /> : null}
        <Fact k={t('d.r3.fl.pickedUp')} v={bar.pickedUpAt ? fmtDateTime(bar.pickedUpAt, lang) : t('d.r3.fl.notYet')} />
        <Fact k={t('d.r3.fl.returned')} v={bar.returnedAt ? fmtDateTime(bar.returnedAt, lang) : t('d.r3.fl.notYet')} />
      </dl>
      {can ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            {t('d.fl.moveTo')}
            <select className="pd-select" defaultValue="" onChange={(e) => e.target.value && void act(() => client.call('PUT /api/fleet/bookings/:id', { params: { id }, body: { vehicleId: e.target.value } }))}>
              <option value="">–</option>
              {same.map((r) => (
                <option key={r.vehicle.id} value={r.vehicle.id}>
                  {r.vehicle.name} · {r.siteName}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="pd-btn" onClick={() => void act(() => client.call('DELETE /api/fleet/bookings/:id', { params: { id } }))}>
            {t('d.fl.cancelBooking')}
          </button>
          <span className="pd-k">{t('d.fl.toldHint')}</span>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="pd-banner">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <>
      <dt className="pd-k">{k}</dt>
      <dd style={{ margin: 0 }}>{v}</dd>
    </>
  );
}

/** "Book for someone": a colleague who called; the vehicle is picked unless the desk names one. */
function BookFor({ onDone }: { onDone(): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const company = useCompany();
  const { names, sites } = useStaff();
  const config = company ? companyConfigOf(company.company) : null;
  const policy = travelPolicyOf(config);
  const [employeeId, setEmployeeId] = useState('');
  /** Y10: the only free vehicle is at another site: the server's vehicle and place, until the desk says yes. */
  const [elsewhere, setElsewhere] = useState<string | null>(null);
  const [cat, setCat] = useState(policy.categories[0]?.id ?? '');
  const [day, setDay] = useState(formatToday());
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('12:00');
  const [purpose, setPurpose] = useState('');
  const [channel, setChannel] = useState<'phone' | 'email' | 'desk'>('phone');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (otherSiteOk = false) => {
    if (!config) return;
    setError(null);
    setBusy(true);
    try {
      await client.call('POST /api/fleet/bookings', { body: { employeeId, categoryId: cat, from: localAt(day, from, config.timezone), to: localAt(day, to, config.timezone), ...(purpose.trim() ? { purpose: purpose.trim() } : {}), channel, ...(otherSiteOk ? { otherSiteOk: true } : {}) } });
      setElsewhere(null);
      refresh();
      onDone();
    } catch (e) {
      if (e instanceof ApiCallError && typeof e.body !== 'string' && e.body.error === 'vehicleOtherSite') setElsewhere(e.body.message);
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="pd-card"
      style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--bg-alt)' }}
      aria-label={t('d.fl.bookFor')}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 style={{ margin: 0, fontSize: 16 }}>{t('d.fl.bookFor')}</h2>
      <div className="dk-grid2">
        <PersonPick value={employeeId} onChange={(id) => (setEmployeeId(id), setElsewhere(null))} label={t('d.fl.who')} placeholder={t('d.fl.whoHint')} />
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.category')}</span>
          <select className="pd-select" value={cat} onChange={(e) => setCat(e.target.value)}>
            {policy.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {categoryLabel(c, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.day')}</span>
          <DateField className="dk-input" required value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.fromTo')}</span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <TimeField className="dk-input" required value={from} aria-label={t('d.fl.from')} onChange={(e) => setFrom(e.target.value)} />–
            <TimeField className="dk-input" required value={to} aria-label={t('d.fl.to')} onChange={(e) => setTo(e.target.value)} />
          </span>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.purpose')}</span>
          <input className="dk-input" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.channel')}</span>
          <select className="pd-select" value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
            {(['phone', 'email', 'desk'] as const).map((x) => (
              <option key={x} value={x}>
                {t(`d.fl.channel.${x}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <p role="alert" className="pd-banner">
          {error}
        </p>
      ) : null}
      {elsewhere ? (
        <div role="alert" className="pd-banner" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>{t('d.b7.otherSite.title')}</b>
          <span>{t('d.b7.otherSite.text', { name: names[employeeId] ?? employeeId, site: company?.sites.find((x) => x.id === sites[employeeId])?.name ?? '', vehicle: elsewhere })}</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void submit(true)}>
              {t('d.b7.otherSite.ok')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setElsewhere(null)}>
              {t('d.b7.otherSite.no')}
            </button>
          </span>
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="pd-btn pri" disabled={busy || !employeeId || !!elsewhere}>
          {t('d.fl.book')}
        </button>
        <button type="button" className="pd-btn" onClick={onDone}>
          {t('d.fl.close')}
        </button>
        <span className="pd-k">{t('d.fl.bookHint')}</span>
      </div>
    </form>
  );
}
