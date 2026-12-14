/**
 * P1 (M2, screen A13): everything about one employee at #people/<id>/<tab>. Person page review
 * (Cyprien 10 Dec 2026, Q1-Q8): tabs Overview (answer, grants, waiting, commute, vehicles, year),
 * Days (the month's booked, released and visitor days), Conversation (the desk thread and the
 * calls and e-mails), Requests (their requests, day bookings on demand) and Payments (statement).
 * One New menu (Grant, Ask on their behalf, Book days, Release days, Visitor), each its own short
 * dialog, and More (address, last working day, their app). Calls are logged from the phone and
 * mail icons only.
 */
import { ContactLinks, phoneLine } from '../components/ContactLinks.js';
import { contactOf } from '@pareto/parking/contract';
import { useEffect, useState } from 'react';
import type { PersonDays, PersonHistory, PersonHistoryItem, PersonHolding, PersonView, RequestRow } from '@pareto/parking/contract';
import { useModules } from '../lib/modules.js';
import { Crumb, DataTable, meBase, DateField, RowMenu, FormActions, Panel, formatChf, href, ScreenHead, Show, Tabs, UnreadBadge, useApi, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { fmtRatio } from '@pareto/parking';
import { fmtDate, fmtDateTime, fmtPeriod } from '../lib/format.js';
import { historyText } from '../lib/words.js';
import { fmtMonth, say } from '../lib/person.js';
import { useAction, useCompany, useIsHr, useReadOnly } from '../lib/data.js';
import { useCanSeeApp, useCanWrite } from '../lib/roles.js';
import { arriveBy, paretoLink, pathsLink } from '../lib/paths.js';
import { LogContact, type Turn } from '../components/LogContact.js';
import { StatementCard } from '../reports/Payroll.js';
import { ActionForm, shownActions, useRoleActions } from '../components/GrantActions.js';
import type { GrantActionKind } from '@pareto/parking';
import { focusPersonThread, PersonThread } from '../components/PersonThread.js';
import { ChangeAddress } from '../components/ChangeAddress.js';
import { CorrectAddress, PinPill, useOpenAsk } from '../components/CorrectAddress.js';
import { addressLine } from '../components/AddressChanges.js';
import { DirectGrant } from '../components/DirectGrant.js';
import { LeavePanel } from './Employees.js';
import { DeskNote } from '../components/DeskNote.js';
import { PersonAudit } from '../components/AuditTrail.js';
import { useAccess } from '../lib/roles.js';

export const PERSON_TABS = ['overview', 'days', 'conversation', 'requests', 'payments'] as const;
/** A4: the Audit tab, for the roles that see the audit log (auditor, Q7). */
export type PersonTab = (typeof PERSON_TABS)[number] | 'audit';

/** `at`: the tab; "thread" (inbox "Messages to the desk" rows, U3) opens Conversation at the box. */
export function Person({ id, at }: { id: string; at?: string }) {
  const view = useRoute('GET /api/desk/people/:id', { params: { id } });
  const seesAudit = useAccess()?.see.includes('audit') ?? false;
  // The Audit tab only for the roles that see it; a link to it opens Overview for the others.
  const tab: PersonTab = at === 'thread' ? 'conversation' : (at === 'audit' && seesAudit) || (PERSON_TABS as readonly string[]).includes(at ?? '') ? (at as PersonTab) : 'overview';
  const loaded = view.state === 'ok';
  useEffect(() => {
    if (loaded && at === 'thread') setTimeout(focusPersonThread, 50);
  }, [loaded, at, id]);
  return <Show res={view}>{(v) => (v.scope === 'basic' ? <BasicPerson v={v} /> : <PersonPage v={v} tab={tab} />)}</Show>;
}

/** Fleet manager (Cyprien 10 Dec): name, department, site and contact; no grants, requests, commute or payments. */
function BasicPerson({ v }: { v: PersonView }) {
  const { t, lang } = useI18n();
  const e = v.employee;
  const name = `${e.firstName} ${e.lastName}`;
  const lic = e.licence;
  return (
    <>
      <ScreenHead id="A13" title={name} sub={[e.id, e.department, v.site.name].join(' · ')} actions={<ContactLinks employeeId={e.id} name={name} contact={contactOf(e)} />} />
      <section className="pd-card" data-testid="person-basic">
        <dl className="dk-dl">
          <dt>{t('d.pb.contact')}</dt>
          <dd>{[e.email, phoneLine(contactOf(e), t)].filter(Boolean).join(' · ')}</dd>
          <dt>{t('d.pb.costCentre')}</dt>
          <dd>{e.costCentre}</dd>
          <dt>{t('d.pb.licence')}</dt>
          <dd>{lic ? [t('d.pb.licenceSeen', { cats: lic.categories.join(', '), date: fmtDate(lic.seenAt.slice(0, 10), lang) }), lic.expiresOn ? t('d.pb.licenceUntil', { date: fmtDate(lic.expiresOn, lang) }) : ''].filter(Boolean).join(' · ') : t('d.pb.noLicence')}</dd>
        </dl>
        <p className="pd-k" style={{ marginBottom: 0 }}>{t('d.pb.note')}</p>
      </section>
    </>
  );
}

function useDeskNames(): Record<string, string> {
  const res = useRoute('GET /api/demo/users', {});
  return res.state === 'ok' ? Object.fromEntries(res.data.desk.map((u) => [u.id, u.name])) : {};
}

function PersonPage({ v, tab }: { v: PersonView; tab: PersonTab }) {
  const { t, lang } = useI18n();
  const e = v.employee;
  const deskNames = useDeskNames();
  const who = (by: string) => (by === 'system' ? t('d.request.system') : by === e.id ? `${e.firstName} ${e.lastName}` : (deskNames[by] ?? by));
  const work = e.workPattern.shiftId ? `${e.workPattern.shiftId} ${e.workPattern.start}–${e.workPattern.end}` : `${e.workPattern.start}–${e.workPattern.end}`;
  // U11: start, leaving and reduced mobility in the header.
  const chips = [
    e.employment?.from
      ? {
          k: 'start',
          text: t('d.b3.person.starts', {
            date: fmtDate(e.employment.from, lang),
          }),
        }
      : null,
    e.employment?.to
      ? {
          k: 'leaves',
          text: t('d.b3.person.leaves', {
            date: fmtDate(e.employment.to, lang),
          }),
          warn: true,
        }
      : null,
    e.declared.reducedMobility ? { k: 'rm', text: t('d.b3.person.rm') } : null,
  ].filter(Boolean) as { k: string; text: string; warn?: boolean }[];
  // The Requests tab leaves day bookings out (they are in Days): so does its count.
  const offers = useRoute('GET /api/offers', {});
  const dayOffer = new Set(offers.state === 'ok' ? offers.data.offers.filter((o) => o.type === 'occasional' || o.type === 'motorbike' || o.type === 'visitor').map((o) => o.id) : []);
  const open = v.waits.filter((w) => !dayOffer.has(w.offer.id)).length;
  const seesAudit = useAccess()?.see.includes('audit') ?? false;
  // Modules (14 Dec): without parking there are no days (permit, bookings, releases) to show.
  const parkingOn = useModules().parking;
  return (
    <>
      <ScreenHead
        id="A13"
        crumb={<Crumb items={[{ label: t('d.employees.title'), href: href('employees') }, { label: e.id }]} />}
        title={`${e.firstName} ${e.lastName}`}
        sub={[e.department, v.site.name, `${e.contractPct}%`, work, e.language.toUpperCase(), e.email, phoneLine(contactOf(e), t)].filter(Boolean).join(' · ')}
        actions={
          <>
            <ContactLinks employeeId={e.id} name={`${e.firstName} ${e.lastName}`} contact={contactOf(e)} />
            <NewMenu v={v} />
            <MoreMenu v={v} />
          </>
        }
      />
      {chips.length || v.lastContact ? (
        <div
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            alignItems: 'center',
            marginTop: -10,
          }}
          data-testid="person-chips"
        >
          {chips.map((c) => (
            <span key={c.k} className="pd-pill" style={c.warn ? { background: 'var(--signal-tint)', color: 'var(--signal)' } : undefined}>
              {c.text}
            </span>
          ))}
          {v.lastContact ? (
            <span className="pd-k">
              {t('d.person.lastContact', {
                when: fmtDateTime(v.lastContact.at, lang),
                by: who(v.lastContact.by),
              })}
            </span>
          ) : null}
        </div>
      ) : null}
      <Tabs
        label={t('d.pp.tabs')}
        value={tab}
        items={[...PERSON_TABS.filter((x) => parkingOn || x !== 'days'), ...(seesAudit ? (['audit'] as const) : [])].map((x) => ({
          id: x,
          label: t(`d.pp.tab.${x}`),
          href: href('people', e.id, x),
          ...(x === 'requests' && open ? { count: open } : {}),
          ...(x === 'conversation' && v.unread ? { badge: v.unread } : {}),
        }))}
      />
      {tab === 'overview' ? <Overview v={v} /> : null}
      {tab === 'days' ? <DaysTab v={v} /> : null}
      {tab === 'conversation' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="person-conversation">
          {v.unread ? (
            <span>
              <UnreadBadge n={v.unread} label={t('d.person.unread', { n: v.unread })} /> {t('d.person.unread', { n: v.unread })}
            </span>
          ) : null}
          <PersonThread employeeId={e.id} name={e.firstName} who={who} />
          <History id={e.id} who={who} kinds="contact,message" title={t('d.pp.calls')} />
        </div>
      ) : null}
      {tab === 'requests' ? (
        <>
          <RequestsTab v={v} />
          {/* Run 4 (Claire): who asked an address change, from what to what, and who decided. */}
          <History id={e.id} who={who} kinds="address" title={t('d.r4.addressHistory')} />
        </>
      ) : null}
      {tab === 'payments' ? <PaymentsTab v={v} who={who} /> : null}
      {tab === 'audit' && seesAudit ? <PersonAudit id={e.id} /> : null}
    </>
  );
}

function Overview({ v }: { v: PersonView }) {
  const { t, lang } = useI18n();
  const e = v.employee;
  // Modules (14 Dec): the summary, grants and requests speak of permits and subsidies; without parking they show only what the person still has.
  const parkingOn = useModules().parking;
  return (
    <>
      {parkingOn || v.holds.length ? (
      <section className="pd-card">
        <h2 style={{ marginBottom: 8, fontSize: 13 }} className="pd-k">
          {t('d.person.answer')}
        </h2>
        <div className="dk-person-answer">{say(t, lang, v.answer)}</div>
      </section>
      ) : null}

      <div className="dk-split">
        <div
          style={{
            flex: '2 1 480px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            minWidth: 0,
          }}
        >
          {parkingOn || v.holds.length || v.quota ? (
          <section className="pd-card" id="person-holds">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.holds')}</h2>
            {v.holds.length === 0 && !v.quota ? <p className="pd-k">{t('d.person.holdsNone')}</p> : null}
            <ul className="dk-person-list">
              {v.holds.map((h) => (
                <HoldRow key={h.grant.id} h={h} firstName={v.employee.firstName} />
              ))}
              {/* A permit holder who books no extra days does not need the quota line. */}
              {v.quota && v.quota.perMonth !== null && (v.quota.used > 0 || !v.holds.some((h) => h.grant.kind === 'permit' || h.grant.kind === 'carpoolPermit')) ? (
                <li>
                  <span>
                    {t('d.person.quota', {
                      used: v.quota.used,
                      max: v.quota.perMonth,
                    })}
                    {v.quota.charged !== undefined && v.quota.waiting ? (
                      <span className="pd-k">
                        {' '}
                        ·{' '}
                        {t('d.b3.person.quotaSplit', {
                          charged: v.quota.charged,
                          waiting: v.quota.waiting,
                        })}
                      </span>
                    ) : null}
                  </span>
                </li>
              ) : null}
            </ul>
          </section>
          ) : null}

          {v.coming?.length ? (
            <section className="pd-card" id="person-upcoming" data-testid="person-upcoming">
              <h2 style={{ marginBottom: 8 }}>{t('d.b3.person.upcoming')}</h2>
              <ul className="dk-person-list">
                {v.coming.map((h) => (
                  <HoldRow key={h.grant.id} h={h} firstName={v.employee.firstName} />
                ))}
              </ul>
            </section>
          ) : null}

          {parkingOn || v.waits.length ? (
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.waits')}</h2>
            {v.waits.length === 0 ? <p className="pd-k">{t('d.person.waitsNone')}</p> : null}
            <ul className="dk-person-list">
              {v.waits.map((w) => (
                <li key={w.request.id}>
                  <span>
                    <b>
                      {w.request.kind === 'suspension' ? `${t('d.p9.leaveTitle')} · ` : ''}
                      {w.offer.name[lang] ?? w.offer.name.fr}
                      {/* B8 (D-02): the period with its year, so a 2026 appeal and a 2027 request differ. */}
                      {w.request.period ? <span className="pd-k" style={{ fontWeight: 400 }}> · {fmtPeriod(w.request.period.from, w.request.period.to, lang)}</span> : null}
                    </b>{' '}
                    <a className="pd-k dk-nowrap" href={href('requests', w.request.id)}>
                      {w.request.id}
                    </a>
                    <span className="pd-k" style={{ display: 'block' }}>
                      {say(t, lang, w.line)}
                    </span>
                  </span>
                  <span
                    style={{
                      display: 'flex',
                      gap: 4,
                      flexWrap: 'wrap',
                      justifyContent: 'flex-end',
                    }}
                  >
                    {w.place ? <span className="pd-pill">{t('d.person.place', { place: w.place })}</span> : null}
                    {w.waitingOn ? <span className="pd-pill">{t(w.waitingOn === 'desk' ? 'd.person.onDesk' : 'd.person.onEmployee')}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          ) : null}
        </div>

        <div
          style={{
            flex: '1 1 260px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <DeskNote kind="person" id={e.id} name={e.firstName} />
          <section className="pd-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                alignItems: 'baseline',
                flexWrap: 'wrap',
                marginBottom: 8,
              }}
            >
              <h2 style={{ margin: 0 }}>{t('d.person.commute')}</h2>
              <CommuteLinks e={e} />
            </div>
            <dl className="dk-dl">
              <dt className="pd-k">{t('d.person.home')}</dt>
              <dd>
                {addressLine(e.home)} <PinPill home={e.home} />
                <HomeActions v={v} />
              </dd>
              <dt className="pd-k">{t('d.person.arrival')}</dt>
              <dd data-testid="person-arrival">
                <ArrivalLine e={e} />
              </dd>
              {v.commute && v.commute.carMin !== null ? (
                <>
                  <dt className="pd-k">{t('d.mode.car')}</dt>
                  <dd>{v.commute.carMin} min</dd>
                </>
              ) : null}
              {v.commute ? (
                <>
                  <dt className="pd-k">{t('d.mode.pt')}</dt>
                  <dd>
                    {v.commute.ptMin !== null
                      ? `${v.commute.ptMin} min${v.commute.ptCarRatio !== null ? ` · ${fmtRatio(v.commute.ptCarRatio, lang, 2)}` : ''}`
                      : v.commute.ptCarRatio !== null
                        ? fmtRatio(v.commute.ptCarRatio, lang, 2)
                        : '–'}
                    {v.commute.zones ? (
                      <div data-testid="person-zones" title={v.commute.zones.from === 'pareto' ? undefined : t(v.commute.zones.from === 'hectare' ? 'd.pc.zonesArea' : 'd.pc.zonesPrice')}>
                        {t('d.pc.zones', {
                          n: v.commute.zones.count,
                          network: v.commute.zones.network ?? '',
                        }).trim()}
                      </div>
                    ) : null}
                    {v.commute.firstPtArrival ? (
                      <FirstPt e={e} time={v.commute.firstPtArrival} />
                    ) : null}
                    {v.commute.ptHome !== undefined ? <PtHome e={e} home={v.commute.ptHome} /> : null}
                  </dd>
                  {v.commute.parkRails?.length ? (
                    <>
                      <dt className="pd-k">{t('d.mode.parkRail')}</dt>
                      <dd data-testid="person-parkrail">
                        {v.commute.parkRails.map((p) => (
                          <div key={p.station}>
                            {p.station} · {p.minutes} min
                            <div className="pd-k">{t('d.pc.drive', { min: p.driveMin })}</div>
                          </div>
                        ))}
                      </dd>
                    </>
                  ) : null}
                  <dt className="pd-k">{t('d.request.segment')}</dt>
                  <dd>{v.commute.segment ? t(`d.segment.${v.commute.segment}`) : '–'}</dd>
                </>
              ) : (
                <dd className="pd-k">{t('d.person.noCommute')}</dd>
              )}
            </dl>
            {v.commute?.yearly?.length ? <YearlyCompare c={v.commute} /> : null}
          </section>
          {parkingOn || v.vehicles.length ? (
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.vehicles')}</h2>
            {v.vehicles.length === 0 ? <p className="pd-k">{t('d.person.noVehicle')}</p> : null}
            {v.vehicles.map((x) => (
              <div key={x.plate}>
                {t('d.person.vehicle', {
                  plate: x.plate,
                  kind: t(`d.person.vk.${x.kind}`),
                })}
                {x.seats ? ` · ${t('d.person.seats', { n: x.seats })}` : ''}
              </div>
            ))}
          </section>
          ) : null}
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.year', { year: v.year.year })}</h2>
            <dl className="dk-dl">
              <dt className="pd-k">{t('d.person.paid')}</dt>
              <dd>{formatChf(v.year.paidChf, lang)}</dd>
              <dt className="pd-k">{t('d.person.received')}</dt>
              <dd>{formatChf(v.year.receivedChf, lang)}</dd>
              {parkingOn ? (
                <>
                  <dt className="pd-k">{t('d.person.days')}</dt>
                  <dd>{v.year.occasionalDays}</dd>
                </>
              ) : null}
            </dl>
          </section>
        </div>
      </div>
    </>
  );
}

/** Days tab: the month as a list of working days, with the permit's days, bookings, releases and visitors. */
function DaysTab({ v }: { v: PersonView }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const [month, setMonth] = useState(today.slice(0, 7));
  const res = useRoute('GET /api/desk/people/:id/days', {
    params: { id: v.employee.id },
    query: { month },
  });
  return (
    <section className="pd-card" data-testid="person-days">
      <Show res={res}>
        {(d) => (
          <>
            <div
              style={{
                display: 'flex',
                gap: 12,
                alignItems: 'baseline',
                flexWrap: 'wrap',
                marginBottom: 10,
              }}
            >
              <h2 style={{ margin: 0 }}>{fmtMonth(d.month, lang)}</h2>
              <select className="pd-select" value={d.month} aria-label={t('d.pp.days.month')} onChange={(x) => setMonth(x.target.value)}>
                {d.months.map((m) => (
                  <option key={m} value={m}>
                    {fmtMonth(m, lang)}
                  </option>
                ))}
              </select>
              <span className="pd-k">
                {[
                  d.counts.asked ? t('d.pp.days.asked', { n: d.counts.asked }) : '',
                  d.counts.booked ? t('d.pp.days.booked', { n: d.counts.booked }) : '',
                  d.counts.released
                    ? t('d.pp.days.released', {
                        n: d.counts.released,
                        r: d.counts.rebooked,
                      })
                    : '',
                  d.counts.visitors ? t('d.pp.days.visitors', { n: d.counts.visitors }) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            {d.permits.map((p) => (
              <p key={p.grantId} style={{ margin: '0 0 8px' }}>
                {t('d.pp.days.permit', {
                  carPark: p.carPark,
                  from: fmtDate(p.from, lang),
                  to: fmtDate(p.to, lang),
                })}{' '}
                <a href={href('grants', p.grantId)} className="pd-k">
                  {p.grantId}
                </a>
              </p>
            ))}
            <DayList d={d} today={today} />
          </>
        )}
      </Show>
    </section>
  );
}

function DayList({ d, today }: { d: PersonDays; today: string }) {
  const { t, lang } = useI18n();
  if (!d.days.length)
    return (
      <p className="pd-k" style={{ margin: 0 }}>
        {t('d.pp.days.none')}
      </p>
    );
  const tone: Record<string, React.CSSProperties> = {
    asked: { background: 'var(--bg-alt)', color: 'var(--text-muted)' },
    booked: { background: 'var(--accent-tint)', color: 'var(--accent-dark)' },
    visitor: { background: 'var(--accent-tint)', color: 'var(--accent-dark)' },
    released: { background: 'var(--signal-tint)', color: 'var(--signal)' },
    waitlisted: { background: 'var(--bg-alt)', color: 'var(--text-muted)' },
    cancelled: { background: 'var(--bg-alt)', color: 'var(--text-subtle)' },
  };
  return (
    <table className="pd-table">
      <thead>
        <tr>
          <th>{t('d.pp.days.date')}</th>
          <th>{t('d.pp.days.what')}</th>
          <th>{t('d.gr.col.carPark')}</th>
          <th>{t('d.pp.days.link')}</th>
        </tr>
      </thead>
      <tbody>
        {d.days.map((x, i) => (
          <tr key={`${x.date}-${x.kind}-${i}`} style={x.date < today ? { opacity: 0.75 } : undefined}>
            <td className="pd-nw">
              {new Date(`${x.date}T12:00:00`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { weekday: 'short', day: 'numeric', month: 'short' })}
              {x.part !== 'full' ? <span className="pd-k"> · {x.part}</span> : null}
            </td>
            <td>
              <span className="pd-pill" style={tone[x.kind]}>
                {t(`d.pp.day.${x.kind}`)}
              </span>
              {x.visitor ? <span> {x.visitor}</span> : null}
              {x.kind === 'released' ? <span className="pd-k"> · {t(x.rebooked ? 'd.pp.day.rebooked' : 'd.pp.day.free')}</span> : null}
              {x.byDesk ? <span className="pd-k"> · {t('d.pp.day.byDesk')}</span> : null}
            </td>
            <td>{x.carPark}</td>
            <td className="pd-nw">{x.grantId ? <a href={href('grants', x.grantId)}>{x.grantId}</a> : x.requestId ? <a href={href('requests', x.requestId)}>{x.requestId}</a> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Requests tab: the person's requests, newest first; day bookings on demand (they are in Days). */
function RequestsTab({ v }: { v: PersonView }) {
  const { t, l, lang } = useI18n();
  const [days, setDays] = useState(false);
  const res = useRoute('GET /api/desk/requests', {
    query: {
      employeeId: v.employee.id,
      state: 'all',
      ...(days ? { days: true } : {}),
    },
  });
  const columns: Column<RequestRow>[] = [
    {
      key: 'id',
      head: t('d.pp.req.id'),
      nowrap: true,
      cell: (r) => <a href={href('requests', r.id)}>{r.id}</a>,
    },
    {
      key: 'offer',
      head: t('d.pp.req.what'),
      minWidth: 200,
      cell: (r) => (
        <>
          {r.kind === 'suspension' ? `${t('d.p9.leaveTitle')} · ` : ''}
          {l(r.offer.name)}
          {r.byDesk ? <span className="pd-k"> · {t('d.pp.req.byDesk')}</span> : null}
          {r.hasNote ? <span className="pd-k"> · {t('d.note.title')}</span> : null}
        </>
      ),
    },
    {
      key: 'dates',
      head: t('d.gr.col.dates'),
      nowrap: true,
      cell: (r) => (r.from ? `${fmtDate(r.from, lang)}${r.to && r.to !== r.from ? ` – ${fmtDate(r.to, lang)}` : ''}${r.dayCount && r.dayCount > 1 ? ` (${r.dayCount})` : ''}` : ''),
    },
    {
      key: 'status',
      head: t('d.gr.col.state'),
      cell: (r) => (
        <>
          {t(`d.status.${r.status}`)}
          {r.place ? <span className="pd-k"> · {t('d.person.place', { place: r.place })}</span> : null}
          {r.waitingOn ? <div className="pd-k">{t(r.waitingOn === 'desk' ? 'd.person.onDesk' : 'd.person.onEmployee')}</div> : null}
        </>
      ),
    },
    {
      key: 'made',
      head: t('d.pp.req.made'),
      nowrap: true,
      cell: (r) => fmtDate(r.createdAt, lang, 1),
    },
    {
      key: 'grant',
      head: t('d.gr.col.grant'),
      nowrap: true,
      cell: (r) =>
        r.grantIds.map((g, i) => (
          <span key={g}>
            {i ? ', ' : ''}
            <a href={href('grants', g)}>{g}</a>
          </span>
        )),
    },
  ];
  return (
    <section className="pd-card" style={{ padding: 0 }} data-testid="person-requests">
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          padding: '10px 12px 0',
        }}
      >
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={days} onChange={(x) => setDays(x.target.checked)} />
          {t('d.pp.req.days')}
        </label>
      </div>
      <Show res={res}>{(d) => <DataTable rows={d.rows} columns={columns} rowKey={(r) => r.id} empty={<span style={{ display: 'block', padding: 16 }}>{t('d.pp.req.none')}</span>} />}</Show>
    </section>
  );
}

/** Payments tab: the year's figures and the statement month by month, then the payroll lines. */
function PaymentsTab({ v, who }: { v: PersonView; who: (by: string) => string }) {
  const { t, lang } = useI18n();
  const e = v.employee;
  return (
    <div className="dk-task-split">
      <div style={{ minWidth: 0 }}>
        <StatementCard id={e.id} name={`${e.firstName} ${e.lastName}`} year={v.year.year} />
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          minWidth: 0,
        }}
      >
        <section className="pd-card">
          <h2 style={{ marginBottom: 8 }}>{t('d.person.year', { year: v.year.year })}</h2>
          <dl className="dk-dl">
            <dt className="pd-k">{t('d.person.paid')}</dt>
            <dd>{formatChf(v.year.paidChf, lang)}</dd>
            <dt className="pd-k">{t('d.person.received')}</dt>
            <dd>{formatChf(v.year.receivedChf, lang)}</dd>
            <dt className="pd-k">{t('d.person.days')}</dt>
            <dd>{v.year.occasionalDays}</dd>
          </dl>
        </section>
        <History id={e.id} who={who} kinds="payment" title={t('d.pp.payroll')} />
      </div>
    </div>
  );
}

/** "New ▾": Grant (the desk decides), Ask on their behalf (the rules apply), Book days, Release days, Visitor. */
function NewMenu({ v }: { v: PersonView }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  // B5 (Q2): HR asks on the person's behalf (the offer's rules apply); the rest says who does it.
  const hr = useIsHr();
  const may = (id: Turn | 'grant') => !readOnly || (hr && id === 'request');
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Turn | 'grant' | null>(null);
  const items: { id: Turn | 'grant'; on: boolean }[] = [
    { id: 'grant', on: v.actions.includes('grant') },
    { id: 'request', on: v.actions.includes('newRequest') },
    { id: 'book', on: v.actions.includes('book') },
    { id: 'release', on: v.actions.includes('release') },
    { id: 'visitor', on: v.actions.includes('visitor') },
  ];
  if (!items.some((i) => i.on)) return null;
  // R2 (run 5 A-01): a role that can do none of it (auditor, finance, viewer) sees no button.
  if (!items.some((i) => i.on && may(i.id))) return null;
  // Layout round 2 (R2): no button a read-only role cannot use.
  if (readOnly && !hr) return null;
  const held = v.holds.map((h) => h.offer.id);
  return (
    <div className="dk-menu">
      {dialog === 'grant' ? <DirectGrant employee={v.employee} held={held} onClose={() => setDialog(null)} /> : null}
      {dialog && dialog !== 'grant' ? <LogContact employeeId={v.employee.id} turn={dialog} onClose={() => setDialog(null)} /> : null}
      <button type="button" className="pd-btn pri" aria-expanded={open} aria-haspopup="menu" disabled={readOnly && !hr} title={readOnly && !hr ? t('d.ro.inline') : undefined} onClick={() => setOpen(!open)} data-testid="person-new">
        {t('d.pp.new')} ▾
      </button>
      {open ? (
        <div className="dk-menu-pop pd-card" role="menu" style={{ right: 0, left: 'auto' }} onKeyDown={(x) => x.key === 'Escape' && setOpen(false)}>
          {items
            // B8 (B5 review): HR sees only what it may do (ask on the person's behalf), not greyed-out grants and bookings.
            .filter((i) => i.on && (!hr || may(i.id)))
            .map((i) => (
              <button
                key={i.id}
                type="button"
                role="menuitem"
                disabled={!may(i.id)}
                onClick={() => {
                  setOpen(false);
                  setDialog(i.id);
                }}
              >
                {t(`d.pp.menu.${i.id}`)}
                <span className="pd-k" style={{ display: 'block' }}>
                  {may(i.id) ? t(`d.pp.menu.${i.id}.hint`) : t('d.b5.hr.notHr')}
                </span>
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * AG4: the Home line's actions: correct the address on record, ask the person to confirm it (the
 * mobility manager and HR); an open ask shows its answer date.
 */
function HomeActions({ v }: { v: PersonView }) {
  const { t, lang } = useI18n();
  const canWrite = useCanWrite('employees');
  const ask = useOpenAsk(v.employee.id);
  // Run 5 C-03: a correction or move waiting for the mobility manager shows on the Home line.
  const pendingRes = useRoute('GET /api/desk/address-changes', { query: { status: 'pending' } });
  const pending = pendingRes.state === 'ok' ? pendingRes.data.find((a) => a.employeeId === v.employee.id) : undefined;
  const [open, setOpen] = useState<null | 'correct'>(null);
  const e = v.employee;
  const name = `${e.firstName} ${e.lastName}`;
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4 }}>
      {open === 'correct' ? <CorrectAddress employeeId={e.id} name={name} home={e.home} onClose={() => setOpen(null)} /> : null}
      {e.home.confirmed ? <span className="pd-k">{t(`d.ag.confirmedBy.${e.home.confirmed.by}`, { date: fmtDate(e.home.confirmed.at.slice(0, 10), lang) })}</span> : null}
      {pending ? (
        <span className="pd-k" style={{ flexBasis: '100%' }} data-testid="person-address-pending">
          {t(pending.kind === 'correction' ? 'd.r3.pp.correctionWaits' : 'd.r3.pp.moveWaits', { address: addressLine(pending.requested), date: fmtDate(pending.effectiveOn, lang) })}
        </span>
      ) : null}
      {ask ? <span className="pd-k" data-testid="person-address-ask">{t('d.ag.askedUntil', { date: fmtDate(ask.dueOn, lang) })}</span> : null}
      {canWrite ? (
        <button type="button" className="pd-linkbtn" onClick={() => setOpen('correct')} data-testid="person-correct-address">
          {t('d.ac2.check')}
        </button>
      ) : null}
    </span>
  );
}

/** "⋯": change address, last working day, their app. */
function MoreMenu({ v }: { v: PersonView }) {
  const { t } = useI18n();
  const { mock, user } = useApi();
  const readOnly = useReadOnly();
  // B5 (Q2): HR writes staff records: last day, contract % and first day.
  const staffWrite = useCanWrite('employees');
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(false);
  const [leave, setLeave] = useState(false);
  const [record, setRecord] = useState(false);
  const e = v.employee;
  // R2 (run 5 A-01): only what the role can use; no "⋯" when nothing is left.
  const canAddress = !readOnly && v.actions.includes('changeAddress');
  const canApp = useCanSeeApp();
  if (!canAddress && !staffWrite && !canApp) return null;
  return (
    <div className="dk-menu">
      {leave ? <LeaveDialog v={v} onClose={() => setLeave(false)} /> : null}
      {record ? <StaffRecordDialog v={v} onClose={() => setRecord(false)} /> : null}
      {address ? <ChangeAddress employeeId={e.id} name={`${e.firstName} ${e.lastName}`} home={e.home} onClose={() => setAddress(false)} /> : null}
      <button type="button" className="pd-btn" aria-expanded={open} aria-haspopup="menu" aria-label={t('d.pp.more')} title={t('d.pp.more')} onClick={() => setOpen(!open)} data-testid="person-more">
        ⋯
      </button>
      {open ? (
        <div className="dk-menu-pop pd-card" role="menu" style={{ right: 0, left: 'auto' }} onKeyDown={(x) => x.key === 'Escape' && setOpen(false)}>
          {canAddress ? (
            <button type="button" role="menuitem" onClick={() => (setOpen(false), setAddress(true))}>
              {t('d.person.act.changeAddress')}
            </button>
          ) : null}
          {staffWrite ? (
            <>
              <button type="button" role="menuitem" onClick={() => (setOpen(false), setRecord(true))}>
                {t('d.b5.rec.staffRecord')}
                <span className="pd-k" style={{ display: 'block' }}>
                  <span className="pd-sr"> · </span>
                  {t('d.b5.rec.staffRecordHint')}
                </span>
              </button>
              <button type="button" role="menuitem" onClick={() => (setOpen(false), setLeave(true))}>
                {t('d.leave.title')}
              </button>
            </>
          ) : null}
          {canApp ? (
            <a role="menuitem" href={theirAppUrl(e.id, mock, user)} target="_blank" rel="noreferrer" data-testid="person-open-app" onClick={() => setOpen(false)}>
              {t('d.person.seeApp')}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** B5 (Q2): HR's staff record: contract % and a joiner's first day (the last day has its own dialog). */
function StaffRecordDialog({ v, onClose }: { v: PersonView; onClose(): void }) {
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const e = v.employee;
  const [pct, setPct] = useState(String(e.contractPct));
  const [first, setFirst] = useState(e.employment?.from ?? '');
  const [saved, setSaved] = useState<string | null>(null);
  const n = Number(pct);
  const bad = !(Number.isInteger(n) && n >= 10 && n <= 100);
  const save = async () => {
    const r = await run('PUT /api/employees/:id/record', { params: { id: e.id }, body: { contractPct: n, firstDay: first || null } });
    if (r) setSaved(t('d.b5.rec.recordSaved', { pct: r.contractPct, first: r.employment?.from ? fmtDate(r.employment.from, lang) : '–' }));
  };
  return (
    <Panel
      title={`${t('d.b5.rec.staffRecord')} · ${e.firstName} ${e.lastName}`}
      onClose={onClose}
      footer={
        <FormActions onCancel={onClose} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : saved ? <span role="status">{saved}</span> : null}>
          <button type="button" className="pd-btn pri" disabled={busy || bad} onClick={() => void save()}>
            {t('d.onb.save')}
          </button>
        </FormActions>
      }
    >
      <label className="dk-field">
        <span className="pd-k">{t('d.b5.rec.contractPct')}</span>
        <input className="dk-input dk-w-num" type="number" min={10} max={100} step={5} value={pct} onChange={(x) => (setPct(x.target.value), setSaved(null))} />
      </label>
      <label className="dk-field">
        <span className="pd-k">{t('d.b5.rec.firstDay')}</span>
        <DateField className="dk-input" value={first} onChange={(x) => (setFirst(x.target.value), setSaved(null))} />
      </label>
    </Panel>
  );
}

/** U3: the last working day from the person page (the Employees table no longer opens a panel). */
function LeaveDialog({ v, onClose }: { v: PersonView; onClose(): void }) {
  const { t } = useI18n();
  return (
    <Panel title={`${v.employee.firstName} ${v.employee.lastName}`} onClose={onClose}>
      <LeavePanel id={v.employee.id} {...(v.employee.employment?.to ? { current: v.employee.employment.to } : {})} />
    </Panel>
  );
}

/** A timeline of one kind of thing (calls and messages, or payroll), newest first, "Older" pages back. */
function History({ id, who, kinds, title }: { id: string; who: (by: string) => string; kinds: string; title: string }) {
  const { t } = useI18n();
  const { client, user, version } = useApi();
  const [pages, setPages] = useState<PersonHistory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setPages(null);
    client
      .call('GET /api/desk/people/:id/history', {
        params: { id },
        query: { kind: kinds },
      })
      .then((h) => live && setPages([h]))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [client, id, kinds, user, version]);
  const last = pages?.[pages.length - 1];
  const more = async () => {
    if (!last?.next) return;
    const h = await client.call('GET /api/desk/people/:id/history', {
      params: { id },
      query: { kind: kinds, before: last.next },
    });
    setPages([...(pages ?? []), h]);
  };
  const items = collapse(pages?.flatMap((p) => p.items) ?? []);
  return (
    <section className="pd-card" data-testid={`person-history-${kinds.split(',')[0]}`}>
      <h2 style={{ marginBottom: 8 }}>{title}</h2>
      {error ? <p className="pd-error">{error}</p> : null}
      {pages && items.length === 0 ? <p className="pd-k">{t('d.person.historyNone')}</p> : null}
      <ol className="dk-history">
        {items.map((h, i) => (
          <HistoryLine key={`${h.at}-${i}`} h={h} who={who} />
        ))}
      </ol>
      {last?.next ? (
        <button type="button" className="pd-btn pd-btn-s" style={{ marginTop: 8 }} onClick={() => void more()}>
          {t('d.person.more')}
        </button>
      ) : null}
      {!pages && !error ? <p className="pd-k">{t('c.loading')}</p> : null}
    </section>
  );
}

/**
 * B3: one line per real event. A decision made at the same moment as its request's creation, the
 * rule note, the notification sent and the grant line are one event ("Granted · Yearly parking
 * permit R-W0001 · Renens surface lot, 10.12.2026 to 31.12.2026 · Claire Dubois"): the decision line
 * keeps the grant's details, the rest goes.
 */
export function collapse(items: PersonHistoryItem[]): (PersonHistoryItem & { detail?: PersonHistoryItem['text'] })[] {
  const decisions = items.filter((h) => h.kind === 'decision');
  if (!decisions.length) return items;
  const at = (h: PersonHistoryItem) => h.at.slice(0, 16);
  const out: (PersonHistoryItem & { detail?: PersonHistoryItem['text'] })[] = [];
  for (const h of items) {
    const d = decisions.find((x) => at(x) === at(h) && x !== h && (!h.requestId || !x.requestId || x.requestId === h.requestId));
    if (d && (h.kind === 'notification' || h.kind === 'grant' || (h.kind === 'request' && h.requestId === d.requestId))) continue;
    if (h.kind === 'decision') {
      const g = items.find((x) => x.kind === 'grant' && at(x) === at(h));
      out.push(g ? { ...h, detail: g.text } : h);
      continue;
    }
    out.push(h);
  }
  return out;
}

function HistoryLine({ h, who }: { h: PersonHistoryItem & { detail?: PersonHistoryItem['text'] }; who: (by: string) => string }) {
  const { t, lang } = useI18n();
  const l = (x: { fr: string; en?: string; de?: string; it?: string } | undefined) => (x ? ((x as Record<string, string | undefined>)[lang] ?? x.fr) : '');
  const when = h.kind === 'payment' && h.month ? '' : fmtDateTime(h.at, lang);
  if (h.event) {
    const extra = historyText(h.event, t, l);
    return (
      <li>
        <span className="pd-k">{when}</span> {h.event.action ? t(`d.act.${h.event.action}`) : t(`d.event.${h.event.kind}`)}
        {h.event.status && !h.event.action && t(`d.status.${h.event.status}`) !== t(`d.event.${h.event.kind}`) ? ` (${t(`d.status.${h.event.status}`)})` : ''} · {h.offer ? l(h.offer.name) : ''}{' '}
        {h.requestId ? <a href={href('requests', h.requestId)}>{h.requestId}</a> : null} · {who(h.by ?? 'system')}
        {extra ? <div className="pd-k">{extra}</div> : null}
        {h.detail ? <div className="pd-k">{say(t, lang, h.detail)}</div> : null}
      </li>
    );
  }
  return (
    <li>
      {when ? <span className="pd-k">{when}</span> : null} {h.sentence ? l(h.sentence) : say(t, lang, h.text)}
      {h.requestId ? (
        <>
          {' '}
          · <a href={href('requests', h.requestId)}>{h.requestId}</a>
        </>
      ) : null}
      {h.by && h.by !== 'system' ? <span className="pd-k"> · {who(h.by)}</span> : null}
    </li>
  );
}

/**
 * "Open their app": the employee app itself (not a summary of it), signed in as the person and
 * read only (`deskView=1`: a banner says so and every write is refused in the browser). Opens in a
 * new tab so the person page stays open beside it, as when the desk is on the phone with them.
 */
export function theirAppUrl(id: string, mock: boolean, by?: string): string {
  const base = meBase();
  const q = new URLSearchParams({ as: id, deskView: '1' });
  // A3: who is looking, so the audit log records the desk user's reads (and the API refuses writes).
  if (by) q.set('by', by);
  if (mock) q.set('mock', '1');
  return `${base}?${q.toString()}`;
}

/**
 * Pareto's yearly comparison for this commuter: what each way costs them a year, door to door,
 * cheapest marked. P+Rail is one line per station Pareto found; the PT line carries the zones.
 */
function YearlyCompare({ c }: { c: NonNullable<PersonView['commute']> }) {
  const { t, lang } = useI18n();
  const rows = (c.yearly ?? []).flatMap((y) =>
    y.mode === 'parkRail' && c.parkRails?.some((p) => p.yearlyChf !== undefined)
      ? c.parkRails
          .filter((p) => p.yearlyChf !== undefined)
          .map((p) => ({
            key: `pr-${p.station}`,
            label: t('d.pc.via', { station: p.station }),
            minutes: p.minutes,
            chf: p.yearlyChf!,
          }))
      : [
          {
            key: y.mode,
            label: t(`d.mode.${y.mode}`),
            minutes: y.minutes,
            chf: y.yearlyChf,
          },
        ],
  );
  const cheapest = Math.min(...rows.map((r) => r.chf));
  return (
    <div style={{ marginTop: 12 }} data-testid="person-yearly">
      <h3 style={{ fontSize: 13, margin: '0 0 6px' }}>{t('d.pc.yearly')}</h3>
      <table className="pd-table" style={{ fontSize: 13 }}>
        <thead>
          <tr>
            <th />
            <th style={{ textAlign: 'right' }}>{t('d.pc.door')}</th>
            <th style={{ textAlign: 'right' }}>{t('d.pc.perYear')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td style={{ textAlign: 'right' }} className="dk-nowrap">
                {r.minutes} min
              </td>
              <td
                style={{
                  textAlign: 'right',
                  fontWeight: r.chf === cheapest ? 600 : undefined,
                }}
                className="dk-nowrap"
              >
                {formatChf(r.chf, lang)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One grant: id first (link to the grant page), name and dates, then its actions in the row's ⋯ menu; an action opens its side panel. */
function HoldRow({ h, firstName }: { h: PersonHolding; firstName: string }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const company = useCompany();
  // R2 (run 5 A-01): no grant action for a role that decides nothing (useRoleActions).
  const actions = useRoleActions(shownActions(h.actions, company, h.grant));
  const [open, setOpen] = useState<GrantActionKind | null>(null);
  return (
    <li className="dk-hold" data-testid="hold-row">
      <div className="dk-hold-row">
        <a className="pd-idlink dk-nowrap" href={href('grants', h.grant.id)}>
          {h.grant.id}
        </a>
        <span className="dk-hold-main">
          <a className="dk-person-link" href={href('grants', h.grant.id)}>
            {h.offer.name[lang] ?? h.offer.name.fr}
          </a>
          <span className="pd-k">{say(t, lang, h.line)}</span>
        </span>
        <RowMenu label={t('d.lay.more')} actions={actions.map((a) => ({ label: t(`d.p3.act.${a}`), onClick: () => setOpen(a) }))} />
      </div>
      {open ? <ActionForm key={open} g={h.grant} action={open} today={today} firstName={firstName} onDone={() => setOpen(null)} /> : null}
    </li>
  );
}

/**
 * Cyprien 14 Dec: when the person must be there (a shift's start), next to the trip, so a long PT
 * trip for a 04:30 night shift reads as the shift, not as a far home.
 */
function ArrivalLine({ e }: { e: PersonView['employee'] }) {
  const { t, lang } = useI18n();
  const site = useCompany()?.sites.find((s) => s.id === e.siteId);
  const time = arriveBy(e, site);
  const shift = e.workPattern.shiftId ? site?.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
  if (!shift) return <>{t('d.person.arriveBy', { time })}</>;
  const name = (shift.name as Record<string, string>)[lang] ?? shift.name.fr ?? shift.id;
  return <>{t('d.person.arriveShift', { time, shift: name.toLowerCase(), from: shift.start, to: shift.end })}</>;
}

/** The first PT arrival, flagged when it comes after the person's start. */
function FirstPt({ e, time }: { e: PersonView['employee']; time: string }) {
  const { t } = useI18n();
  const site = useCompany()?.sites.find((s) => s.id === e.siteId);
  const late = time > (e.workPattern.shiftId ? e.workPattern.start : arriveBy(e, site));
  return <div className="pd-k">{t(late ? 'd.person.firstPtLate' : 'd.person.firstPt', { time })}</div>;
}

/** The way home after the end of the day (Cyprien 14 Dec): the first PT trip, or none that evening. */
function PtHome({ e, home }: { e: PersonView['employee']; home: NonNullable<PersonView['commute']>['ptHome'] }) {
  const { t } = useI18n();
  const site = useCompany()?.sites.find((s) => s.id === e.siteId);
  const shift = e.workPattern.shiftId ? site?.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
  const end = shift?.end ?? e.workPattern.end;
  return <div className="pd-k" data-testid="person-pt-home">{home ? t('d.person.ptHome', { time: home.departure, min: home.minutes }) : t('d.person.ptHomeNone', { time: end })}</div>;
}

/** Pareto (this commuter's year) and Paths (their next working day, arriving by their start). */
function CommuteLinks({ e }: { e: PersonView['employee'] }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const site = useCompany()?.sites.find((s) => s.id === e.siteId);
  const day = nextWorkday((demoNow ?? new Date().toISOString()).slice(0, 10), e.workPattern.weekdays);
  const pareto = paretoLink(e, site, undefined, lang);
  const paths = pathsLink(e, site, day, arriveBy(e, site), lang);
  return (
    <span className="pd-k" style={{ display: 'flex', gap: 10 }}>
      {pareto ? (
        <a href={pareto} target="_blank" rel="noreferrer" data-testid="person-pareto">
          {t('d.request.openPareto')}
        </a>
      ) : null}
      {paths ? (
        <a href={paths} target="_blank" rel="noreferrer" data-testid="person-paths">
          {t('d.request.openPaths')}
        </a>
      ) : null}
    </span>
  );
}

/** The first of the person's working days from a date (that date included). */
function nextWorkday(from: string, weekdays: string[]): string {
  const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.parse(`${from}T12:00:00Z`) + i * 86400000);
    if (!weekdays.length || weekdays.includes(names[d.getUTCDay()]!)) return d.toISOString().slice(0, 10);
  }
  return from;
}
