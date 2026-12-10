import { useMemo, useState } from 'react';
import type { CarPark, OccupancyCell, SlotType } from '@pareto/parking';
import { carParkSlots, companyConfigOf } from '@pareto/parking';
import type { GateRow } from '@pareto/parking/contract';
import { href, ScreenHead, Show, spaceLabel, useRoute } from '@pareto/parking-ui';
import { LOCALE, useRt } from './i18n.js';
import { addDays, BLUE_RAMP, cellsForPart, cellsForSlot, measure, mondayOf, shadeStep, summarize, type OccupancyMeasure } from './model.js';
import { CardHead, Field, FileButton, Toggle, useTip } from './parts.js';
import '../screens/parking.css';

/** A7: per car park and pool, used, released and free by day and slot (T6); the gate list for the day. */
export function Occupancy() {
  const clock = useRoute('GET /api/demo/clock', {});
  const company = useRoute('GET /api/company', {});
  return (
    <Show res={clock}>
      {(c) => (
        <Show res={company}>
          {(co) => (co.carParks.length ? <OccupancyView today={c.now.slice(0, 10)} carParks={co.carParks} pools={co.pools} slots={companyConfigOf(co.company).slotTypes} /> : <NoCarPark />)}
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
      {t('d.b4.occ.noCarPark')} <a href={href('onboarding', 'carParks')}>{t('d.onb.step.carParks')}</a>
    </p>
  );
}

type Pools = { id: string; carParkId: string; category: string; spaces: number }[];

function OccupancyView({ today, carParks, pools, slots }: { today: string; carParks: CarPark[]; pools: Pools; slots: SlotType[] }) {
  const { t, lang, l } = useRt();
  const [carParkId, setCarPark] = useState(carParks[0]?.id ?? '');
  const [week, setWeek] = useState(mondayOf(today));
  const [view, setView] = useState<OccupancyMeasure>('used');
  // T6: the car park's slots, or the day (its busiest moment).
  const [slotId, setSlotId] = useState<string>('busiest');
  const res = useRoute('GET /api/occupancy', { query: { carParkId, from: week, to: addDays(week, 4) } });
  const last4 = useRoute('GET /api/occupancy', { query: { carParkId, from: addDays(today, -28), to: addDays(today, -1) } });
  const cp = carParks.find((x) => x.id === carParkId);
  const cpSlots = carParkSlots({ slotTypes: slots }, cp);
  const slot = cpSlots.find((x) => x.id === slotId) ?? null;
  const fmtDay = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', ...o });

  return (
    <>
      <div className="rp-head">
        <ScreenHead id="A7" title={t('d.occupancy.title')} sub={t('r.occ.sub', { carPark: cp?.name ?? carParkId, week: fmtDay(week, { day: 'numeric', month: 'long', year: 'numeric' }) })} />
        <div className="rp-filters">
          <Field label={t('r.occ.carPark')}>
            <select className="pd-select" value={carParkId} onChange={(e) => setCarPark(e.target.value)}>
              {carParks.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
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
          <Toggle<OccupancyMeasure> label={t('r.occ.pool')} value={view} onChange={setView} options={(['used', 'released', 'free'] as const).map((v) => ({ v, label: t(`r.occ.${v}`) }))} />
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

      <Show res={res}>{(v) => <Grid cells={v.cells} pools={pools.filter((p) => p.carParkId === carParkId)} view={view} slot={slot} today={today} fmtDay={fmtDay} />}</Show>

      <div className="rp-row">
        <Gate carParkId={carParkId} today={today} fmtDay={fmtDay} />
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

/** A pool's accessible and EV spaces, from its cells (the same every day). */
function featuresIn(cells: OccupancyCell[], poolId: string): NonNullable<OccupancyCell['features']> {
  return cells.find((c) => c.poolId === poolId && c.features?.length)?.features ?? [];
}

function Grid({
  cells,
  pools,
  view,
  slot,
  today,
  fmtDay,
}: {
  cells: OccupancyCell[];
  pools: Pools;
  view: OccupancyMeasure;
  slot: SlotType | null;
  today: string;
  fmtDay(d: string, o: Intl.DateTimeFormatOptions): string;
}) {
  const { t } = useRt();
  const { tip, on } = useTip();
  const shown = cellsForSlot(cells, slot);
  const days = [...new Set(shown.map((c) => c.date))].sort();
  if (days.length === 0)
    return (
      <section className="pd-card">
        <p className="pd-k" role="status">
          {t('d.occ.noCells')}
        </p>
      </section>
    );
  const totals = days.map((d) => {
    const cs = shown.filter((c) => c.date === d);
    return { used: cs.reduce((a, c) => a + measure(c, view), 0), cap: cs.reduce((a, c) => a + c.capacity, 0) };
  });
  return (
    <section className="pd-card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table rp-heat">
          <thead>
            <tr>
              <th>{t('r.occ.pool')}</th>
              {days.map((d) => (
                <th key={d} className="num rp-day" aria-current={d === today ? 'date' : undefined}>
                  {fmtDay(d, { weekday: 'short', day: 'numeric' })}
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
                      <td key={d} className="num">
                        –
                      </td>
                    );
                  const val = measure(c, view);
                  const step = view === 'used' && c.capacity ? shadeStep(val / c.capacity) : -1;
                  const cellText = t('r.occ.cell', {
                    pool: t(`r.pool.${p.category}`),
                    date: fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }),
                    used: c.granted + c.booked,
                    cap: c.capacity,
                    granted: c.granted,
                    booked: c.booked,
                    released: c.released,
                    free: c.free,
                  });
                  // The day's pool differs from its size: released yearly spaces move to Occasional for the
                  // day (yearly -n, occasional +n); a closure takes spaces out. The cell says so (Cyprien 10 Dec).
                  const moved = c.capacity - (p.spaces - (c.closed ?? 0));
                  const feats = (c.features ?? []).map((f) => t('r.occ.featUsed', { feature: t(`d.k4.f.${f.feature}`), used: f.used, n: f.spaces }));
                  const parts = [cellText, ...feats, c.closed ? t('r.occ.closed', { n: c.closed }) : '', moved > 0 ? t('d.b4.occ.plus', { n: moved, size: p.spaces }) : moved < 0 ? t('d.b4.occ.minus', { n: -moved, size: p.spaces }) : ''];
                  const text = parts.filter(Boolean).join(' · ');
                  return (
                    <td
                      key={d}
                      className="num rp-cell"
                      tabIndex={0}
                      aria-label={text}
                      style={step >= 0 ? { background: BLUE_RAMP[step], color: step >= 4 ? '#fff' : undefined } : undefined}
                      {...on(text)}
                    >
                      {val}
                      {c.capacity !== p.spaces ? <span className="rp-cap">/{c.capacity}</span> : null}
                      {c.closed ? (
                        <sup className="rp-closed" aria-hidden="true" title={t('r.occ.closed', { n: c.closed })}>
                          −{c.closed}
                        </sup>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="rp-total">
              <td>{t('r.occ.all')}</td>
              {totals.map((x, i) => (
                <td key={days[i]} className="num rp-day">
                  {x.used} <span className="pd-k">/ {x.cap}</span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="rp-foot pd-k">
        {t(`r.occ.note.${view}`)} {t('d.b4.occ.capNote')}
        {!cells.some((c) => c.part !== 'full') && slot ? <> · {t('r.occ.noHalf')}</> : null}
        {!slot && !cells.some((c) => c.part === 'full') ? <> · {t('d.occ.folded')}</> : null}
        <> · {t('r.slot.note')}</>
        {view === 'used' ? (
          <span className="rp-ramp" aria-hidden="true">
            {['<60%', '60%', '70%', '85%', '97%'].map((l, i) => (
              <span key={l}>
                <span className="rp-sw" style={{ background: i === 0 ? '#fff' : BLUE_RAMP[[1, 2, 4, 5][i - 1]!], border: '1px solid var(--border)' }} />
                {l}
              </span>
            ))}
          </span>
        ) : null}
      </div>
      {tip}
    </section>
  );
}

/** The days a guard or reception can prepare: today and the next 7 working days' calendar (R5). */
export function gateDays(today: string, ahead = 7): string[] {
  return Array.from({ length: ahead + 1 }, (_, i) => addDays(today, i));
}

function Gate({ carParkId, today, fmtDay }: { carParkId: string; today: string; fmtDay(d: string, o: Intl.DateTimeFormatOptions): string }) {
  const { t } = useRt();
  const [q, setQ] = useState('');
  const [date, setDate] = useState(today);
  const res = useRoute('GET /api/occupancy/gate', { query: { carParkId, date } });
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }}>
      <div className="rp-cardhead" style={{ padding: '14px 16px 8px' }}>
        <h2>{t('r.occ.gate', { date: fmtDay(date, { weekday: 'long', day: 'numeric', month: 'long' }) })}</h2>
        <select className="pd-select" aria-label={t('d.gate.day')} value={date} onChange={(e) => setDate(e.target.value)}>
          {gateDays(today).map((d) => (
            <option key={d} value={d}>
              {d === today ? `${t('d.gate.today')} · ` : ''}
              {fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' })}
            </option>
          ))}
        </select>
        <input className="dk-input" type="search" placeholder={t('r.occ.filter')} aria-label={t('r.occ.filter')} value={q} onChange={(e) => setQ(e.target.value)} />
        <FileButton
          route="GET /api/exports/access.xlsx"
          args={{ query: { date } }}
          file={`access-${date}.xlsx`}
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
  const { t, lang } = useRt();
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows
      .filter((r) => !s || `${r.name} ${r.plate ?? ''} ${r.visitor ?? ''} ${r.space ?? ''}`.toLowerCase().includes(s))
      .sort((a, b) => WHY_ORDER.indexOf(a.why) - WHY_ORDER.indexOf(b.why) || (a.space ?? 'zz').localeCompare(b.space ?? 'zz') || a.name.localeCompare(b.name));
  }, [rows, q]);
  return (
    <>
      <div className="rp-scroll">
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('r.occ.space')}</th>
              <th>{t('r.occ.who')}</th>
              <th>{t('r.occ.plate')}</th>
              <th>{t('r.occ.why')}</th>
              <th>{t('r.occ.when')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={`${r.employeeId}-${r.why}-${i}`}>
                <td style={{ whiteSpace: 'nowrap' }}>{r.space ? spaceLabel(r.space, lang) : '–'}</td>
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
      <div className="rp-foot pd-k">{t('r.occ.rows', { n: shown.length })}</div>
    </>
  );
}
