/**
 * P1 (M2, screen A13): everything about one employee at #people/<id>. Contact details on top, the
 * one-line answer the operator reads out, what they hold and wait for (place, due date), one
 * history across requests, messages, calls and payroll, the "Do for …" menu (P2, P3 make its
 * actions work) and "Open their app": the employee app itself, as that person, read only.
 */
import { ContactLinks, phoneLine } from '../components/ContactLinks.js';
import { contactOf } from '@pareto/parking/contract';
import { useEffect, useState } from 'react';
import type { PersonHistory, PersonHistoryItem, PersonHolding, PersonView } from '@pareto/parking/contract';
import { formatChf, href, ScreenHead, Show, UnreadBadge, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtRatio } from '@pareto/parking';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { historyText } from '../lib/words.js';
import { ACTION_TASK, say } from '../lib/person.js';
import { useCompany, useReadOnly } from '../lib/data.js';
import { arriveBy, paretoLink, pathsLink } from '../lib/paths.js';
import { LogContact, type Turn } from '../components/LogContact.js';
import { StatementCard } from '../reports/Payroll.js';

/** P2: the "Do for …" actions the contact dialog (M3) carries out, and the tab it opens on. */
// P9: "Grant directly" is a request made for the person, then "Save and decide" opens P3's terms on it.
const DIALOG_TURN: Partial<Record<string, Turn>> = { logContact: 'note', newRequest: 'request', grant: 'request', book: 'book', release: 'release', visitor: 'visitor' };
import { GrantActions } from '../components/GrantActions.js';
import { focusPersonThread, PersonThread } from '../components/PersonThread.js';
import { ChangeAddress } from '../components/ChangeAddress.js';
import { DirectGrant, GRANTABLE } from '../components/DirectGrant.js';
import { LeavePanel } from './Employees.js';
import { DeskNote } from '../components/DeskNote.js';

/** P9: actions handled on the page itself (the thread, the address dialog). */
const ON_PAGE = new Set(['message', 'changeAddress']);

/** P3: the person-menu actions that live on each holding's card. */
const ON_HOLDING = new Set(['changeVehicle', 'suspend', 'end']);

const FILTERS: { id: string; kinds?: string }[] = [
  { id: 'all' },
  { id: 'contact', kinds: 'contact' },
  { id: 'message', kinds: 'message,thread' },
  { id: 'decision', kinds: 'decision' },
  { id: 'payment', kinds: 'payment' },
];

/** `at`: "thread" opens the page at the desk thread (inbox "Messages to the desk" rows, U3). */
export function Person({ id, at }: { id: string; at?: string }) {
  const view = useRoute('GET /api/desk/people/:id', { params: { id } });
  const loaded = view.state === 'ok';
  useEffect(() => {
    if (loaded && at === 'thread') setTimeout(focusPersonThread, 50);
  }, [loaded, at, id]);
  return <Show res={view}>{(v) => <PersonPage v={v} />}</Show>;
}

function useDeskNames(): Record<string, string> {
  const res = useRoute('GET /api/demo/users', {});
  return res.state === 'ok' ? Object.fromEntries(res.data.desk.map((u) => [u.id, u.name])) : {};
}

function PersonPage({ v }: { v: PersonView }) {
  const { t, lang } = useI18n();
  const { mock } = useApi();
  const e = v.employee;
  const deskNames = useDeskNames();
  const who = (by: string) => (by === 'system' ? t('d.request.system') : by === e.id ? `${e.firstName} ${e.lastName}` : (deskNames[by] ?? by));
  const work = e.workPattern.shiftId ? `${e.workPattern.shiftId} ${e.workPattern.start}–${e.workPattern.end}` : `${e.workPattern.start}–${e.workPattern.end}`;
  // U11: start, leaving and reduced mobility in the header.
  const chips = [
    e.employment?.from ? { k: 'start', text: t('d.b3.person.starts', { date: fmtDate(e.employment.from, lang) }) } : null,
    e.employment?.to ? { k: 'leaves', text: t('d.b3.person.leaves', { date: fmtDate(e.employment.to, lang) }), warn: true } : null,
    e.declared.reducedMobility ? { k: 'rm', text: t('d.b3.person.rm') } : null,
  ].filter(Boolean) as { k: string; text: string; warn?: boolean }[];
  return (
    <>
      <ScreenHead
        id="A13"
        title={`${e.firstName} ${e.lastName}`}
        sub={[e.id, e.department, v.site.name, `${e.contractPct}%`, work, e.language.toUpperCase(), e.email, phoneLine(contactOf(e), t)].filter(Boolean).join(' · ')}
        actions={
          <>
            <ContactLinks employeeId={e.id} name={`${e.firstName} ${e.lastName}`} contact={contactOf(e)} />
            <GrantMenu v={v} />
            <DoFor v={v} />
            <a className="pd-btn" href={theirAppUrl(e.id, mock)} target="_blank" rel="noreferrer" data-testid="person-open-app">
              {t('d.person.seeApp')}
            </a>
          </>
        }
      />
      {chips.length || v.unread || v.lastContact ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: -10 }} data-testid="person-chips">
          {chips.map((c) => (
            <span key={c.k} className="pd-pill" style={c.warn ? { background: 'var(--signal-tint)', color: 'var(--signal)' } : undefined}>
              {c.text}
            </span>
          ))}
          {v.unread ? (
            <a href={href('people', e.id, 'thread')} onClick={() => focusPersonThread()}>
              <UnreadBadge n={v.unread} label={t('d.person.unread', { n: v.unread })} /> {t('d.person.unread', { n: v.unread })}
            </a>
          ) : null}
          {v.lastContact ? <span className="pd-k">{t('d.person.lastContact', { when: fmtDateTime(v.lastContact.at, lang), by: who(v.lastContact.by) })}</span> : null}
        </div>
      ) : null}

      <section className="pd-card">
        <h2 style={{ marginBottom: 8, fontSize: 13 }} className="pd-k">
          {t('d.person.answer')}
        </h2>
        <div className="dk-person-answer">{say(t, lang, v.answer)}</div>
      </section>

      <div className="dk-split">
        <div style={{ flex: '2 1 480px', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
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
                    {t('d.person.quota', { used: v.quota.used, max: v.quota.perMonth })}
                    {v.quota.charged !== undefined && v.quota.waiting ? <span className="pd-k"> · {t('d.b3.person.quotaSplit', { charged: v.quota.charged, waiting: v.quota.waiting })}</span> : null}
                  </span>
                </li>
              ) : null}
            </ul>
          </section>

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
                    </b>{' '}
                    <a className="pd-k dk-nowrap" href={href('requests', w.request.id)}>
                      {w.request.id}
                    </a>
                    <span className="pd-k" style={{ display: 'block' }}>
                      {say(t, lang, w.line)}
                    </span>
                  </span>
                  <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {w.place ? <span className="pd-pill">{t('d.person.place', { place: w.place })}</span> : null}
                    {w.waitingOn ? <span className="pd-pill">{t(w.waitingOn === 'desk' ? 'd.person.onDesk' : 'd.person.onEmployee')}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <PersonThread employeeId={e.id} name={e.firstName} who={who} />

          <History id={e.id} who={who} />
        </div>

        <div style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <DeskNote kind="person" id={e.id} name={e.firstName} />
          <section className="pd-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>{t('d.person.commute')}</h2>
              <CommuteLinks e={e} />
            </div>
            <dl className="dk-dl">
              <dt className="pd-k">{t('d.person.home')}</dt>
              <dd>
                {[e.home.address, e.home.postcode, e.home.town].filter(Boolean).join(', ')} <span className="pd-pill">{t(`d.quality.${e.home.quality}`)}</span>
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
                        {t('d.pc.zones', { n: v.commute.zones.count, network: v.commute.zones.network ?? '' }).trim()}
                      </div>
                    ) : null}
                    {v.commute.firstPtArrival ? <div className="pd-k">{t('d.person.firstPt', { time: v.commute.firstPtArrival })}</div> : null}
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
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.vehicles')}</h2>
            {v.vehicles.length === 0 ? <p className="pd-k">{t('d.person.noVehicle')}</p> : null}
            {v.vehicles.map((x) => (
              <div key={x.plate}>
                {t('d.person.vehicle', { plate: x.plate, kind: t(`d.person.vk.${x.kind}`) })}
                {x.seats ? ` · ${t('d.person.seats', { n: x.seats })}` : ''}
              </div>
            ))}
          </section>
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
            <YearStatement id={v.employee.id} name={`${v.employee.firstName} ${v.employee.lastName}`} year={v.year.year} />
          </section>
        </div>
      </div>
    </>
  );
}

/** P7: the person's statement (M10), month by month as paid, under the year's figures. */
function YearStatement({ id, name, year }: { id: string; name: string; year: number }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return open ? (
    <StatementCard id={id} name={name} year={year} onClose={() => setOpen(false)} />
  ) : (
    <button type="button" className="pd-btn dk-small" style={{ marginTop: 8 }} onClick={() => setOpen(true)} data-testid="person-statement">
      {t('d.pay.statement')}
    </button>
  );
}

/** B3: "Grant ▾": the direct desk actions (a parking permit, a PT subsidy, …) without a call or a request first. */
function GrantMenu({ v }: { v: PersonView }) {
  const { t, l } = useI18n();
  const readOnly = useReadOnly();
  const offers = useRoute('GET /api/offers', {});
  const [open, setOpen] = useState(false);
  const [offerId, setOfferId] = useState<string | null>(null);
  if (!v.actions.includes('grant') || offers.state !== 'ok') return null;
  const list = offers.data.offers.filter((o) => GRANTABLE(o) && o.siteIds.includes(v.employee.siteId));
  return (
    <div className="dk-menu">
      {offerId ? <DirectGrant employee={v.employee} offerId={offerId} onClose={() => setOfferId(null)} /> : null}
      <button type="button" className="pd-btn pri" aria-expanded={open} aria-haspopup="menu" disabled={readOnly} onClick={() => setOpen(!open)} data-testid="grant-menu">
        {t('d.b3.grant.menu')} ▾
      </button>
      {open ? (
        <div className="dk-menu-pop pd-card" role="menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          {list.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                setOfferId(o.id);
              }}
            >
              {l(o.name)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** U3: the last working day from the person page (the Employees table no longer opens a panel). */
function LeaveDialog({ v, onClose }: { v: PersonView; onClose(): void }) {
  const { t } = useI18n();
  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-label={t('d.leave.title')} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>
            {v.employee.firstName} {v.employee.lastName}
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={onClose} aria-label={t('d.p2.close')}>
            ✕
          </button>
        </div>
        <LeavePanel id={v.employee.id} {...(v.employee.employment?.to ? { current: v.employee.employment.to } : {})} />
      </div>
    </div>
  );
}

/** "Do for Camille ▾": the actions that apply now; those a later task makes work are shown switched off. */
function DoFor({ v }: { v: PersonView }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Turn | null>(null);
  const [address, setAddress] = useState(false);
  const [grant, setGrant] = useState(false);
  const [leave, setLeave] = useState(false);
  if (!v.actions.length) return null;
  // U3: the last working day is set from here too (it was only on the Employees table).
  const actions = [...v.actions, 'lastDay' as const];
  return (
    <div className="dk-menu">
      {grant ? <DirectGrant employee={v.employee} onClose={() => setGrant(false)} /> : null}
      {leave ? <LeaveDialog v={v} onClose={() => setLeave(false)} /> : null}
      {dialog ? <LogContact employeeId={v.employee.id} turn={dialog} onClose={() => setDialog(null)} /> : null}
      {address ? <ChangeAddress employeeId={v.employee.id} name={`${v.employee.firstName} ${v.employee.lastName}`} home={v.employee.home} onClose={() => setAddress(false)} /> : null}
      <button type="button" className="pd-btn" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        {t('d.person.doFor', { name: v.employee.firstName })} ▾
      </button>
      {open ? (
        <div className="dk-menu-pop pd-card" role="menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          {actions.map((a) => {
            const task = a === 'lastDay' ? undefined : ACTION_TASK[a];
            return (
              <button
                key={a}
                type="button"
                role="menuitem"
                disabled={readOnly || !!task || (!DIALOG_TURN[a] && !ON_HOLDING.has(a) && !ON_PAGE.has(a) && a !== 'grant' && a !== 'lastDay')}
                title={task ? t('d.person.comesWith', { task }) : undefined}
                onClick={() => {
                  setOpen(false);
                  if (a === 'message') return focusPersonThread();
                  if (a === 'grant') return setGrant(true);
                  if (a === 'lastDay') return setLeave(true);
                  if (a === 'changeAddress') return setAddress(true);
                  if (ON_HOLDING.has(a)) {
                    // P3: vehicle, suspend and end are on each holding: open the first one there.
                    const d = document.querySelector<HTMLDetailsElement>('#person-holds details');
                    if (d) d.open = true;
                    document.getElementById('person-holds')?.scrollIntoView({ behavior: 'smooth' });
                    return;
                  }
                  const turn = DIALOG_TURN[a];
                  if (!turn) return;
                  setDialog(turn);
                }}
              >
                {a === 'lastDay' ? t('d.leave.title') : t(`d.person.act.${a}`)}
                {task ? <span className="pd-k"> · {t('d.person.comesWith', { task })}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** One timeline: requests and decisions, messages, calls, payroll. Filter by kind, page back with "Older". */
function History({ id, who }: { id: string; who: (by: string) => string }) {
  const { t, lang } = useI18n();
  const { client, user, version } = useApi();
  const [filter, setFilter] = useState('all');
  const [pages, setPages] = useState<PersonHistory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kinds = FILTERS.find((f) => f.id === filter)?.kinds;
  useEffect(() => {
    let live = true;
    setPages(null);
    client
      .call('GET /api/desk/people/:id/history', { params: { id }, query: kinds ? { kind: kinds } : {} })
      .then((h) => live && setPages([h]))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [client, id, kinds, user, version]);
  const last = pages?.[pages.length - 1];
  const more = async () => {
    if (!last?.next) return;
    const h = await client.call('GET /api/desk/people/:id/history', { params: { id }, query: { ...(kinds ? { kind: kinds } : {}), before: last.next } });
    setPages([...(pages ?? []), h]);
  };
  const items = collapse(pages?.flatMap((p) => p.items) ?? []);
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 8 }}>{t('d.person.history')}</h2>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className="dk-chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {t(`d.person.f.${f.id}`)}
          </button>
        ))}
      </div>
      {error ? <p className="pd-error">{error}</p> : null}
      {pages && items.length === 0 ? <p className="pd-k">{t('d.person.historyNone')}</p> : null}
      <ol className="dk-history">
        {items.map((h, i) => (
          <HistoryLine key={`${h.at}-${i}`} h={h} who={who} />
        ))}
      </ol>
      {last?.next ? (
        <button type="button" className="pd-btn dk-small" style={{ marginTop: 8 }} onClick={() => void more()}>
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
        {h.event.status && !h.event.action ? ` (${t(`d.status.${h.event.status}`)})` : ''} · {h.offer ? l(h.offer.name) : ''}{' '}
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
export function theirAppUrl(id: string, mock: boolean): string {
  const base = import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5178/` : '../me/';
  const q = new URLSearchParams({ as: id, deskView: '1' });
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
      ? c.parkRails.filter((p) => p.yearlyChf !== undefined).map((p) => ({ key: `pr-${p.station}`, label: t('d.pc.via', { station: p.station }), minutes: p.minutes, chf: p.yearlyChf! }))
      : [{ key: y.mode, label: t(`d.mode.${y.mode}`), minutes: y.minutes, chf: y.yearlyChf }],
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
              <td style={{ textAlign: 'right', fontWeight: r.chf === cheapest ? 600 : undefined }} className="dk-nowrap">
                {formatChf(r.chf, lang)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One grant: name and dates on the left, request id and Change on the right; the change panel opens below. */
function HoldRow({ h, firstName }: { h: PersonHolding; firstName: string }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <li className="dk-hold" data-testid="hold-row">
      <div className="dk-hold-row">
        <span className="dk-hold-main">
          <a href={href('grants', h.grant.id)} style={{ fontWeight: 600 }}>
            {h.offer.name[lang] ?? h.offer.name.fr}
          </a>
          <span className="pd-k">{say(t, lang, h.line)}</span>
        </span>
        <a className="pd-k dk-nowrap" href={href('grants', h.grant.id)}>
          {h.grant.id}
        </a>
        {h.actions.length ? (
          <button type="button" className="pd-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t('d.p3.changeGrant')}
          </button>
        ) : null}
      </div>
      {open ? <GrantActions grantId={h.grant.id} firstName={firstName} /> : null}
    </li>
  );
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
      {pareto ? <a href={pareto} target="_blank" rel="noreferrer" data-testid="person-pareto">{t('d.request.openPareto')}</a> : null}
      {paths ? <a href={paths} target="_blank" rel="noreferrer" data-testid="person-paths">{t('d.request.openPaths')}</a> : null}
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
