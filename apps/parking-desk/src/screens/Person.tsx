/**
 * P1 (M2, screen A13): everything about one employee at #people/<id>. Contact details on top, the
 * one-line answer the operator reads out, what they hold and wait for (place, due date), one
 * history across requests, messages, calls and payroll, the "Do for …" menu (P2, P3 make its
 * actions work) and "See their app" (E1 to E5 as they see them, read only).
 */
import { useEffect, useState } from 'react';
import type { EmployeeAppView, PersonHistory, PersonHistoryItem, PersonView } from '@pareto/parking/contract';
import { formatChf, href, ScreenHead, Show, spaceLabel, UnreadBadge, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtRatio } from '@pareto/parking';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { historyText } from '../lib/words.js';
import { ACTION_TASK, say } from '../lib/person.js';
import { useReadOnly } from '../lib/data.js';
import { LogContact, type Turn } from '../components/LogContact.js';
import { StatementCard } from '../reports/Payroll.js';

/** P2: the "Do for …" actions the contact dialog (M3) carries out, and the tab it opens on. */
// P9: "Grant directly" is a request made for the person, then "Save and decide" opens P3's terms on it.
const DIALOG_TURN: Partial<Record<string, Turn>> = { logContact: 'note', newRequest: 'request', grant: 'request', book: 'book', release: 'release', visitor: 'visitor' };
import { GrantActions } from '../components/GrantActions.js';
import { focusPersonThread, PersonThread } from '../components/PersonThread.js';
import { ChangeAddress } from '../components/ChangeAddress.js';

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

export function Person({ id }: { id: string }) {
  const view = useRoute('GET /api/desk/people/:id', { params: { id } });
  return <Show res={view}>{(v) => <PersonPage v={v} />}</Show>;
}

function useDeskNames(): Record<string, string> {
  const res = useRoute('GET /api/demo/users', {});
  return res.state === 'ok' ? Object.fromEntries(res.data.desk.map((u) => [u.id, u.name])) : {};
}

function PersonPage({ v }: { v: PersonView }) {
  const { t, lang } = useI18n();
  const e = v.employee;
  const [app, setApp] = useState(false);
  const deskNames = useDeskNames();
  const who = (by: string) => (by === 'system' ? t('d.request.system') : by === e.id ? `${e.firstName} ${e.lastName}` : (deskNames[by] ?? by));
  const work = e.workPattern.shiftId ? `${e.workPattern.shiftId} ${e.workPattern.start}–${e.workPattern.end}` : `${e.workPattern.start}–${e.workPattern.end}`;
  return (
    <>
      <ScreenHead id="A13" title={`${e.firstName} ${e.lastName}`} sub={[e.id, e.department, v.site.name, `${e.contractPct}%`, work, e.language.toUpperCase(), e.email, e.internalPhone].filter(Boolean).join(' · ')} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: -8 }}>
        <a className="pd-btn dk-small" href={href('employees')}>
          ← {t('d.nav.employees')}
        </a>
        <DoFor v={v} />
        <button type="button" className="pd-btn dk-small" aria-expanded={app} onClick={() => setApp(!app)}>
          {app ? t('d.person.hideApp') : t('d.person.seeApp')}
        </button>
        {v.unread ? <UnreadBadge n={v.unread} label={t('d.person.unread', { n: v.unread })} /> : null}
        {v.unread ? <span className="pd-k">{t('d.person.unread', { n: v.unread })}</span> : null}
        {v.lastContact ? <span className="pd-k">{t('d.person.lastContact', { when: fmtDateTime(v.lastContact.at, lang), by: who(v.lastContact.by) })}</span> : null}
      </div>

      <section className="pd-card">
        <h2 style={{ marginBottom: 8, fontSize: 13 }} className="pd-k">
          {t('d.person.answer')}
        </h2>
        <div className="dk-person-answer">{say(t, lang, v.answer)}</div>
      </section>

      {app ? <AppView id={e.id} /> : null}

      <div className="dk-split">
        <div style={{ flex: '2 1 480px', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <section className="pd-card" id="person-holds">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.holds')}</h2>
            {v.holds.length === 0 && !v.quota ? <p className="pd-k">{t('d.person.holdsNone')}</p> : null}
            <ul className="dk-person-list">
              {v.holds.map((h) => (
                <li key={h.grant.id}>
                  <span>
                    <b>{h.offer.name[lang] ?? h.offer.name.fr}</b>
                    <span className="pd-k" style={{ display: 'block' }}>
                      {say(t, lang, h.line)}
                    </span>
                  </span>
                  <a className="pd-k" href={href('requests', h.grant.requestId)}>
                    {h.grant.requestId}
                  </a>
                  {h.actions.length ? (
                    <details style={{ flexBasis: '100%' }}>
                      <summary style={{ cursor: 'pointer' }}>{t('d.p3.changeGrant')}</summary>
                      <GrantActions grantId={h.grant.id} firstName={v.employee.firstName} />
                    </details>
                  ) : null}
                </li>
              ))}
              {/* A permit holder who books no extra days does not need the quota line. */}
              {v.quota && v.quota.perMonth !== null && (v.quota.used > 0 || !v.holds.some((h) => h.grant.kind === 'permit' || h.grant.kind === 'carpoolPermit')) ? (
                <li>
                  <span>{t('d.person.quota', { used: v.quota.used, max: v.quota.perMonth })}</span>
                </li>
              ) : null}
            </ul>
          </section>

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
                    <a className="pd-k" href={href('requests', w.request.id)}>
                      {w.request.id}
                    </a>
                    <span className="pd-k" style={{ display: 'block' }}>
                      {say(t, lang, w.line)}
                    </span>
                  </span>
                  <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {w.place ? <span className="pd-pill">{t('d.person.place', { place: w.place })}</span> : null}
                    {w.dueOn ? <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>{t('d.person.due', { day: fmtDate(w.dueOn, lang) })}</span> : null}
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
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.person.commute')}</h2>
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
                    {v.commute.firstPtArrival ? <div className="pd-k">{t('d.person.firstPt', { time: v.commute.firstPtArrival })}</div> : null}
                  </dd>
                  <dt className="pd-k">{t('d.request.segment')}</dt>
                  <dd>{v.commute.segment ? t(`d.segment.${v.commute.segment}`) : '–'}</dd>
                </>
              ) : (
                <dd className="pd-k">{t('d.person.noCommute')}</dd>
              )}
            </dl>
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

/** "Do for Camille ▾": the actions that apply now; those a later task makes work are shown switched off. */
function DoFor({ v }: { v: PersonView }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Turn | null>(null);
  const [address, setAddress] = useState(false);
  if (!v.actions.length) return null;
  return (
    <div className="dk-menu">
      {dialog ? <LogContact employeeId={v.employee.id} turn={dialog} onClose={() => setDialog(null)} /> : null}
      {address ? <ChangeAddress employeeId={v.employee.id} name={`${v.employee.firstName} ${v.employee.lastName}`} home={v.employee.home} onClose={() => setAddress(false)} /> : null}
      <button type="button" className="pd-btn pd-btn-primary dk-small" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        {t('d.person.doFor', { name: v.employee.firstName })} ▾
      </button>
      {open ? (
        <div className="dk-menu-pop pd-card" role="menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          {v.actions.map((a) => {
            const task = ACTION_TASK[a];
            return (
              <button
                key={a}
                type="button"
                role="menuitem"
                disabled={readOnly || !!task || (!DIALOG_TURN[a] && !ON_HOLDING.has(a) && !ON_PAGE.has(a))}
                title={task ? t('d.person.comesWith', { task }) : undefined}
                onClick={() => {
                  setOpen(false);
                  if (a === 'message') return focusPersonThread();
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
                {t(`d.person.act.${a}`)}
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
  const items = pages?.flatMap((p) => p.items) ?? [];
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

function HistoryLine({ h, who }: { h: PersonHistoryItem; who: (by: string) => string }) {
  const { t, lang } = useI18n();
  const l = (x: { fr: string; en?: string; de?: string; it?: string } | undefined) => (x ? ((x as Record<string, string | undefined>)[lang] ?? x.fr) : '');
  const when = h.kind === 'payment' && h.month ? '' : fmtDateTime(h.at, lang);
  if (h.event) {
    const extra = historyText(h.event, t, l);
    return (
      <li>
        <span className="pd-k">{when}</span> {h.event.action ? t(`d.act.${h.event.action}`) : t(`d.event.${h.event.kind}`)}
        {h.event.status ? ` (${t(`d.status.${h.event.status}`)})` : ''} · {h.offer ? l(h.offer.name) : ''}{' '}
        {h.requestId ? <a href={href('requests', h.requestId)}>{h.requestId}</a> : null} · {who(h.by ?? 'system')}
        {extra ? <div className="pd-k">{extra}</div> : null}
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

/** "See their app": E1 to E5 as the person sees them, as a read-only summary. */
function AppView({ id }: { id: string }) {
  const res = useRoute('GET /api/desk/people/:id/app', { params: { id } });
  const { t, lang } = useI18n();
  const l = (x: { fr: string } | undefined) => (x ? ((x as Record<string, string | undefined>)[lang] ?? x.fr) : '');
  return (
    <section className="pd-card" style={{ borderStyle: 'dashed' }}>
      <h2 style={{ marginBottom: 8 }}>{t('d.person.app.title')}</h2>
      <Show res={res}>
        {(a: EmployeeAppView) => (
          <div className="dk-grid2">
            <div>
              <h3 style={{ fontSize: 13, margin: '0 0 6px' }}>{t('d.person.app.days')}</h3>
              {a.home?.unreadMessages ? <p className="pd-k">{t('d.person.app.unread', { n: a.home.unreadMessages })}</p> : null}
              <ul className="dk-person-list">
                {(a.home?.days ?? []).map((d) => {
                  const hd = d.holding;
                  const space = 'space' in hd && hd.space ? ` · ${spaceLabel(hd.space, lang)}` : '';
                  const pos = hd.kind === 'waitlisted' && hd.position ? ` · ${t('d.person.place', { place: hd.position })}` : '';
                  return (
                    <li key={d.date}>
                      <span>{fmtDate(d.date, lang)}</span>
                      <span className="pd-k">
                        {t(`d.person.hk.${hd.kind}`)}
                        {space}
                        {pos}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <h3 style={{ fontSize: 13, margin: '0 0 6px' }}>{t('d.person.app.offers')}</h3>
              <ul className="dk-person-list">
                {a.offers.map((o) => (
                  <li key={o.offer.id}>
                    <span>{l(o.offer.name)}</span>
                    <span className="pd-k">{t(`d.person.os.${o.status}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <h3 style={{ fontSize: 13, margin: '0 0 6px' }}>{t('d.person.app.requests')}</h3>
              {a.requests.length === 0 ? <p className="pd-k">{t('d.person.app.none')}</p> : null}
              <ul className="dk-person-list">
                {a.requests.map((r) => (
                  <li key={r.request.id}>
                    <span>
                      <b>{l(r.offer.name)}</b> <span className="pd-k">{r.request.id}</span>
                      {r.request.decision ? <span className="pd-k" style={{ display: 'block' }}>{l(r.request.decision.sentence)}</span> : r.rank ? <span className="pd-k" style={{ display: 'block' }}>{l(r.rank)}</span> : null}
                    </span>
                    <span className="pd-pill">{t(`d.status.${r.request.status}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Show>
    </section>
  );
}
