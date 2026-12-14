import { useState } from 'react';
import type { ParkingUseCarPark, ParkingUseDay, ParkingUseView, PermitShareGroup } from '@pareto/parking/contract';
import { USE_WEEKDAYS } from '@pareto/parking/contract';
import type { Lang } from '@pareto/parking/types';
import { href, ScreenHead, Segmented, Show, StatTile, StatTiles, useApi, useRoute } from '@pareto/parking-ui';
import { useCompany } from '../lib/data.js';
import { useAccess } from '../lib/roles.js';
import { fmtDate, fmtNum, fmtPeriod } from '../lib/format.js';
import { LOCALE, useRt } from './i18n.js';
import { CardHead, Field, FileButton, Swatch, useTip } from './parts.js';

/** Chart colours: booked spaces in the accent blue, day requests left waiting in the signal red. */
const USED = '#1d4ed8';
const WAITING = '#c2410c';

type Period = { id: string; from: string; to: string };

const addDaysIso = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** The periods offered: year to date, last year, the last 3 months, then each month of the year. */
function periodsOf(today: string): Period[] {
  const y = Number(today.slice(0, 4));
  const yesterday = addDaysIso(today, -1);
  const m = Number(today.slice(5, 7));
  const months: Period[] = [];
  for (let k = m; k >= 1; k--) {
    const mm = `${y}-${String(k).padStart(2, '0')}`;
    const end = addDaysIso(`${k === 12 ? y + 1 : y}-${String(k === 12 ? 1 : k + 1).padStart(2, '0')}-01`, -1);
    months.push({ id: mm, from: `${mm}-01`, to: end < yesterday ? end : yesterday });
  }
  return [{ id: 'year', from: `${y}-01-01`, to: yesterday }, { id: 'last90', from: addDaysIso(today, -91), to: yesterday }, { id: 'lastYear', from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }, ...months.filter((p) => p.from <= p.to)];
}

/**
 * Reports review U2 (Cyprien 14 Dec): how full the car parks got over a period and how often people
 * were turned away: percentiles, a bar per day, weekdays, months, releases rebooked, permit share.
 * Mobility manager, HR, finance; the auditor reads it too. The Occupancy grid shows one week.
 */
export function ParkingUse() {
  const clock = useRoute('GET /api/demo/clock', {});
  return <Show res={clock}>{(c) => <ParkingUseScreen today={c.now.slice(0, 10)} />}</Show>;
}

function ParkingUseScreen({ today }: { today: string }) {
  const { t, lang } = useRt();
  const company = useCompany();
  const mock = useApi().mock;
  const periods = periodsOf(today);
  const [periodId, setPeriodId] = useState('year');
  const [siteId, setSiteId] = useState('');
  const period = periods.find((p) => p.id === periodId) ?? periods[0]!;
  const query = { from: period.from, to: period.to, ...(siteId ? { siteId } : {}) };
  const res = useRoute('GET /api/reports/parking-use', { query }, { keep: true });
  const monthName = (mm: string) => new Date(`${mm}-15T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const periodLabel = (p: Period) => (p.id === 'year' ? t('r.pu.period.year') : p.id === 'last90' ? t('r.pu.period.last90') : p.id === 'lastYear' ? t('r.pu.period.lastYear', { year: Number(today.slice(0, 4)) - 1 }) : monthName(p.id));
  return (
    <>
      <div className="rp-head">
        <ScreenHead id="A7" title={t('r.pu.title')} sub={period.from <= period.to ? fmtPeriod(period.from, period.to, lang) : ''} />
        <div className="rp-filters">
          <Field label={t('r.pu.period')}>
            <select className="pd-select" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {periodLabel(p)}
                </option>
              ))}
            </select>
          </Field>
          {company && company.sites.length > 1 ? (
            <Field label={t('r.site')}>
              <select className="pd-select" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                <option value="">{t('r.allSites')}</option>
                {company.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <FileButton route="GET /api/exports/parking-use.xlsx" args={{ query }} file={`parking-use-${period.from}-${period.to}.xlsx`} disabled={mock} title={mock ? t('r.ms.reportMock') : undefined}>
            {t('r.pu.xlsx')}
          </FileButton>
        </div>
      </div>
      <Show res={res}>{(v) => (v.days ? <UseBody v={v} lang={lang} /> : <p className="pd-k rp-empty">{t('r.pu.noDays')}</p>)}</Show>
    </>
  );
}

function UseBody({ v, lang }: { v: ParkingUseView; lang: Lang }) {
  const { t } = useRt();
  const n = (x: number) => fmtNum(x, lang);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');
  const unmetDays = v.total.unmetDays;
  return (
    <>
      <StatTiles label={t('r.pu.title')}>
        <StatTile label={t('r.pu.spaces')} value={n(v.total.spaces)} sub={t('r.pu.spacesSub', { parks: v.carParks.length, days: v.days })} />
        <StatTile label={t('r.pu.median')} value={n(v.total.stats.median)} sub={t('r.pu.ofSpaces', { pct: pct(v.total.stats.median, v.total.spaces) })} />
        <StatTile label={t('r.pu.p95')} value={n(v.total.stats.p95)} sub={t('r.pu.p95Sub', { days: v.total.stats.days95 })} target="pu-days" />
        <StatTile label={t('r.pu.unmetDays')} value={n(unmetDays)} sub={t('r.pu.unmetSub', { unmet: n(v.total.unmet), refused: n(v.total.refused) })} tone={unmetDays ? 'warn' : undefined} target="pu-months" />
        <StatTile label={t('r.pu.rebooked')} value={pct(v.total.rebooked, v.total.released)} sub={t('r.pu.rebookedSub', { rebooked: n(v.total.rebooked), released: n(v.total.released) })} target="pu-releases" />
      </StatTiles>

      <section className="pd-card" id="pu-days">
        <CardHead title={t('r.pu.byPark')} note={t('r.pu.byParkNote')}>
          <span className="rp-legend">
            <Swatch color={USED}>{t('r.pu.legend.used')}</Swatch>
            <Swatch color={WAITING}>{t('r.pu.legend.waiting')}</Swatch>
          </span>
        </CardHead>
        <div className="pd-stack">
          {v.carParks.map((c) => (
            <CarParkUse key={c.carParkId} c={c} lang={lang} />
          ))}
        </div>
      </section>

      <div className="rp-row">
        <section className="pd-card rp-main">
          <CardHead title={t('r.pu.weekdays')} note={t('r.pu.weekdaysNote')} />
          <Weekdays v={v} lang={lang} />
        </section>
        <section className="pd-card rp-side" id="pu-releases">
          <CardHead title={t('r.pu.releases')} note={t('r.pu.releasesNote')} />
          <Releases v={v} lang={lang} />
        </section>
      </div>

      <section className="pd-card" id="pu-months">
        <CardHead title={t('r.pu.months')} />
        <Months v={v} lang={lang} />
      </section>

      {v.permitShare.length ? (
        <section className="pd-card">
          <PermitShare groups={v.permitShare} lang={lang} />
        </section>
      ) : null}
    </>
  );
}

/** One car park: its percentiles beside a bar per working day (click: that week on Occupancy). */
function CarParkUse({ c, lang }: { c: ParkingUseCarPark; lang: Lang }) {
  const { t } = useRt();
  // The auditor reads this page but not Occupancy: no links there.
  const toOccupancy = useAccess()?.see.includes('occupancy') ?? false;
  const n = (x: number) => fmtNum(x, lang);
  return (
    <div className="pd-stack">
      <div className="rp-cardhead">
        <h3 className="rp-h3">
          {toOccupancy ? <a href={href('occupancy', c.carParkId)}>{c.name}</a> : c.name}
        </h3>
        <span className="pd-k">{t('r.pu.parkSub', { spaces: n(c.spaces), permits: n(c.permits) })}</span>
      </div>
      <DayStrip c={c} lang={lang} links={toOccupancy} />
      <table className="pd-table rp-compact">
        <thead>
          <tr>
            <th className="num">{t('r.pu.col.median')}</th>
            <th className="num">{t('r.pu.col.p85')}</th>
            <th className="num">{t('r.pu.col.p95')}</th>
            <th className="num">{t('r.pu.col.max')}</th>
            <th className="num">{t('r.pu.col.days85')}</th>
            <th className="num">{t('r.pu.col.days95')}</th>
            <th className="num">{t('r.pu.col.waiting')}</th>
            <th className="num">{t('r.pu.col.refused')}</th>
            <th className="num">{t('r.pu.col.day')}</th>
            <th className="num">{t('r.pu.col.visitors')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="num">{n(c.stats.median)}</td>
            <td className="num">{n(c.stats.p85)}</td>
            <td className="num">{n(c.stats.p95)}</td>
            <td className="num">
              {n(c.stats.max)}
              {c.stats.maxDate ? <div className="pd-k">{fmtDate(c.stats.maxDate, lang)}</div> : null}
            </td>
            <td className="num">{n(c.stats.days85)}</td>
            <td className="num">{n(c.stats.days95)}</td>
            <td className="num">
              {n(c.unmet.requests)}
              <div className="pd-k">{t('r.pu.onDays', { n: c.unmet.days })}</div>
            </td>
            <td className="num">
              {n(c.refused.requests)}
              <div className="pd-k">{t('r.pu.onDays', { n: c.refused.days })}</div>
            </td>
            <td className="num">{n(c.dayBookings)}</td>
            <td className="num">{n(c.visitors)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** A bar per working day up to the car spaces (dashed line); a red tick under the days with requests left waiting. */
function DayStrip({ c, lang, links }: { c: ParkingUseCarPark; lang: Lang; links: boolean }) {
  const { t } = useRt();
  const tip = useTip();
  const days = c.days;
  if (!days.length) return null;
  const W = 900;
  const H = 110;
  const top = 8;
  const base = 84;
  const max = Math.max(1, c.spaces, ...days.map((d) => d.used));
  const step = W / days.length;
  const bw = Math.max(1, step - (step > 4 ? 2 : 0.5));
  const y = (x: number) => base - ((base - top) * x) / max;
  const months = days.reduce<{ i: number; m: string }[]>((a, d, i) => (a.at(-1)?.m === d.date.slice(0, 7) ? a : [...a, { i, m: d.date.slice(0, 7) }]), []);
  const monthShort = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', month: 'short' });
  const text = (d: ParkingUseDay) => (
    <>
      <strong>{fmtDate(d.date, lang)}</strong>
      <div>{t('r.pu.tip.used', { used: d.used, spaces: d.spaces })}</div>
      {d.unmet ? <div>{t('r.pu.tip.waiting', { n: d.unmet })}</div> : null}
      {d.refused ? <div>{t('r.pu.tip.refused', { n: d.refused })}</div> : null}
    </>
  );
  return (
    <>
      <svg className="rp-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('r.pu.stripLabel', { name: c.name })}>
        <text className="rp-axis" x={0} y={y(c.spaces) - 3}>
          {c.spaces}
        </text>
        {days.map((d, i) => (
          <a key={d.date} {...(links ? { href: href('occupancy', c.carParkId, d.date) } : {})} className="rp-hit" {...tip.on(text(d))}>
            <rect x={i * step} y={top} width={Math.max(step, 1)} height={base - top + 10} fill="transparent" />
            <rect x={i * step} y={y(d.used)} width={bw} height={Math.max(0, base - y(d.used))} rx={bw > 4 ? 2 : 0} fill={USED} />
            {d.unmet ? <rect x={i * step} y={base + 3} width={bw} height={5} fill={WAITING} /> : null}
          </a>
        ))}
        <line x1={0} x2={W} y1={y(c.spaces)} y2={y(c.spaces)} stroke="currentColor" strokeOpacity={0.45} strokeDasharray="4 3" />
        <line x1={0} x2={W} y1={base} y2={base} stroke="currentColor" strokeOpacity={0.2} />
        {months.map((m) => (
          <text key={m.m} className="rp-axis" x={m.i * step} y={H - 2}>
            {monthShort(m.m)}
          </text>
        ))}
      </svg>
      {tip.tip}
    </>
  );
}

/** Weekday rows of every car park: mean booked and the 90th percentile, against the spaces. */
function Weekdays({ v, lang }: { v: ParkingUseView; lang: Lang }) {
  const { t } = useRt();
  const wds = USE_WEEKDAYS.filter((w) => v.carParks.some((c) => c.byWeekday.some((x) => x.weekday === w && x.days > 0)));
  return (
    <div className="rp-scroll">
      <table className="pd-table rp-compact">
        <thead>
          <tr>
            <th>{t('r.pu.col.park')}</th>
            {wds.map((w) => (
              <th key={w} className="num">
                {t(`r.pu.wd.${w}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {v.carParks.map((c) => (
            <tr key={c.carParkId}>
              <td>
                {c.name}
                <div className="pd-k">{t('r.pu.spacesN', { n: c.spaces })}</div>
              </td>
              {wds.map((w) => {
                const x = c.byWeekday.find((b) => b.weekday === w);
                return (
                  <td key={w} className="num">
                    {x?.days ? fmtNum(x.mean, lang) : '–'}
                    {x?.days ? <div className="pd-k">{t('r.pu.p90', { n: fmtNum(x.p90, lang) })}</div> : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Released days and how many a colleague booked, per car park and weekday. */
function Releases({ v, lang }: { v: ParkingUseView; lang: Lang }) {
  const { t } = useRt();
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');
  return (
    <div className="rp-scroll">
      <table className="pd-table rp-compact">
        <thead>
          <tr>
            <th>{t('r.pu.col.park')}</th>
            <th className="num">{t('r.pu.col.released')}</th>
            <th className="num">{t('r.pu.col.rebooked')}</th>
          </tr>
        </thead>
        <tbody>
          {v.carParks.map((c) => {
            const worst = [...c.releases.byWeekday].filter((x) => x.released >= 10).sort((a, b) => a.rebooked / a.released - b.rebooked / b.released)[0];
            return (
              <tr key={c.carParkId}>
                <td>
                  {c.name}
                  {worst ? <div className="pd-k">{t('r.pu.leastRebooked', { day: t(`r.pu.wd.${worst.weekday}`), pct: pct(worst.rebooked, worst.released) })}</div> : null}
                </td>
                <td className="num">{fmtNum(c.releases.released, lang)}</td>
                <td className="num">{pct(c.releases.rebooked, c.releases.released)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Month rows, all car parks shown together. */
function Months({ v, lang }: { v: ParkingUseView; lang: Lang }) {
  const { t } = useRt();
  const n = (x: number) => fmtNum(x, lang);
  const months = [...new Set(v.carParks.flatMap((c) => c.byMonth.map((m) => m.month)))].sort();
  const rows = months.map((month) => {
    const ms = v.carParks.flatMap((c) => c.byMonth.filter((m) => m.month === month));
    const sum = (f: (m: (typeof ms)[number]) => number) => ms.reduce((a, m) => a + f(m), 0);
    return { month, mean: sum((m) => m.mean), max: sum((m) => m.max), daysUnmet: Math.max(0, ...ms.map((m) => m.daysUnmet)), unmet: sum((m) => m.unmet), refused: sum((m) => m.refused), released: sum((m) => m.released), rebooked: sum((m) => m.rebooked), dayBookings: sum((m) => m.dayBookings), visitors: sum((m) => m.visitors) };
  });
  const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', month: 'short', year: 'numeric' });
  return (
    <div className="rp-scroll">
      <table className="pd-table rp-compact">
        <thead>
          <tr>
            <th>{t('r.pu.col.month')}</th>
            <th className="num">{t('r.pu.col.mean')}</th>
            <th className="num">{t('r.pu.col.maxSum')}</th>
            <th className="num">{t('r.pu.col.daysWaiting')}</th>
            <th className="num">{t('r.pu.col.waiting')}</th>
            <th className="num">{t('r.pu.col.refused')}</th>
            <th className="num">{t('r.pu.col.released')}</th>
            <th className="num">{t('r.pu.col.rebooked')}</th>
            <th className="num">{t('r.pu.col.day')}</th>
            <th className="num">{t('r.pu.col.visitors')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.month}>
              <td>{monthName(r.month)}</td>
              <td className="num">{n(r.mean)}</td>
              <td className="num">{n(r.max)}</td>
              <td className="num">{n(r.daysUnmet)}</td>
              <td className="num">{n(r.unmet)}</td>
              <td className="num">{n(r.refused)}</td>
              <td className="num">{n(r.released)}</td>
              <td className="num">{r.released ? `${Math.round((r.rebooked / r.released) * 100)} %` : '–'}</td>
              <td className="num">{n(r.dayBookings)}</td>
              <td className="num">{n(r.visitors)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Who holds the permits: share of staff with a permit by department, contract, distance (grade for HR). */
function PermitShare({ groups, lang }: { groups: PermitShareGroup[]; lang: Lang }) {
  const { t } = useRt();
  const [by, setBy] = useState<PermitShareGroup['by']>(groups[0]!.by);
  const g = groups.find((x) => x.by === by) ?? groups[0]!;
  const label = (k: string) => (g.by === 'contract' || g.by === 'distance' ? t(`r.pu.band.${k}`) : k);
  const staff = g.rows.reduce((a, r) => a + r.staff, 0);
  const holders = g.rows.reduce((a, r) => a + r.holders, 0);
  const all = staff ? holders / staff : 0;
  return (
    <>
      <CardHead title={t('r.pu.share')} note={t('r.pu.shareNote', { pct: `${Math.round(all * 100)} %` })}>
        <Segmented label={t('r.pu.shareBy')} size="s" value={by} onChange={(id) => setBy(id as PermitShareGroup['by'])} items={groups.map((x) => ({ id: x.by, label: t(`r.pu.by.${x.by}`) }))} />
      </CardHead>
      <div className="rp-scroll">
        <table className="pd-table rp-compact">
          <thead>
            <tr>
              <th>{t(`r.pu.by.${g.by}`)}</th>
              <th className="num">{t('r.pu.col.staff')}</th>
              <th className="num">{t('r.pu.col.holders')}</th>
              <th className="num">{t('r.pu.col.share')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r) => {
              const s = r.staff ? r.holders / r.staff : 0;
              return (
                <tr key={r.key}>
                  <td>{label(r.key)}</td>
                  <td className="num">{fmtNum(r.staff, lang)}</td>
                  <td className="num">{fmtNum(r.holders, lang)}</td>
                  <td className="num">{r.staff ? `${Math.round(s * 100)} %` : '–'}</td>
                  <td>
                    <svg className="rp-svg" viewBox="0 0 200 12" role="img" aria-label={`${Math.round(s * 100)} %`}>
                      <rect x={0} y={2} width={200} height={8} rx={2} fill="currentColor" fillOpacity={0.08} />
                      <rect x={0} y={2} width={200 * s} height={8} rx={2} fill={USED} />
                      <line x1={200 * all} x2={200 * all} y1={0} y2={12} stroke="currentColor" strokeOpacity={0.6} />
                    </svg>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
