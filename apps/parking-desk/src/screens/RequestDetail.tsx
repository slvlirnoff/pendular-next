import { useState } from 'react';
import type { DocumentKind, Employee, Site } from '@pareto/parking';
import type { DeskDecision, RequestDetail as Detail } from '@pareto/parking/contract';
import type { CommuteMode } from '@pareto/parking/fixtures';
import { DEMO_DATES } from '@pareto/parking/fixtures';
import { DataAge, formatChf, href, Show, StatusChip, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany, useNames, useReadOnly } from '../lib/data.js';
import { fmtDate, fmtDateTime, fmtNum, fmtTime, toMin } from '../lib/format.js';
import { fieldLabel } from '../lib/rules.js';
import { arriveBy, pathsLink } from '../lib/paths.js';
import { DocSelect, ReasonPill } from './Inbox.js';

const MODES: CommuteMode[] = ['car', 'pt', 'parkRail', 'ebike', 'bike', 'walk'];

/** A2: one request with everything needed to decide it. */
export function RequestDetail({ id }: { id: string }) {
  const res = useRoute('GET /api/requests/:id', { params: { id } });
  return <Show res={res}>{(d) => <DetailBody d={d} />}</Show>;
}

function DetailBody({ d }: { d: Detail }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const names = useNames();
  const offers = useRoute('GET /api/offers', {});
  const offerName = (oid: string) => (offers.state === 'ok' ? l(offers.data.offers.find((o) => o.id === oid)?.name) || oid : oid);
  const { request: r, employee: e } = d;
  const site = company?.sites.find((s) => s.id === e.siteId);
  const shift = site?.shifts.find((s) => s.id === e.workPattern.shiftId);
  const carPark = company?.carParks.find((c) => c.id === r.carParkId);
  const reason0 = r.inbox[0];
  const round = useRoute('GET /api/rounds', {});
  const roundName = r.roundId && round.state === 'ok' ? l(round.data.find((x) => x.id === r.roundId)?.name) : r.roundId;

  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="pd-k">
            A2 · <a href={href('inbox')}>{t('d.inbox.title')}</a> / {reason0 ? t(`d.reason.${reason0}`) : t('d.request.title')}
          </span>
          <h1>
            {e.firstName} {e.lastName} · {l(d.offer.name)}
          </h1>
          <span className="pd-k">
            {[
              t('d.request.asked', { date: fmtDate(r.createdAt, lang, 0) }),
              r.placement ? l(r.placement.sentence) : null,
              r.appeal ? t('d.request.appealSent', { date: fmtDate(r.appeal.at, lang) }) : null,
              roundName ? t('d.request.inRound', { round: roundName }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusChip status={r.status} label={t(`d.status.${r.status}`)} />
          {r.inbox.map((x) => (
            <ReasonPill key={x} reason={x} />
          ))}
          {r.dueOn ? <span className="pd-k">{t('d.request.due', { date: fmtDate(r.dueOn, lang) })}</span> : null}
        </span>
      </header>

      <div className="dk-split">
        <div style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <section className="pd-card">
            <h2 style={{ marginBottom: 10 }}>{t('d.request.employee')}</h2>
            <div className="dk-dl">
              <span className="pd-k">{t('d.request.dept')}</span>
              <span>
                {e.department}, {site?.name ?? e.siteId} <span className="pd-k">({e.costCentre})</span>
              </span>
              <span className="pd-k">{t('d.request.contract')}</span>
              <span>{t('d.request.contractVal', { pct: e.contractPct, year: e.hr.hiredOn.slice(0, 4), grade: e.hr.grade })}</span>
              <span className="pd-k">{t('d.request.pattern')}</span>
              <span>
                {shift ? `${l(shift.name)} · ` : ''}
                {e.workPattern.weekdays.map((w) => t(`d.wd.${w}`)).join(' ')} · {e.workPattern.start}–{e.workPattern.end}
              </span>
              <span className="pd-k">{t('d.request.home')}</span>
              <span>
                {e.home.address}, {e.home.postcode} {e.home.town}{' '}
                <span className="pd-pill" style={e.home.quality === 'exact' || e.home.quality === 'street' ? { background: 'var(--accent-tint)', color: 'var(--accent)' } : { background: 'var(--signal-tint)', color: 'var(--signal)' }}>
                  {t(`d.quality.${e.home.quality}`)}
                </span>
              </span>
              <span className="pd-k">{t('d.request.holds')}</span>
              <span>
                {d.holdings.length
                  ? d.holdings.map((g) => `${offerName(g.offerId)} ${t('d.request.until', { date: fmtDate(g.to, lang, 0) })}`).join(' · ')
                  : t('d.request.nothing')}
              </span>
              {r.plate || e.declared.plates?.length ? (
                <>
                  <span className="pd-k">{t('d.request.plate')}</span>
                  <span>{r.plate ?? e.declared.plates?.join(', ')}</span>
                </>
              ) : null}
              {carPark ? (
                <>
                  <span className="pd-k">{t('d.request.carPark')}</span>
                  <span>{carPark.name}</span>
                </>
              ) : null}
              {r.period ? (
                <>
                  <span className="pd-k">{t('d.request.period')}</span>
                  <span>
                    {fmtDate(r.period.from, lang, 0)} – {fmtDate(r.period.to, lang, 0)}
                  </span>
                </>
              ) : null}
              {r.dates?.length ? (
                <>
                  <span className="pd-k">{t('d.request.days')}</span>
                  <span>
                    {r.dates.map((x) => fmtDate(x, lang)).join(', ')} {r.part && r.part !== 'full' ? `(${t(`d.part.${r.part}`)})` : ''}
                  </span>
                </>
              ) : null}
            </div>
          </section>

          <Declared d={d} names={names} />

          {r.appeal ? (
            <section className="pd-card">
              <h2 style={{ marginBottom: 8 }}>{t('d.request.appeal')}</h2>
              <p style={{ margin: 0, lineHeight: 1.5 }}>“{r.appeal.text}”</p>
              {r.appeal.proofs.length ? (
                <div className="pd-k" style={{ marginTop: 10 }}>
                  {t('d.request.attachment')}: {r.appeal.proofs.map((p) => p.fileName).join(', ')}
                </div>
              ) : null}
            </section>
          ) : null}

          <History d={d} names={names} offerName={offerName} />
        </div>

        <div style={{ flex: '2 1 460px', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <Evidence d={d} site={site} />
          <ParetoCard employeeId={e.id} />
          <PathsCheck e={e} site={site} />
          {d.placement && d.request.roundId ? <PlacementCard d={d} roundId={d.request.roundId} /> : null}
          <DecisionCard d={d} carParkName={carPark?.name} />
        </div>
      </div>
    </>
  );
}

function Declared({ d, names }: { d: Detail; names: Record<string, string> }) {
  const { t, lang } = useI18n();
  const r = d.request;
  const dec = { ...d.employee.declared, ...r.declared };
  const rows: [string, string][] = [];
  if (dec.reducedMobility !== undefined) rows.push([t('d.request.reducedMobility'), dec.reducedMobility ? t('d.yes') : t('d.no')]);
  if (dec.dependants !== undefined) rows.push([t('d.request.dependants'), String(dec.dependants)]);
  if (dec.businessCarUse !== undefined) rows.push([t('d.request.businessCar'), dec.businessCarUse ? t('d.yes') : t('d.no')]);
  if (r.carpool) rows.push([t('d.request.partners'), r.carpool.partners.map((p) => `${names[p.employeeId] ?? p.employeeId} ${p.confirmed ? '✓' : `(${t('d.request.notConfirmed')})`}`).join(', ')]);
  if (rows.length === 0 && r.proofs.length === 0) return null;
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 10 }}>{t('d.request.declared')}</h2>
      {rows.length ? (
        <div className="dk-dl" style={{ marginBottom: r.proofs.length ? 10 : 0 }}>
          {rows.map(([k, v]) => (
            <FragmentPair key={k} k={k} v={v} />
          ))}
        </div>
      ) : null}
      {r.proofs.length ? (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {r.proofs.map((p) => (
            <li key={p.id}>
              {t(`d.doc.${p.kind}`)}: {p.fileName} <span className="pd-k">{fmtDate(p.uploadedAt, lang)}</span>{' '}
              {p.checkedAt ? (
                <span className="pd-pill" style={{ background: p.ok ? 'var(--success-tint)' : 'var(--signal-tint)', color: p.ok ? 'var(--success)' : 'var(--signal)' }}>
                  {p.ok ? t('d.request.proofOk') : t('d.request.proofBad')}
                </span>
              ) : (
                <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
                  {t('d.request.proofToCheck')}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function FragmentPair({ k, v }: { k: string; v: string }) {
  return (
    <>
      <span className="pd-k">{k}</span>
      <span>{v}</span>
    </>
  );
}

/** The commute record: car, PT, P+Rail, bikes side by side, with the figures rules use. */
function Evidence({ d, site }: { d: Detail; site: Site | undefined }) {
  const { t, lang } = useI18n();
  const c = d.commute;
  const e = d.employee;
  if (!c) return <section className="pd-card pd-k">{t('d.request.noCommute')}</section>;
  const arrive = arriveBy(e, site);
  const ptLate = c.firstPtArrival && e.workPattern.shiftId ? toMin(c.firstPtArrival) > toMin(arrive) : false;
  const best = Math.min(...MODES.map((m) => c.modes[m]?.minutes ?? Infinity));
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 4 }}>{t('d.request.evidence', { time: arrive })}</h2>
      <div className="pd-k" style={{ marginBottom: 8 }}>
        {t('d.request.evidenceSub', { from: c.arrivalWindow.from, to: c.arrivalWindow.to })}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.request.option')}</th>
              <th className="num">{t('d.request.doorToDoor')}</th>
              <th className="num">{t('d.request.changes')}</th>
              <th className="num">{t('d.request.km')}</th>
              <th className="num">{t('d.request.costYear')}</th>
              <th className="num">{t('d.request.co2Year')}</th>
              <th>{t('d.request.note')}</th>
            </tr>
          </thead>
          <tbody>
            {MODES.map((m) => {
              const f = c.modes[m];
              if (!f) return null;
              const late = m === 'pt' && ptLate;
              const note =
                m === 'pt' && c.firstPtArrival
                  ? t('d.request.firstPt', { time: c.firstPtArrival })
                  : m === 'parkRail' && c.parkRail
                    ? t('d.request.prVia', { station: c.parkRail.station, min: c.parkRail.driveMin })
                    : m === 'bike' || m === 'ebike'
                      ? t('d.request.climb', { m: c.bikeClimbM })
                      : '';
              return (
                <tr key={m} style={late ? { background: 'var(--signal-tint)' } : undefined}>
                  <td style={{ fontWeight: 600 }}>{t(`d.mode.${m}`)}</td>
                  <td className="num" style={f.minutes === best ? { fontWeight: 700 } : undefined}>
                    {late ? t('d.request.noneBefore', { time: arrive }) : `${f.minutes} min`}
                  </td>
                  <td className="num">{m === 'pt' || m === 'parkRail' ? f.changes : ''}</td>
                  <td className="num">{fmtNum(f.km, lang, f.km < 10 ? 1 : 0)}</td>
                  <td className="num">{formatChf(f.yearlyChf, lang)}</td>
                  <td className="num">{fmtNum(f.co2KgPerYear, lang)} kg</td>
                  <td className="pd-k">{note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="dk-facts">
        <span>
          {fieldLabel('ptCarRatio', lang)} <b>{fmtNum(c.ptCarRatio, lang, 2)}</b>
        </span>
        <span>
          {fieldLabel('homeKm', lang)} <b>{fmtNum(c.homeKm, lang, 1)} km</b>
        </span>
        <span>
          {t('d.request.segment')} <b>{t(`d.segment.${c.segment}`)}</b>
        </span>
        {e.workPattern.shiftId && c.firstPtArrival ? (
          <span style={ptLate ? { color: 'var(--signal)' } : undefined}>
            {t('d.request.shiftGap', { start: e.workPattern.start, first: c.firstPtArrival })}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** Pareto's yearly comparison for the person, when there is one (personas). */
function ParetoCard({ employeeId }: { employeeId: string }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/employees/:id/pareto', { params: { id: employeeId } });
  if (res.state !== 'ok') return null;
  const head = (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
      <h2>{t('d.request.pareto')}</h2>
      <a href="https://pareto.pathworkstech.ch/" target="_blank" rel="noreferrer" className="pd-k">
        {t('d.request.openPareto')}
      </a>
    </div>
  );
  // T9: no saved comparison yet: say so and offer to fetch it.
  if (!res.data)
    return (
      <section className="pd-card">
        {head}
        <DataAge employeeId={employeeId} what={['pareto']} data={null} />
      </section>
    );
  const p = res.data;
  const v = p.verdict;
  return (
    <section className="pd-card">
      {head}
      <DataAge employeeId={employeeId} what={['pareto']} data={p} style={{ marginBottom: 8 }} />
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.request.option')}</th>
              <th className="num">{t('d.request.doorToDoor')}</th>
              <th className="num">{t('d.request.hoursYear')}</th>
              <th className="num">{t('d.request.costYear')}</th>
              <th className="num">{t('d.request.co2Year')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {p.options.map((o) => (
              <tr key={o.id}>
                <td style={{ minWidth: 200 }}>
                  <b>{t(`d.kindOpt.${o.kind}`)}</b>
                  <div className="pd-k">{o.title}</div>
                </td>
                <td className="num">{o.durationMin} min</td>
                <td className="num">{fmtNum(o.hoursPerYear, lang)} h</td>
                <td className="num">{formatChf(o.cost.yearly, lang)}</td>
                <td className="num">{fmtNum(o.co2KgPerYear, lang)} kg</td>
                <td>
                  {[v.cheapest === o.id ? t('d.request.cheapest') : null, v.fastest === o.id ? t('d.request.fastest') : null, v.greenest === o.id ? t('d.request.greenest') : null]
                    .filter(Boolean)
                    .map((x) => (
                      <span key={x} className="pd-pill" style={{ background: 'var(--accent-tint)', color: 'var(--accent)', marginRight: 4 }}>
                        {x}
                      </span>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Paths trips on a chosen date, arriving by the person's start; a link opens the full trip in Paths. */
function PathsCheck({ e, site }: { e: Employee; site: Site | undefined }) {
  const { t, lang } = useI18n();
  const [date, setDate] = useState(DEMO_DATES[1]!);
  const arrive = arriveBy(e, site);
  const res = useRoute('GET /api/employees/:id/trips', { params: { id: e.id }, query: { date } });
  const link = pathsLink(e, site, date, arrive);
  return (
    <section className="pd-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <h2>{t('d.request.paths', { time: arrive })}</h2>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label className="pd-k" htmlFor="paths-day">
            {t('d.request.date')}
          </label>
          <input id="paths-day" className="dk-input" type="date" value={date} onChange={(x) => x.target.value && setDate(x.target.value)} />
          {link ? (
            <a className="pd-btn" href={link} target="_blank" rel="noreferrer">
              {t('d.request.openPaths')}
            </a>
          ) : null}
        </span>
      </div>
      <Show res={res}>
        {(a) =>
          !a || a.trips.length === 0 ? (
            <>
              {a ? <p className="pd-k" style={{ marginBottom: 4 }}>{t('d.request.noTripsFound', { date: fmtDate(date, lang) })}</p> : null}
              <DataAge employeeId={e.id} what={['trips']} dates={[date]} data={a} />
            </>
          ) : (
            <>
            <DataAge employeeId={e.id} what={['trips']} dates={[date]} data={a} style={{ margin: '6px 0' }} />
            <ul className="dk-trips">
              {a.trips.slice(0, 4).map((trip) => {
                const late = toMin(fmtTime(trip.arrival, 'fr')) > toMin(arrive);
                return (
                  <li key={trip.id}>
                    <b>
                      {fmtTime(trip.departure, lang)} → {fmtTime(trip.arrival, lang)}
                    </b>{' '}
                    <span className="pd-k">
                      {trip.durationMin} min · {t('d.request.changesN', { n: trip.changes })}
                    </span>{' '}
                    <span>
                      {trip.legs
                        .filter((x) => x.line)
                        .map((x) => `${x.line!.name} ${x.from.name} ${fmtTime(x.departure, lang)}`)
                        .join(' · ')}
                    </span>
                    {late ? (
                      <span className="pd-pill" style={{ marginLeft: 6, background: 'var(--signal-tint)', color: 'var(--signal)' }}>
                        {t('d.request.late')}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            </>
          )
        }
      </Show>
    </section>
  );
}

/** Where the round put the request: tier, rank, the key it was ranked on, and the score parts if any. */
function PlacementCard({ d, roundId }: { d: Detail; roundId: string }) {
  const { t, l, lang } = useI18n();
  const p = d.placement;
  const round = useRoute('GET /api/rounds/:id', { params: { id: roundId } });
  if (!p) return null;
  const tiers = round.state === 'ok' ? round.data.policy.tiers : [];
  const tierIdx = tiers.findIndex((x) => x.id === p.tierId);
  const tr = round.state === 'ok' ? round.data.result?.tiers.find((x) => x.tierId === p.tierId) : undefined;
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 8 }}>
        {p.tierId ? t('d.request.placedTier', { n: tierIdx + 1, name: tierIdx >= 0 ? l(tiers[tierIdx]!.name) : p.tierId, rank: p.rank }) : t('d.request.placedWait', { rank: p.rank })}
      </h2>
      <p style={{ margin: '0 0 8px' }}>{l(p.sentence)}</p>
      <div className="dk-facts">
        <span>
          {t('d.request.key')} <b>{String(p.key)}</b>
        </span>
        {tr?.cutOffRank ? (
          <span>
            {t('d.request.cutOff')} <b>{tr.cutOffRank}</b>
          </span>
        ) : null}
        {p.fellFrom?.length ? <span>{t('d.rounds.fellFrom', { tiers: p.fellFrom.map((id) => l(tiers.find((x) => x.id === id)?.name) || id).join(', ') })}</span> : null}
        {p.note ? <span>{p.note}</span> : null}
        {d.request.roundId ? <a href={href('rounds', d.request.roundId)}>{t('d.request.openRound')}</a> : null}
      </div>
      {p.score ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          <b>{t('d.request.score', { n: fmtNum(p.score.total, lang) })}</b>
          {p.score.parts.map((x) => (
            <div key={x.field} style={{ display: 'grid', gridTemplateColumns: '200px 1fr 70px', gap: 10, alignItems: 'center' }}>
              <span>{fieldLabel(x.field, lang)}</span>
              <span className="pd-bar" style={{ height: 8 }}>
                <span style={{ width: `${(x.points / Math.max(1, x.max)) * 100}%`, background: 'var(--accent)' }} />
              </span>
              <span style={{ textAlign: 'right' }}>
                {x.points} / {x.max}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function History({ d, names, offerName }: { d: Detail; names: Record<string, string>; offerName(id: string): string }) {
  const { t, lang } = useI18n();
  const who = (by: string) => (by === 'system' ? t('d.request.system') : names[by] ?? by);
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 8 }}>{t('d.request.history')}</h2>
      <ol className="dk-history">
        {d.request.history.map((h, i) => (
          <li key={i}>
            <span className="pd-k">{fmtDateTime(h.at, lang)}</span> {t(`d.event.${h.kind}`)}
            {h.status ? ` (${t(`d.status.${h.status}`)})` : ''} · {who(h.by)}
            {h.text ? <div className="pd-k">{h.text}</div> : null}
          </li>
        ))}
      </ol>
      {d.related.length ? (
        <>
          <h3 style={{ fontSize: 13, margin: '12px 0 6px' }}>{t('d.request.related')}</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {d.related.map((x) => (
              <li key={x.id}>
                <a href={href('requests', x.id)}>{offerName(x.offerId)}</a> · {t(`d.status.${x.status}`)} <span className="pd-k">{fmtDate(x.createdAt, lang, 0)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** Grant, refuse, ask for a document, waitlist; the reason is what the employee reads. */
function DecisionCard({ d, carParkName }: { d: Detail; carParkName: string | undefined }) {
  const { t, l } = useI18n();
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const [reason, setReason] = useState('');
  const [doc, setDoc] = useState<DocumentKind>(d.offer.documents[0] ?? 'other');
  const [last, setLast] = useState<string | null>(null);
  const r = d.request;
  const decide = async (decision: DeskDecision) => {
    const res = await run('POST /api/desk/decide', { body: { requestIds: [r.id], decision, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(decision === 'askDocument' ? { document: doc } : {}) } });
    if (res) setLast(res.rejected.length ? res.rejected.map((x) => x.why).join(' ') : t('d.request.decided', { decision: t(`d.decision.${decision}`) }));
  };
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2>{t('d.request.decision')}</h2>
      {r.decision ? (
        <p className="dk-note" style={{ margin: 0 }}>
          {t('d.request.lastDecision', { outcome: t(`d.status.${r.decision.outcome}`) })}: {l(r.decision.sentence)}
        </p>
      ) : null}
      <label htmlFor="reason" className="pd-k">
        {t('d.request.reasonShown', { name: d.employee.firstName })}
      </label>
      <textarea id="reason" className="dk-input" rows={3} value={reason} placeholder={t('d.request.reasonPh')} onChange={(e) => setReason(e.target.value)} disabled={readOnly} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="pd-btn pri" disabled={busy || readOnly} onClick={() => decide('grant')}>
          {carParkName ? t('d.request.grantAt', { name: carParkName }) : t('d.decide.grant')}
        </button>
        <button type="button" className="pd-btn" disabled={busy || readOnly || !reason.trim()} title={reason.trim() ? undefined : t('d.request.needReason')} onClick={() => decide('refuse')}>
          {t('d.decide.refuse')}
        </button>
        <button type="button" className="pd-btn" disabled={busy || readOnly} onClick={() => decide('waitlist')}>
          {t('d.decide.waitlist')}
        </button>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <DocSelect value={doc} onChange={setDoc} />
          <button type="button" className="pd-btn" disabled={busy || readOnly} onClick={() => decide('askDocument')}>
            {t('d.decide.askDocument')}
          </button>
        </span>
      </div>
      {readOnly ? <span className="pd-k">{t('d.readOnly')}</span> : null}
      {last ? (
        <p className="dk-note" role="status" style={{ margin: 0 }}>
          {last} <a href={href('inbox')}>{t('d.request.back')}</a>
        </p>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}
