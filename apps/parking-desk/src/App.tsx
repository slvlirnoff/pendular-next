import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTodo } from './lib/useTodo.js';
import { menuCounts, ofSite } from './lib/todo.js';
import { dashSite, useDashPrefs } from './lib/dashPrefs.js';
import { DESK_USER_KEY, href, isProduction, isSimMode, trackDemo, meBase as meAppBase, LangSwitch, MockBanner, Notice, ScreenHead, Show, useApi, useCompanyGuard, useHashPath, useI18n, useRoute, useSignOut, Wordmark } from '@pareto/parking-ui';
import { useAction, useStaff } from './lib/data.js';
import { ReadOnlyBanner } from './components/ReadOnlyBanner.js';
import { DataJobsBanner } from './components/DataJobsBanner.js';
import { fmtDate, fmtDateTime } from './lib/format.js';
import { Dashboard } from './screens/Inbox.js';
import { RequestDetail } from './screens/RequestDetail.js';
import { Rounds } from './screens/Rounds.js';
import { OutboxScreen } from './screens/Outbox.js';
import { ParkingSetup } from './screens/ParkingSetup.js';
import { Offers } from './screens/Offers.js';
import { Employees } from './screens/Employees.js';
import { Crews } from './screens/Crews.js';
import { CompanyConfigScreen } from './screens/CompanyConfig.js';
import { Onboarding } from './screens/Onboarding.js';
import { Person } from './screens/Person.js';
import { SearchBox } from './components/SearchBox.js';
import { companyConfigOf, hiddenRuleFields } from '@pareto/parking';
import { ROLE_ACCESS } from '@pareto/parking/contract';
import { HiddenRuleFields } from './components/RulesBuilder.js';
import { REPORT_SCREENS } from './reports/index.js';
import { Reception } from './screens/Reception.js';
import { DeskUsers } from './screens/DeskUsers.js';
import { BusinessSetup } from './screens/BusinessSetup.js';
import { Operations } from './screens/Operations.js';
import { FleetReportScreen } from './screens/fleet/FleetReport.js';
import { FleetScreen } from './screens/fleet/Fleet.js';
import { LicencesScreen } from './screens/fleet/Licences.js';
import { VehiclesScreen } from './screens/fleet/Vehicles.js';
import { BusinessTrips } from './screens/fleet/BusinessTrips.js';
import { canSeePath, useAccess } from './lib/roles.js';
import { ACTIVE_OF, moduleOffAt, flatMenu, groupOf, landingOf, menuFor, openGroups, type MenuGroup, type MenuItem } from './lib/menu.js';
import { useModules } from './lib/modules.js';
import { LogContactButton } from './components/LogContact.js';
import { GrantsList } from './screens/Grants.js';
import { RequestsList } from './screens/Requests.js';
import { GrantPageScreen } from './screens/GrantPage.js';
import { Processes } from './screens/Processes.js';
import { AuditScreen } from './screens/Audit.js';
import { SurveyScreen } from './screens/Survey.js';

const SCREENS: Record<string, (p: { rest: string[] }) => ReactNode> = {
  inbox: () => <Dashboard />,
  requests: ({ rest }) => (rest[0] ? <RequestDetail id={rest[0]} /> : <RequestsList />),
  rounds: ({ rest }) => <Rounds id={rest[0]} tab={rest[1]} />,
  outbox: () => <OutboxScreen />,
  setup: () => <ParkingSetup />,
  offers: ({ rest }) => <Offers id={rest[0]} />,
  employees: ({ rest }) => <Employees tab={rest[0]} />,
  crews: () => <Crews />,
  company: () => <CompanyConfigScreen />,
  travel: ({ rest }) => <BusinessTrips rest={rest} />,
  'fleet-report': () => <FleetReportScreen />,
  'travel-policy': () => <BusinessSetup tab="trips" />,
  'business-setup': ({ rest }) => <BusinessSetup tab={rest[0]} id={rest[1]} />,
  operations: ({ rest }) => <Operations tab={rest[0]} id={rest[1]} />,
  fleet: ({ rest }) => <FleetScreen view={rest[0]} />,
  'fleet-vehicles': ({ rest }) => <VehiclesScreen id={rest[0]} action={rest[1]} arg={rest[2]} />,
  'fleet-licences': ({ rest }) => <LicencesScreen person={rest[0]} />,
  onboarding: ({ rest }) => <Onboarding step={rest[0]} />,
  reception: () => <Reception />,
  users: () => <DeskUsers />,
  audit: () => <AuditScreen />,
  // SV4 (14 Dec): the commute survey campaign, its progress and results.
  survey: ({ rest }) => <SurveyScreen year={rest[0]} tab={rest[1]} />,
  people: ({ rest }) => <Person id={rest[0] ?? ''} at={rest[1]} />,
  grants: ({ rest }) => (rest[0] ? <GrantPageScreen id={rest[0]} /> : <GrantsList />),
  // PF1: how each process works, drawn from the rules and the company's settings.
  processes: ({ rest }) => <Processes tab={rest[0]} />,
  ...REPORT_SCREENS,
};

/** Signed in as a desk user, or jump to the employee app as one of the employees (top bar). */
/**
 * The sidebar's way to the employee app. Demo: the employee view (any person, from the switcher).
 * Production (Cyprien 14 Dec): only a desk user who is staff too, to their own app.
 */
function MyAppLink({ meUrl }: { meUrl: (as?: string) => string }) {
  const { t } = useI18n();
  const session = useRoute('GET /api/auth/session', {}, { skip: !isProduction() });
  if (!isProduction())
    return (
      <span className="pd-k">
        <a href={meUrl()} className="dk-foot-link">{t('d.employeeView')}</a>
      </span>
    );
  if (session.state !== 'ok' || !session.data.employeeId) return null;
  return (
    <span className="pd-k">
      <a href={meUrl()} className="dk-foot-link" data-testid="my-app">{t('d.myApp')}</a>
    </span>
  );
}

function UserSwitch({ meUrl }: { meUrl: (as: string) => string }) {
  const { user, setUser } = useApi();
  const users = useRoute('GET /api/demo/users', {});
  const { t } = useI18n();
  return (
    <Show res={users}>
      {(u) => (
        <select
          className="pd-select dk-top-control"
          aria-label={t('c.signedInAs')}
          title={t('c.signedInAs')}
          value={user}
          onChange={(e) => {
            const v = e.target.value;
            if (u.desk.some((d) => d.id === v)) setUser(v);
            else location.href = meUrl(v);
          }}
        >
          <optgroup label={t('c.desk')}>
            {u.desk.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {t(`d.role.${d.role}`)}
                {/* J4: HR decides payroll and business trips, so it is not shown as read only. */}
                {d.readOnly && !ROLE_ACCESS[d.role]?.write.length ? ` (${t('d.readOnlyShort')})` : ''}
              </option>
            ))}
          </optgroup>
          <optgroup label={t('d.openAsEmployee')}>
            {u.employees.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} · {x.department}
              </option>
            ))}
          </optgroup>
        </select>
      )}
    </Show>
  );
}

/** Hides, in every rules builder, the HR fields the company does not have (C1). */
function HiddenFields({ children }: { children: ReactNode }) {
  const company = useRoute('GET /api/company', {});
  const hidden = company.state === 'ok' ? hiddenRuleFields(companyConfigOf(company.data.company)) : new Set<never>();
  return <HiddenRuleFields.Provider value={hidden}>{children}</HiddenRuleFields.Provider>;
}

/** The company's name from its data (C1: no demo name in code). */
function CompanyName() {
  const company = useRoute('GET /api/company', {});
  return company.state === 'ok' ? <> · {company.data.company.name}</> : null;
}

/** The demo's clock: shows it, moves it (rounds whose time passed then run), or resets the demo. */
function Clock() {
  const clock = useRoute('GET /api/demo/clock', {});
  const company = useRoute('GET /api/company', {});
  // Five minutes after the daily round (10 Dec: the daily policy's time, else the company value).
  // A4: only for roles that see rounds; others got a 403, written to the audit log on every page load.
  const seesRounds = useAccess()?.see.includes('rounds') ?? false;
  const policies = useRoute('GET /api/round-policies', {}, { skip: !seesRounds });
  const dailyAt = policies.state === 'ok' ? policies.data.find((p) => p.kind === 'daily')?.runsAt : undefined;
  const roundAt = dailyAt ?? (company.state === 'ok' ? companyConfigOf(company.data.company).dailyRoundAt : '15:00');
  const afterRound = `${roundAt.slice(0, 3)}${String(Math.min(59, Number(roundAt.slice(3, 5)) + 5)).padStart(2, '0')}`;
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const [ran, setRan] = useState<string[] | null>(null);
  const move = async (now: string, step: 'afterRound' | 'nextDay') => {
    const r = await run('POST /api/demo/clock', { body: { now } });
    if (r) {
      setRan(r.ran ?? []);
      trackDemo('clock', { step, ran: (r.ran ?? []).length });
    }
  };
  const [open, setOpen] = useState(false);
  // S0: in a simulation the director moves time; the desk only reads the clock.
  if (isSimMode())
    return (
      <Show res={clock}>
        {(c) => (
          <span className="pd-k dk-top-control" data-testid="demo-clock">
            🕓 {fmtDateTime(c.now, lang)}
          </span>
        )}
      </Show>
    );
  return (
    <Show res={clock}>
      {(c) => {
        const day = c.now.slice(0, 10);
        const offset = c.now.slice(19) || '+01:00';
        const at = (d: string, hhmm: string) => `${d}T${hhmm}:00${offset}`;
        const next = new Date(`${day}T12:00:00Z`);
        next.setUTCDate(next.getUTCDate() + (next.getUTCDay() === 5 ? 3 : next.getUTCDay() === 6 ? 2 : 1));
        return (
          <div className="dk-menu dk-clock">
            <button type="button" className="pd-btn dk-top-control" aria-expanded={open} aria-haspopup="dialog" title={t('d.clock')} onClick={() => setOpen(!open)} data-testid="demo-clock">
              🕓 {fmtDateTime(c.now, lang)} ▾
            </button>
            {open ? (
              <div className="dk-menu-pop dk-menu-pop-right pd-card" role="dialog" aria-label={t('d.clock')} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
                <span className="pd-k">
                  {t('d.clock')}: <b style={{ color: 'var(--text)' }}>{fmtDateTime(c.now, lang)}</b>
                </span>
                <button type="button" disabled={busy} onClick={() => move(at(day, afterRound), 'afterRound')} title={t('d.clockRoundAtTitle', { time: afterRound })}>
                  {t('d.clockRoundAt', { time: afterRound })}
                </button>
                <button type="button" disabled={busy} onClick={() => move(at(next.toISOString().slice(0, 10), '07:30'), 'nextDay')}>
                  {t('d.clockNext', { day: fmtDate(next.toISOString().slice(0, 10), lang, 0) })}
                </button>
                <button type="button" disabled={busy} onClick={() =>
                    run('POST /api/demo/reset', {}).then((ok) => {
                      setRan(null);
                      if (ok) trackDemo('reset');
                    })
                  }>
                  {t('d.clockReset')}
                </button>
                {ran ? <span className="pd-k">{ran.length ? t('d.clockRan', { n: ran.length }) : t('d.clockNone')}</span> : null}
                {error ? <span className="pd-error">{error}</span> : null}
              </div>
            ) : null}
          </div>
        );
      }}
    </Show>
  );
}

/** P8: a screen the signed-in role does not see (a link from elsewhere, or a role switch). */
/** R5 (N-09): a switched-off module's screen, reached by its address. */
function ModuleOff({ modules }: { modules: string[] }) {
  const { t } = useI18n();
  return (
    <>
      <ScreenHead title={t('d.lay.moduleOff')} />
      <Notice tone="locked" testId="module-off" action={<a className="pd-btn" href={href('onboarding')}>{t('d.r5.moduleOffGo')}</a>}>
        {t('d.r5.moduleOff', { module: modules.map((m) => t(`d.mod.${m}`)).join(', ') })}
      </Notice>
    </>
  );
}

function NotForRole({ first }: { first?: MenuItem }) {
  const { t } = useI18n();
  const me = useRoute('GET /api/me', {});
  const role = me.state === 'ok' && me.data.kind === 'desk' ? t(`d.role.${me.data.user.role}`) : '';
  return (
    <>
      <ScreenHead title={t('d.lay.notOpen')} />
      <Notice tone="locked" testId="not-for-role" action={first ? <a className="pd-btn" href={href(first.path)}>{t('d.p8.notForRoleGo', { screen: t(first.key) })}</a> : undefined}>
        {t('d.p8.notForRole', { role })}
      </Notice>
    </>
  );
}

/**
 * Open counts on the menu (a folded group still says where work waits). Dashboard (Cyprien 10 Dec):
 * the same rows as the dashboard's list (lib/todo.ts), so a badge and its chip agree; Fleet calendar
 * and Trips and claims carry their own. The geocoding queue is a background job, not work: no badge.
 */
function useBadges(): { inbox: number; items: Partial<Record<string, number>>; groups: Partial<Record<MenuGroup['id'], number>> } {
  const { user } = useApi();
  const staff = useStaff();
  const siteOf = useCallback((id: string) => staff.sites[id] ?? null, [staff.sites]);
  const todo = useTodo(siteOf);
  // The site the dashboard shows (same saved choice), so the badge and the dashboard's To do agree.
  const [prefs] = useDashPrefs(user);
  const n = menuCounts(ofSite(todo.rows, dashSite(prefs, todo.inbox?.sites ?? [])));
  return { inbox: n.dashboard, items: { fleet: n.fleet, travel: n.travel }, groups: { travel: n.fleet + n.travel } };
}

const FOLD_KEY = 'pd.desk.menu.open';

/** N1: Inbox pinned, then the groups; the group of the current screen opens by itself, the others keep their state per desk user. */
function Menu({ menu, active }: { menu: ReturnType<typeof menuFor>; active: string }) {
  const { t } = useI18n();
  const { user } = useApi();
  const badges = useBadges();
  const current = groupOf(active);
  const key = `${FOLD_KEY}.${user}`;
  const [saved, setSaved] = useState<Record<string, boolean> | null>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : null;
    } catch {
      return null;
    }
  });
  // Y11: Parking and the current group open on a first visit; a group opened by going to one of its screens stays open.
  const open = openGroups(saved, current);
  const store = (next: Record<string, boolean>) => {
    setSaved(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private mode: the fold is not kept */
    }
  };
  useEffect(() => {
    if (current && saved?.[current] !== true) store(openGroups(saved, current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  const toggle = (id: string, now: boolean) => store({ ...open, [id]: !now });
  const link = (m: MenuItem, n?: number) => (
    <a key={m.path} href={href(m.path)} aria-current={m.path === active ? 'page' : undefined}>
      <span>{t(m.key)}</span>
      {n ? <span className="dk-nav-n">{n}</span> : null}
    </a>
  );
  return (
    <>
      {menu.reception ? link(menu.reception) : null}
      {menu.inbox ? link(menu.inbox, badges.inbox) : null}
      {menu.pinned.map((m) => link(m))}
      {menu.groups.map((g) => {
        // A group with one item for this role is a plain link (a viewer's Finance alone, for instance).
        if (g.items.length === 1) return link(g.items[0]!, badges.items[g.items[0]!.path] ?? badges.groups[g.id]);
        const isOpen = g.id === current || (open[g.id] ?? false);
        return (
          <div key={g.id} className="dk-nav-group" data-group={g.id}>
            <button type="button" className="dk-nav-head" aria-expanded={isOpen} onClick={() => toggle(g.id, isOpen)} disabled={g.id === current}>
              <span className="dk-nav-caret" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
              <span>{t(g.key)}</span>
              {badges.groups[g.id] && !isOpen ? <span className="dk-nav-n">{badges.groups[g.id]}</span> : null}
            </button>
            {isOpen ? <div className="dk-nav-items">{g.items.map((m) => link(m, badges.items[m.path]))}</div> : null}
          </div>
        );
      })}
    </>
  );
}

/** S1: back to the sign-in page (also how a presenter switches demo company). */
function SignOut() {
  const { t } = useI18n();
  const signOut = useSignOut(DESK_USER_KEY);
  return (
    <button type="button" className="pd-linkbtn dk-top-control" onClick={() => void signOut()} data-testid="sign-out">
      {t('d.signOut')}
    </button>
  );
}

export function App() {
  // S1: a browser kept from another company signs in again.
  useCompanyGuard(DESK_USER_KEY);
  const [hashFirst, ...rest] = useHashPath();
  const { t } = useI18n();
  const { mock } = useApi();
  const me = useRoute('GET /api/me', {});
  const role = me.state === 'ok' && me.data.kind === 'desk' ? me.data.user.role : null;
  // P8: the menu and the screens follow the role (ROLE_ACCESS); a screen the role does not see says so.
  const access = useAccess();
  const modules = useModules();
  const menu = menuFor(access?.see ?? [], role, modules);
  const flat = flatMenu(menu);
  // No screen in the URL: the role's own first screen (Y11: finance on Finance, reception on Reception).
  const landing = landingOf(menu, role);
  const first = hashFirst || (landing?.path ?? 'inbox');
  const path = SCREENS[first] ? first : (landing?.path ?? 'inbox');
  // Nothing until the role is known, so no screen asks for what the role may not see.
  const off = moduleOffAt(path, modules);
  const blocked = !!access && (!!off || !canSeePath(access.see, path, role));
  const screen = !access ? () => null : off ? () => <ModuleOff modules={off} /> : canSeePath(access.see, path, role) ? SCREENS[path]! : () => <NotForRole first={flat[0]} />;
  // A screen with its own menu item (HR's Payroll) lights that item, not the one it is a tab of.
  const active = flat.some((i) => i.path === path) ? path : (ACTIVE_OF[path] ?? path);
  const meBase = meAppBase();
  const meUrl = (as?: string) => {
    const q = new URLSearchParams();
    if (mock) q.set('mock', '1');
    if (as) q.set('as', as);
    const s = q.toString();
    return `${meBase}${s ? `?${s}` : ''}`;
  };
  return (
    <div className="desk">
      <nav className="desk-nav" aria-label={t('d.app')}>
        <div style={{ padding: '0 12px 2px' }}>
          <Wordmark />
        </div>
        <div className="pd-k" style={{ padding: '0 12px 14px' }}>
          {t('d.app')}
          <CompanyName />
        </div>
        {access ? <Menu menu={menu} active={active} /> : null}
        <div className="foot">
          <MyAppLink meUrl={meUrl} />
          <span className="pd-k" style={{ fontSize: 11 }}>
            {t('c.credit')}
            <br />
            Data: opentransportdata.swiss
          </span>
        </div>
      </nav>
      <HiddenFields>
        <main className="desk-main">
          <div className="dk-topbar">
            {access?.see.includes('people') ? <SearchBox screens={flat} /> : <span style={{ flex: 1 }} />}
            {access?.write.includes('people') ? <LogContactButton /> : null}
            <span className="dk-topbar-right">
              {/* Production: real time, nothing to move. */}
              {isProduction() ? null : <Clock />}
              {/* S0: an agent playing one desk user stays that user. Production: the session is the user. */}
              {isSimMode() || isProduction() ? null : <UserSwitch meUrl={meUrl} />}
              {isSimMode() ? null : <SignOut />}
              <LangSwitch />
            </span>
          </div>
          <MockBanner />
          {/* L8: no read-only line above a screen the role cannot open (it says so itself). */}
          {blocked ? null : <ReadOnlyBanner />}
          <DataJobsBanner />
          {screen({ rest })}
        </main>
      </HiddenFields>
    </div>
  );
}
