/**
 * N8 (D2): the Me menu, behind the round button top right. Messages with the desk, Report a
 * change, E-mails and language, the survey while it is open, and the demo's persona switch (which
 * no longer takes a row on every screen).
 */
import { useModules } from '../lib/modules.js';
import type { ReactNode } from 'react';
import { deskBase, isDeskView, isProduction, isSimMode, LangSwitch, ME_USER_KEY, Show, UnreadBadge, useApi, useI18n, useRoute, useSignOut } from '@pareto/parking-ui';
import { ScreenPathProvider, to, useScreenPath } from '../lib/nav.js';
import { fmtDay } from '../lib/ui.js';
import { useWide } from '../lib/layout.js';
import { DeskThreadScreen, LifeEventsScreen } from './DeskThread.js';
import { Settings } from './News.js';
import { Survey, WeekCheck } from './Survey.js';
import { useModules } from '../lib/modules.js';

const SUB: Record<string, () => ReactNode> = {
  messages: () => <DeskThreadScreen />,
  changed: () => <LifeEventsScreen />,
  settings: () => <Settings />,
  survey: () => <Survey />,
  week: () => <WeekCheck />,
};

export function MeScreen() {
  const [, sub, ...rest] = useScreenPath();
  const { t } = useI18n();
  const wide = useWide();
  const view = sub ? SUB[sub] : undefined;
  if (!view) return <MeMenu />;
  return (
    <>
      {/* On a computer Messages has its own sidebar item, so it needs no way back to Me. */}
      {wide && sub === 'messages' ? null : (
        <a className="me-back" href={to.me()}>
          ← {t('m.me.title')}
        </a>
      )}
      <ScreenPathProvider path={[sub!, ...rest]}>{view()}</ScreenPathProvider>
    </>
  );
}

function Row({ href: h, title, sub, badge, testId }: { href: string; title: string; sub?: string; badge?: number; testId?: string }) {
  return (
    <a className="me-menu-row" href={h} data-testid={testId}>
      <span className="me-menu-text">
        <b>{title}</b>
        {sub ? <span className="pd-k">{sub}</span> : null}
      </span>
      {badge ? <UnreadBadge n={badge} /> : null}
      <span className="me-menu-go" aria-hidden="true">
        ›
      </span>
    </a>
  );
}

function MeMenu() {
  // Modules (14 Dec): without parking, no new car, temporary need or leave to report.
  const parkingOn = useModules().parking;
  const { t, lang } = useI18n();
  const me = useRoute('GET /api/me', {});
  const thread = useRoute('GET /api/me/desk-thread', {});
  const survey = useRoute('GET /api/me/survey', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const e = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee : null;
  const unread = thread.state === 'ok' ? thread.data.unread : 0;
  const days = thread.state === 'ok' ? thread.data.answerWithinDays : undefined;
  const sv = survey.state === 'ok' ? survey.data : null;
  const surveyOn = useModules().survey;
  // The survey shows while its window is open (a joiner's runs 30 days from their first day); the week check always.
  const svOpen = surveyOn && !!sv && sv.state === 'open' && !!today && sv.open.from <= today && today <= sv.open.to;
  return (
    <>
      <header className="me-head">
        <div>
          <h1>{e ? `${e.firstName} ${e.lastName}` : t('m.me.title')}</h1>
          {e?.email ? <div className="pd-k">{e.email}</div> : null}
        </div>
      </header>
      <nav className="pd-card me-menu" aria-label={t('m.me.title')}>
        <Row href={to.messages()} title={t('m.me.messages')} sub={days ? t('m.me.answerDays', { n: days }) : undefined} badge={unread} testId="me-messages" />
        <Row href={to.changed()} title={t('m.p9.changed')} sub={t(parkingOn ? 'm.me.changedSub' : 'm.mo.changedSub')} />
        <Row href={to.settings()} title={t('m.me.settings')} />
        {surveyOn ? <Row href={to.week()} title={t('m.me.week')} /> : null}
        {svOpen && sv ? <Row href={to.survey()} title={t('m.me.survey', { year: sv.year })} sub={sv.answer ? t('m.me.surveyDone') : t('m.me.surveyUntil', { date: fmtDay(sv.open.to, lang) })} /> : null}
      </nav>
      <section className="pd-card me-stack">
        <div className="me-opt-head">
          <b>{t('m.me.appLanguage')}</b>
          <LangSwitch />
        </div>
      </section>
      {/* S0: an agent playing one employee stays that employee; the desk's read-only view signs nobody out. */}
      {isSimMode() || isDeskView() ? null : <SignOutRow />}
      {isSimMode() || isProduction() ? null : <DemoBox />}
      {isProduction() && !isDeskView() ? <DeskLink /> : null}
    </>
  );
}

/** Production (Cyprien 14 Dec): a person who is a desk user too goes to the desk from here. */
function DeskLink() {
  const { t } = useI18n();
  const s = useRoute('GET /api/auth/session', {});
  if (s.state !== 'ok' || !s.data.deskUserId) return null;
  return (
    <section className="pd-card me-stack">
      <a className="pd-btn" href={deskBase()} data-testid="my-desk">
        {t('m.me.deskView')}
      </a>
    </section>
  );
}

/** S1: back to the sign-in page. */
function SignOutRow() {
  const { t } = useI18n();
  const signOut = useSignOut(ME_USER_KEY);
  return (
    <section className="pd-card me-stack">
      <button type="button" className="pd-btn" onClick={() => void signOut()} data-testid="sign-out">
        {t('m.me.signOut')}
      </button>
    </section>
  );
}

/**
 * The demo's role switcher: the personas first, then a few others. Demo only (T14): it lists
 * colleagues' names, which no employee screen does; a real deployment signs people in instead.
 */
function DemoBox() {
  const { user, setUser } = useApi();
  const { t } = useI18n();
  const users = useRoute('GET /api/demo/users', {});
  const desk = deskBase();
  return (
    <section className="pd-card me-stack me-demo" aria-label={t('m.personaDemoOnly')}>
      <b>{t('m.personaDemoOnly')}</b>
      <Show res={users}>
        {(u) => (
          <label className="me-stack">
            <span className="pd-k">{t('m.persona')}</span>
            <select className="pd-select" value={user} onChange={(e) => setUser(e.target.value)}>
              {u.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.persona ? ` · ${t(`m.personaKind.${e.persona}`)}` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </Show>
      <a href={desk}>{t('m.me.deskView')}</a>
    </section>
  );
}
