import { Fragment, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { CarPark, OccupancyCell, SlotType } from '@pareto/parking';
import { carParkSlots, companyConfigOf, withPlaceSlots } from '@pareto/parking';
import type { GateRow } from '@pareto/parking/contract';
import { href, PAGE_SIZE, ScreenHead, Show, usePaged, useRoute } from '@pareto/parking-ui';
import { LOCALE, useRt } from './i18n.js';
import { addDays, byRight, cellsForPart, cellsForSlot, inUse, mondayOf, releasedOf, summarize, USE_COLOR, USE_PARTS, useOf } from './model.js';
import { CardHead, Field, FileButton, useTip } from './parts.js';
import '../screens/parking.css';

/** A7: per car park and pool, used, released and free by day and slot (T6); the gate list for the day. */
export function Occupancy({ carParkId, at }: { carParkId?: string | undefined; at?: string | undefined } = {}) {
  const clock = useRoute('GET /api/demo/clock', {});
  const company = useRoute('GET /api/company', {});
  return (
    <Show res={clock}>
      {(c) => (
        <Show res={company}>
          {(co) => (co.carParks.length ? <OccupancyView today={c.now.slice(0, 10)} carParks={co.carParks} pools={co.pools} slots={withPlaceSlots(companyConfigOf(co.company), co).slotTypes} first={carParkId} gate={at === 'gate'} day={at && /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : undefined} /> : <NoCarPark />)}
        </Show>
      )}
    </Show>
  );
}

/** A company with no car park yet (new company in onboarding): a pointer, not a "not found" error. */
function NoCarPark() {
  const { t } = useRt();
  return (
    <p className="pd-k">
      {t('d.b4.occ.noCarPark')} <a href={href('setup')}>{t('d.onb.step.carParks')}</a>
    </p>
  );
}

type Pools = { id: string; carParkId: string; category: string; spaces: number }[];

/** The cell picked in the grids: a date, and a pool or the whole car park. */
type Pick = { date: string; poolId: string | null };

function OccupancyView({ today, carParks, pools, slots, first, gate, day }: { today: string; carParks: CarPark[]; pools: Pools; slots: SlotType[]; first?: string | undefined; gate?: boolean; day?: string | undefined }) {
  const { t, lang, l } = useRt();
  const [carParkId, setCarPark] = useState(carParks.find((c) => c.id === first)?.id ?? carParks[0]?.id ?? '');
  // Dashboard's gate list link: scroll to the gate list once it is drawn.
  useEffect(() => {
    if (gate) setTimeout(() => document.getElementById('gate-list')?.scrollIntoView({ block: 'start' }), 300);
  }, [gate]);
  // Parking use (U2): `#/occupancy/<car park>/<date>` opens the week of that day, the day picked.
  const [week, setWeekRaw] = useState(mondayOf(day ?? today));
  const [pick, setPick] = useState<Pick>({ date: day ?? today, poolId: null });
  // A new week picks its Monday (or today in this week); the gate list follows the picked date.
  const setWeek = (w: string) => {
    setWeekRaw(w);
    setPick({ date: w === mondayOf(today) ? today : w, poolId: null });
  };
  // T6: the car park's slots, or the day (its busiest moment).
  const [slotId, setSlotId] = useState<string>('busiest');
  const res = useRoute('GET /api/occupancy', { query: { carParkId, from: week, to: addDays(week, 4) } }, { keep: true });
  const last4 = useRoute('GET /api/occupancy', { query: { carParkId, from: addDays(today, -28), to: addDays(today, -1) } });
  const cp = carParks.find((x) => x.id === carParkId);
  const cpSlots = carParkSlots({ slotTypes: slots }, cp);
  const slot = cpSlots.find((x) => x.id === slotId) ?? null;
  const fmtDay = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', ...o });
  const days = Array.from({ length: 5 }, (_, i) => addDays(week, i));
  const pickCarPark = (id: string, date: string) => {
    if (id !== carParkId) setSlotId('busiest');
    setCarPark(id);
    setPick({ date, poolId: null });
  };

  return (
    <>
      <div className="rp-head">
        <ScreenHead id="A7" title={t('d.occupancy.title')} sub={t('r.occ.sub', { carPark: cp?.name ?? carParkId, week: fmtDay(week, { day: 'numeric', month: 'long', year: 'numeric' }) })} />
        <div className="rp-filters">
          <span className="rp-weeknav">
            <button type="button" className="pd-btn" aria-label={t('r.occ.prev')} title={t('r.occ.prev')} onClick={() => setWeek(addDays(week, -7))}>
              ‹
            </button>
            <button type="button" className="pd-btn" onClick={() => setWeek(mondayOf(today))} disabled={week === mondayOf(today)}>
              {t('r.occ.today')}
            </button>
            <button type="button" className="pd-btn" aria-label={t('r.occ.next')} title={t('r.occ.next')} onClick={() => setWeek(addDays(week, 7))}>
              ›
            </button>
          </span>
          <Field label={t('r.slot.pick')}>
            <select className="pd-select" value={slot ? slot.id : 'busiest'} onChange={(e) => setSlotId(e.target.value)}>
              <option value="busiest">{t('r.slot.busiest')}</option>
              {cpSlots.map((x) => (
                <option key={x.id} value={x.id}>
                  {`${l(x.label)} (${x.from}–${x.to})`}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      {/* Cyprien 10 Dec: every car park in one compact table; a cell picks the car park and the date below. */}
      <section className="pd-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table className="pd-table rp-heat rp-compact">
            <thead>
              <tr>
                <th>{t('r.occ.carParks')}</th>
                {days.map((d) => (
                  <th key={d} className="num rp-day" aria-current={d === today ? 'date' : undefined}>
                    {headCase(fmtDay(d, { weekday: 'short', day: 'numeric' }))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {carParks.map((c) => (
                <CarParkRow key={c.id} carPark={c} slot={slot ? (carParkSlots({ slotTypes: slots }, c).find((x) => x.id === slot.id) ?? null) : null} week={week} days={days} picked={c.id === carParkId ? pick.date : null} onPick={(d) => pickCarPark(c.id, d)} fmtDay={fmtDay} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Layout round 2 (M3): the pool grid is drawn (empty) while it loads, so the gate list below stays put. */}
      {res.state === 'error' ? (
        <Show res={res}>{() => null}</Show>
      ) : (
          <Grid
            {...(res.state === 'ok' ? {} : { loadingDays: days })}
            cells={res.state === 'ok' ? res.data.cells : []}
            asks={res.state === 'ok' ? (res.data.asks ?? []) : []}
            pools={pools.filter((p) => p.carParkId === carParkId)}
            carParkName={cp?.name ?? carParkId}
            slot={slot}
            today={today}
            pick={pick}
            onPick={setPick}
            fmtDay={fmtDay}
          />
      )}

      <div className="rp-row">
        <Gate carParkId={carParkId} today={today} date={pick.date} setDate={(date) => setPick({ date, poolId: pick.poolId })} fmtDay={fmtDay} />
        <section className="pd-card rp-side">
          <CardHead title={t('r.occ.last4')} />
          <Show res={last4}>
            {(v) => {
              const s = summarize(cellsForPart(v.cells, 'full'));
              return (
                <dl className="rp-dl">
                  <dt>{t('r.occ.avg')}</dt>
                  <dd>{s.avgPct}%</dd>
                  <dt>{t('r.occ.peak')}</dt>
                  <dd>{s.peak ? `${fmtDay(s.peak.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${s.peak.pct}%` : '–'}</dd>
                  <dt>{t('r.occ.releasedDays')}</dt>
                  <dd>{s.released}</dd>
                  <dt>{t('r.occ.relEmptyDays')}</dt>
                  <dd>{s.releasedEmpty}</dd>
                  <dt>{t('r.occ.fullDays')}</dt>
                  <dd>{s.fullDays}</dd>
                  {/* Q6 (Cyprien 10 Dec): no-shows and unused permits need gate or check-in data, out of scope. */}
                  <dt>{t('d.b4.occ.noShows')}</dt>
                  <dd className="pd-k" style={{ fontWeight: 400 }}>{t('d.b4.occ.needsGate')}</dd>
                </dl>
              );
            }}
          </Show>
        </section>
      </div>
    </>
  );
}

/** Sum of the cells' use parts (a car park's day). */
function sumUse(cells: OccupancyCell[]): ReturnType<typeof useOf> {
  const us = cells.map(useOf);
  const s = { size: 0, held: 0, releasedRebooked: 0, releasedEmpty: 0, booked: 0, lent: 0, vehicles: 0, free: 0 };
  for (const u of us) for (const k of Object.keys(s) as (keyof typeof s)[]) s[k] += u[k];
  return s;
}

/** One car park in the compact table: in use of its spaces per day, the day's busiest moment. */
function CarParkRow({
  carPark,
  slot,
  week,
  days,
  picked,
  onPick,
  fmtDay,
}: {
  carPark: CarPark;
  /** Run 5 D-08: the slot picked above (this car park's own slot of that id), or the day. */
  slot: SlotType | null;
  week: string;
  days: string[];
  picked: string | null;
  onPick(date: string): void;
  fmtDay(d: string, o: Intl.DateTimeFormatOptions): string;
}) {
  const { t } = useRt();
  const res = useRoute('GET /api/occupancy', { query: { carParkId: carPark.id, from: week, to: addDays(week, 4) } });
  const cells = res.state === 'ok' ? cellsForSlot(res.data.cells, slot) : [];
  return (
    <tr aria-selected={picked !== null}>
      <td className="rp-pool">
        <button type="button" className="rp-link" onClick={() => onPick(picked ?? days[0]!)}>
          {carPark.name}
        </button>
      </td>
      {days.map((d) => {
        const day = cells.filter((c) => c.date === d);
        if (!day.length)
          return (
            // Layout round 2 (M3): the loading cell has the filled cell's three lines, so rows keep their height.
            <td key={d} className="num rp-cell">
              <span className="rp-val">{res.state === 'loading' ? '…' : '–'}</span>
              <span className="rp-bar rp-bar-empty" aria-hidden="true" />
              <span className="rp-rel">{'\u00a0'}</span>
            </td>
          );
        const u = sumUse(day);
        const text = `${carPark.name}, ${fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })}: ${t('r.occ.inUse', { used: inUse(u), size: u.size })}`;
        return (
          <td key={d} className="num rp-cell rp-click" tabIndex={0} aria-label={text} aria-pressed={picked === d} onClick={() => onPick(d)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick(d))}>
            <span className="rp-val">
              <b>{inUse(u)}</b>
              <span className="rp-cap">/{u.size}</span>
              <Over used={inUse(u)} size={u.size} />
            </span>
            <Bar u={u} size={u.size} />
            {/* QW9: released that day, and how many stayed empty (not rebooked). */}
            {releasedOf(u).released ? (
              <span className="rp-rel" title={t('d.b7.occ.relTitle', { n: releasedOf(u).released, rebooked: releasedOf(u).rebooked, empty: releasedOf(u).notRebooked })}>
                {t('d.b7.occ.relCell', { n: releasedOf(u).released, empty: releasedOf(u).notRebooked })}
              </span>
            ) : (
              <span className="rp-rel">{'\u00a0'}</span>
            )}
          </td>
        );
      })}
    </tr>
  );
}

/** Run 5 D-08: more cars than spaces (Carpool 17/16) is flagged, not left for the reader to spot. */
function Over({ used, size }: { used: number; size: number }) {
  const { t } = useRt();
  if (used <= size) return null;
  return (
    <span className="rp-over" title={t('d.r3.occ.over', { n: used - size })} aria-label={t('d.r3.occ.over', { n: used - size })} style={{ color: 'var(--signal)', fontWeight: 700, marginLeft: 3 }}>
      +{used - size}
    </span>
  );
}

/** A pool's accessible and EV spaces, from its cells (the same every day). */
function featuresIn(cells: OccupancyCell[], poolId: string): NonNullable<OccupancyCell['features']> {
  return cells.find((c) => c.poolId === poolId && c.features?.length)?.features ?? [];
}

function Bar({ u, size }: { u: ReturnType<typeof useOf>; size: number }) {
  return (
    <span className="rp-bar" aria-hidden="true">
      {USE_PARTS.filter((k) => k !== 'free' && u[k] > 0).map((k) => (
        <i key={k} style={{ width: `${(u[k] / Math.max(1, size)) * 100}%`, background: USE_COLOR[k] }} />
      ))}
    </span>
  );
}

/**
 * Option A (Cyprien 10 Dec): one row per pool at its own size; each cell says spaces in use of the
 * pool's size and draws a bar of how they were used. Released spaces stay in their holder's pool.
 * The total row splits the day's cars by right to park.
 */
function Grid({
  cells,
  asks,
  pools,
  carParkName,
  slot,
  today,
  pick,
  onPick,
  fmtDay,
  loadingDays,
}: {
  /** While the week loads: its days, drawn with empty cells (no jump when it arrives). */
  loadingDays?: string[];
  cells: OccupancyCell[];
  asks: { date: string; n: number }[];
  pools: Pools;
  carParkName: string;
  slot: SlotType | null;
  today: string;
  pick: Pick;
  onPick(p: Pick): void;
  fmtDay(d: string, o: Intl.DateTimeFormatOptions): string;
}) {
  const { t } = useRt();
  const { tip, on } = useTip();
  const shown = cellsForSlot(cells, slot);
  const days = loadingDays ?? [...new Set(shown.map((c) => c.date))].sort();
  if (days.length === 0)
    return (
      <section className="pd-card">
        <p className="pd-k" role="status">
          {t('d.occ.noCells')}
        </p>
      </section>
    );
  const visitorPools = new Set(pools.filter((p) => p.category === 'visitor').map((p) => p.id));
  const keys = (p: Pick) => ({
    tabIndex: 0,
    'aria-pressed': pick.date === p.date && pick.poolId === p.poolId,
    onClick: () => onPick(p),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onPick(p);
      }
    },
  });
  return (
    <section className="pd-card rp-occ" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="rp-occgrid">
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table rp-heat">
          <thead>
            <tr>
              <th>{t('r.occ.pool')}</th>
              {days.map((d) => (
                <th key={d} className="num rp-day rp-click" aria-current={d === today ? 'date' : undefined} {...keys({ date: d, poolId: null })}>
                  {headCase(fmtDay(d, { weekday: 'short', day: 'numeric' }))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pools.map((p) => (
              <tr key={p.id}>
                <td className="rp-pool">
                  {t(`r.pool.${p.category}`)} <span className="pd-k">({p.spaces})</span>
                  {/* 10 Dec: accessible and EV spaces are part of the pool, not pools of their own. */}
                  {featuresIn(shown, p.id).length ? (
                    <span className="pd-k" style={{ display: 'block', fontSize: 11 }}>
                      {featuresIn(shown, p.id)
                        .map((f) => t('d.k4.featureN', { feature: t(`d.k4.f.${f.feature}`), n: f.spaces }))
                        .join(' · ')}
                    </span>
                  ) : null}
                </td>
                {days.map((d) => {
                  const c = shown.find((x) => x.poolId === p.id && x.date === d);
                  if (!c)
                    return (
                      <td key={d} className="num rp-cell">
                        <span className="rp-val">{loadingDays ? '…' : '–'}</span>
                        <span className="rp-bar rp-bar-empty" aria-hidden="true" />
                      </td>
                    );
                  const u = useOf(c);
                  const used = inUse(u);
                  const text = [
                    `${t(`r.pool.${p.category}`)}, ${fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })}: ${t('r.occ.inUse', { used, size: u.size })}`,
                    ...USE_PARTS.filter((k) => u[k] > 0).map((k) => `${t(`r.occ.u.${k}`)}: ${u[k]}`),
                    u.lent ? t('r.occ.u.lent', { n: u.lent }) : '',
                    ...(c.features ?? []).map((f) => t('r.occ.featUsed', { feature: t(`d.k4.f.${f.feature}`), used: f.used, n: f.spaces })),
                    c.closed ? t('r.occ.closed', { n: c.closed }) : '',
                    used > u.size ? t('d.r3.occ.over', { n: used - u.size }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <td key={d} className="num rp-cell rp-click" aria-label={text} {...on(text)} {...keys({ date: d, poolId: p.id })}>
                      <span className="rp-val">
                        <b>{used}</b>
                        <span className="rp-cap">/{u.size}</span>
                        <Over used={used} size={u.size} />
                        {c.closed ? (
                          <sup className="rp-closed" aria-hidden="true" title={t('r.occ.closed', { n: c.closed })}>
                            −{c.closed}
                          </sup>
                        ) : null}
                      </span>
                      <Bar u={u} size={u.size} />
                    </td>
                  );
                })}
              </tr>
            ))}
            {/* B8 (D-08): open day asks, so an empty day is not read as unwanted before its round. */}
            {loadingDays || asks.some((a) => days.includes(a.date)) ? (
              <tr>
                <td className="rp-pool">{t('d.b8.occ.asks')}</td>
                {days.map((d) => {
                  const n = asks.find((a) => a.date === d)?.n ?? 0;
                  return (
                    <td key={d} className="num" title={n ? t('d.b8.occ.asksWait', { n }) : undefined} aria-label={n ? t('d.b8.occ.asksWait', { n }) : undefined}>
                      {n ? <b>{n}</b> : <span className="pd-k">–</span>}
                    </td>
                  );
                })}
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <Detail loading={!!loadingDays} cells={shown.filter((c) => c.date === pick.date)} pools={pools} pick={pick} carParkName={carParkName} visitorPools={visitorPools} fmtDay={fmtDay} />
      </div>
      <div className="rp-foot pd-k">
        <span className="rp-ramp" style={{ marginLeft: 0, fontSize: 12 }}>
          {USE_PARTS.map((k) => (
            <span key={k}>
              <span className="rp-sw" style={{ background: USE_COLOR[k], border: '1px solid var(--border)' }} />
              {t(`r.occ.u.${k}`)}
            </span>
          ))}
        </span>
        <div>
          {t('r.occ.note.use')}
          {!cells.some((c) => c.part !== 'full') && slot ? <> · {t('r.occ.noHalf')}</> : null}
          {!slot && !cells.some((c) => c.part === 'full') ? <> · {t('d.occ.folded')}</> : null}
          <> · {t('r.slot.note')}</>
        </div>
      </div>
      {tip}
    </section>
  );
}

/** The picked cell's breakdown: a pool's spaces by use, or the car park's day with its cars by right to park. */
function Detail({
  cells,
  pools,
  pick,
  carParkName,
  visitorPools,
  fmtDay,
  loading,
}: {
  /** While the week loads: the same lines, dimmed, so the page keeps its height. */
  loading?: boolean;
  cells: OccupancyCell[];
  pools: Pools;
  pick: Pick;
  carParkName: string;
  visitorPools: Set<string>;
  fmtDay(d: string, o: Intl.DateTimeFormatOptions): string;
}) {
  const { t } = useRt();
  const pool = pick.poolId ? pools.find((p) => p.id === pick.poolId) : undefined;
  const mine = pool ? cells.filter((c) => c.poolId === pool.id) : cells;
  const head = `${headCase(fmtDay(pick.date, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${pool ? t(`r.pool.${pool.category}`) : carParkName}`;
  if (!mine.length && !loading)
    return (
      <aside className="rp-detail" aria-live="polite">
        <h3>{head}</h3>
        <p className="pd-k">{t('d.occ.noCells')}</p>
      </aside>
    );
  const u = sumUse(mine);
  const right = byRight(mine, visitorPools);
  const c = pool ? mine[0] : undefined;
  return (
    <aside className={loading ? 'rp-detail rp-wait' : 'rp-detail'} aria-live="polite" aria-busy={loading || undefined}>
      <h3>{head}</h3>
      <p className="rp-detail-big">
        <b>{inUse(u)}</b> <span className="pd-k">/ {u.size}</span>
      </p>
      <dl className="rp-dl">
        {USE_PARTS.filter((k) => loading || u[k] > 0).map((k) => (
          <Fragment key={k}>
            <dt>
              <span className="rp-sw" style={{ background: USE_COLOR[k], border: '1px solid var(--border)' }} />
              {t(`r.occ.u.${k}`)}
            </dt>
            <dd>{u[k]}</dd>
          </Fragment>
        ))}
      </dl>
      {u.lent ? <p className="pd-k rp-detail-note">{t('r.occ.u.lent', { n: u.lent })}</p> : null}
      {loading ? <p className="pd-k rp-detail-note">{'\u00a0'}</p> : null}
      {/* QW9 (run 4 MOB-11): released spaces of the day, beside what is in use. */}
      {loading || releasedOf(u).released ? (
        <>
          <h4 className="rp-h3">{t('d.b7.occ.head')}</h4>
          <dl className="rp-dl" aria-label={t('d.b7.occ.head')}>
            <dt>{t('d.b7.occ.released')}</dt>
            <dd>{releasedOf(u).released}</dd>
            <dt>{t('d.b7.occ.rebooked')}</dt>
            <dd>{releasedOf(u).rebooked}</dd>
            <dt>{t('d.b7.occ.notRebooked')}</dt>
            <dd style={releasedOf(u).notRebooked ? { color: '#9A6700' } : undefined}>{releasedOf(u).notRebooked}</dd>
          </dl>
        </>
      ) : null}
      {c?.features?.length ? <p className="pd-k rp-detail-note">{c.features.map((f) => t('r.occ.featUsed', { feature: t(`d.k4.f.${f.feature}`), used: f.used, n: f.spaces })).join(' · ')}</p> : null}
      {c?.closed ? <p className="pd-k rp-detail-note">{t('r.occ.closed', { n: c.closed })}</p> : null}
      {pool ? null : (
        <>
          <h4 className="rp-h3">{t('r.occ.byRightHead')}</h4>
          <dl className="rp-dl">
            {(['permits', 'daily', 'visitors', 'vehicles'] as const)
              .filter((k) => loading || right[k] > 0)
              .map((k) => (
                <Fragment key={k}>
                  <dt>{t(`r.occ.r.${k}`)}</dt>
                  <dd>{right[k]}</dd>
                </Fragment>
              ))}
          </dl>
        </>
      )}
    </aside>
  );
}

/** The days a guard or reception can prepare: today and the next 7 working days' calendar (R5). */
export function gateDays(today: string, ahead = 7): string[] {
  return Array.from({ length: ahead + 1 }, (_, i) => addDays(today, i));
}

function Gate({
  carParkId,
  today,
  date,
  setDate,
  fmtDay,
}: {
  carParkId: string;
  today: string;
  date: string;
  setDate(d: string): void;
  fmtDay(d: string, o: Intl.DateTimeFormatOptions): string;
}) {
  const { t } = useRt();
  const [q, setQ] = useState('');
  // The date picked in the grids, even outside the next working days.
  const options = gateDays(today).includes(date) ? gateDays(today) : [date, ...gateDays(today)].sort();
  const res = useRoute('GET /api/occupancy/gate', { query: { carParkId, date } });
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }} id="gate-list">
      <div className="rp-cardhead" style={{ padding: '14px 16px 8px' }}>
        <h2>{t('r.occ.gate', { date: fmtDay(date, { weekday: 'long', day: 'numeric', month: 'long' }) })}</h2>
        <select className="pd-select" aria-label={t('d.gate.day')} value={date} onChange={(e) => setDate(e.target.value)}>
          {options.map((d) => (
            <option key={d} value={d}>
              {d === today ? `${t('d.gate.today')} · ` : ''}
              {headCase(fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' }))}
            </option>
          ))}
        </select>
        <input className="dk-input" type="search" placeholder={t('r.occ.filter')} aria-label={t('r.occ.filter')} value={q} onChange={(e) => setQ(e.target.value)} />
        <FileButton
          route="GET /api/exports/access.xlsx"
          args={{ query: { date } }}
          file={`access-${date}.xlsx`}
          small
          title={t('d.gate.exportTitle')}
          csv={{ route: 'GET /api/exports/access.csv', args: { query: { carParkId, date } }, file: `access-${carParkId}-${date}.csv` }}
        >
          {t('r.occ.gateExport')}
        </FileButton>
      </div>
      <Show res={res}>{(g) => <GateTable rows={g.rows} q={q} />}</Show>
    </section>
  );
}

const WHY_ORDER: GateRow['why'][] = ['reducedMobility', 'visitor', 'booking', 'carpool', 'permit'];

function GateTable({ rows, q }: { rows: GateRow[]; q: string }) {
  const { t } = useRt();
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows
      .filter((r) => !s || `${r.name} ${r.plate ?? ''} ${r.visitor ?? ''}`.toLowerCase().includes(s))
      .sort((a, b) => WHY_ORDER.indexOf(a.why) - WHY_ORDER.indexOf(b.why) || a.name.localeCompare(b.name));
  }, [rows, q]);
  // Layout round 2 (M7): 50 rows a page.
  const page = usePaged(shown, q);
  return (
    <>
      <div className="rp-scroll">
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('r.occ.who')}</th>
              <th>{t('r.occ.plate')}</th>
              <th>{t('r.occ.why')}</th>
              <th>{t('r.occ.when')}</th>
            </tr>
          </thead>
          <tbody>
            {page.rows.map((r, i) => (
              <tr key={`${r.employeeId}-${r.why}-${i}`}>
                <td>
                  {/* Desk rule: a person's name opens their person page. */}
                  {r.visitor ? (
                    <>
                      {r.visitor} <span className="pd-k">· {t('r.occ.visitorOf', { name: r.name })}</span>
                    </>
                  ) : r.employeeId ? (
                    <a href={href('people', r.employeeId)}>{r.name}</a>
                  ) : (
                    r.name
                  )}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.plate ?? '–'}</td>
                <td>{t(`r.why.${r.why}`)}</td>
                <td>{t(`r.part.${r.part}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > PAGE_SIZE ? page.pager : <div className="rp-foot pd-k">{t('r.occ.rows', { n: shown.length })}</div>}
    </>
  );
}

/** W2: a date opening a heading or column title starts upper case ("Mer. 9 déc."). */
function headCase(x: string): string {
  return x.charAt(0).toLocaleUpperCase() + x.slice(1);
}
