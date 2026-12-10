import { useEffect, useState } from 'react';
import type { HomeView, MySettings } from '@pareto/parking/contract';
import { senderOf } from '@pareto/parking/contract';
import type { EmailPreference, Lang, Notification } from '@pareto/parking';
import { href, Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { to } from '../lib/nav.js';
import { sayDay, useAct } from '../lib/ui.js';

/** Where a news card's one action goes in the app. */
function actionHref(n: Notification): string {
  const a = n.action;
  // P9: a desk message outside any request opens "Ask the desk".
  if (n.kind === 'deskMessage' && !n.requestId && !a?.requestId) return to.messages();
  // B4: carpool news opens the crew; a driver's day off opens Book a day.
  if (n.kind === 'carpool' && !n.requestId) return a?.kind === 'request' ? to.days('book') : to.carpool();
  if (!a) return to.requests(n.requestId);
  if (a.kind === 'request') return to.offers();
  if (a.kind === 'statement') return to.payments();
  if (a.kind === 'claim') return to.claims();
  if (a.kind === 'fleetBooking' && n.fleetBookingId) return href('trips', 'booking', n.fleetBookingId);
  if (a.kind === 'trip') return n.tripId ? href('trips', n.tripId) : to.myTrips();
  const id = a.requestId ?? n.requestId;
  return to.requests(id);
}

/** "Today 09:20" / "Mon 7 December 09:20": the time is the site's (the stamp carries its offset). */
function when(at: string, today: string, lang: Lang, t: (k: string) => string): string {
  const time = at.slice(11, 16);
  return at.slice(0, 10) === today ? `${t('m.news.today')} ${time}` : `${sayDay(at, lang)} ${time}`;
}

/**
 * P5 (M10): desk news on top of Home: decisions, offered spaces, questions, campaign reminders,
 * each with the one thing to do. Opening one marks it read; read ones fold away.
 */
export function News({ h, today }: { h: HomeView; today: string }) {
  const { t, l, lang } = useI18n();
  const { run, busy } = useAct();
  const { deskView } = useApi();
  const news = h.news ?? [];
  const unread = news.filter((n) => !n.readAt);
  const read = news.filter((n) => n.readAt);
  if (!news.length) return null;
  const markRead = (ids?: string[]) => run((c) => c.call('POST /api/me/notifications/read', { body: ids ? { ids } : {} }));
  const card = (n: Notification) => (
    <article key={n.id} className={`pd-card me-news${n.readAt ? '' : ' on'}`} aria-label={l(n.title)}>
      <div className="pd-k">
        {t(senderOf(n) === 'desk' ? 'm.news.from' : 'm.news.fromPendular')} · {when(n.at, today, lang, t)}
      </div>
      <b>{l(n.title)}</b>
      <p className="me-news-body">{l(n.body)}</p>
      {/* A campaign call read earlier is history: its "Make my request" may be past the close. */}
      {n.readAt && (n.kind === 'campaign' || n.kind === 'reminder') ? null : (
        <div className="me-row">
          <a
            className={`pd-btn${n.readAt ? '' : ' pri'}`}
            href={actionHref(n)}
            onClick={() => {
              // Desk view (read only): follow the link without the refused mark-as-read and its error.
              if (!n.readAt && !deskView) void markRead([n.id]);
            }}
          >
            {n.action ? l(n.action.label) : t('m.news.open')}
          </a>
          {!n.readAt ? (
            <button className="pd-btn" disabled={busy} onClick={() => void markRead([n.id])}>
              {t('m.news.markRead')}
            </button>
          ) : null}
        </div>
      )}
    </article>
  );
  return (
    <section className="me-stack" aria-label={t('m.news.title')}>
      {unread.length ? (
        <div className="me-news-head">
          <span className="pd-k">{t('m.news.unread', { n: unread.length })}</span>
          {unread.length > 1 ? (
            <button className="pd-btn me-linkbtn" disabled={busy} onClick={() => void markRead()}>
              {t('m.news.markAll')}
            </button>
          ) : null}
        </div>
      ) : null}
      {unread.map(card)}
      {read.length ? (
        <details className="me-news-earlier">
          <summary className="pd-k">{t('m.news.earlier', { n: read.length })}</summary>
          <div className="me-stack">{read.map(card)}</div>
        </details>
      ) : null}
    </section>
  );
}

const PREFS: EmailPreference[] = ['each', 'digest', 'off'];

/** P5 (M10): how the person gets desk news by e-mail, and the language of news and e-mails. */
export function Settings() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/settings', {});
  const company = useRoute('GET /api/company', {});
  const langs: Lang[] = company.state === 'ok' && company.data.company.languages?.length ? company.data.company.languages : ['fr', 'en', 'de', 'it'];
  return (
    <>
      <header className="me-head">
        <h1>{t('m.me.settings')}</h1>
      </header>
      <Show res={res}>{(s) => <SettingsForm s={s} langs={langs} />}</Show>
    </>
  );
}

function SettingsForm({ s, langs }: { s: MySettings; langs: Lang[] }) {
  const { t } = useI18n();
  const { run, busy, error } = useAct();
  const [email, setEmail] = useState(s.email);
  const [language, setLanguage] = useState(s.language);
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [email, language]);
  const changed = email !== s.email || language !== s.language;
  return (
    <section className="pd-card me-stack">
      <fieldset className="me-stack me-fieldset">
        <legend>
          <b>{t('m.settings.email')}</b>
        </legend>
        {PREFS.map((p) => (
          <label key={p} className="me-radio">
            <input type="radio" name="email" value={p} checked={email === p} onChange={() => setEmail(p)} />
            <span>
              <b>{t(`m.settings.email.${p}`)}</b>
              <span className="pd-k" style={{ display: 'block' }}>
                {t(`m.settings.email.${p}.sub`)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="me-stack">
        <b>{t('m.settings.language')}</b>
        <select className="pd-select" value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
          {langs.map((l) => (
            <option key={l} value={l}>
              {t(`m.settings.lang.${l}`)}
            </option>
          ))}
        </select>
        <span className="pd-k">{t('m.settings.languageSub')}</span>
      </label>
      <div className="me-row">
        <button
          className="pd-btn pri"
          disabled={busy || !changed}
          onClick={() =>
            void run(
              (c) => c.call('PUT /api/me/settings', { body: { email, language } }),
              () => setSaved(true),
            )
          }
        >
          {t('m.settings.save')}
        </button>
        {saved && !changed ? (
          <span role="status" className="pd-k">
            {t('m.settings.saved')}
          </span>
        ) : null}
      </div>
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}
