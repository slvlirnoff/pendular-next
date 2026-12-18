/**
 * The demo dashboard (/demo): everything that is not part of the shop itself. What is real and what is
 * mocked, ways in, the partner consoles, the admin's demo tools, reset, and the Behind the scenes panel.
 * It follows the last basket the shop opened in this browser (localStorage), so it can sit in a second
 * window beside the shop. The shop links nowhere here: the demo is presented from this page.
 */
import { useEffect, useState } from 'react';
import { api } from '../api';
import { PATHS_URL, useApp } from '../App';
import { DemoPanel } from '../components/DemoPanel';
import { pathsHref } from '../langLinks';

/** The admin, for its demo tools (#/demo there). */
export const ADMIN_URL: string = import.meta.env.VITE_PLAZA_ADMIN_URL ?? 'http://localhost:5179/';

const FOLLOW_KEY = 'plaza.demo.basket';
/** The shop calls this for the basket on screen; the dashboard picks it up. */
export function followBasket(id: string) {
  try {
    localStorage.setItem(FOLLOW_KEY, id);
  } catch {
    /* private mode */
  }
}

export function DemoDashboard() {
  const { t, lang, config } = useApp();
  const [basket, setBasket] = useState<string | null>(() => localStorage.getItem(FOLLOW_KEY));
  const [other, setOther] = useState('');
  const [reset, setReset] = useState<{ ok: boolean; text: string } | null>(null);
  const [resetting, setResetting] = useState(false);
  const doReset = async () => {
    setResetting(true);
    setReset(null);
    try {
      const r = await api.reset();
      // The server forgot this browser's baskets: stop following the one on screen.
      sessionStorage.clear();
      localStorage.removeItem(FOLLOW_KEY);
      setBasket(null);
      const done = r.scope === 'all' ? t('demoResetAllDone') : r.baskets ? t('demoResetMineDone', { n: r.baskets }) : t('demoResetMineNone');
      const failed = r.partners.startsWith('failed') ? r.partners.replace(/^failed:\s*/, '') : '';
      setReset(failed ? { ok: false, text: `${done} ${t('demoResetPartners', { msg: failed })}` } : { ok: true, text: done });
    } catch (e) {
      setReset({ ok: false, text: t('demoResetFailed', { msg: (e as Error).message }) });
    } finally {
      setResetting(false);
    }
  };
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === FOLLOW_KEY) setBasket(e.newValue);
    };
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }, []);
  useEffect(() => {
    document.title = t('dashTitle');
  }, [t]);
  const p = config?.partners ?? {};
  const consoles: [string, string | undefined][] = [['SwissPass', p.swisspass], ['Stripe', p.stripe], ['SBB SMAPI', p.smapi], ['mybuxi', p.ondemand], [t('demoMybuxiPortal'), p.mybuxiPortal ? `${p.mybuxiPortal}${basket ? `?basket=${encodeURIComponent(basket)}` : ''}` : undefined], [t('demoInbox'), p.mail]];
  return (
    <div className="dash">
      <header className="top">
        <div className="in">
          <a href="/" className="brand">
            <span className="word"><b>P</b>laza</span>
            <span className="small subtle">{t('dashTitle')}</span>
          </a>
          <nav>
            <a href="/" target="plaza-shop">{t('dashShop')}</a>
            <a href={pathsHref(PATHS_URL, lang)} target="plaza-paths">{t('dashPaths')}</a>
            <a href={ADMIN_URL} target="plaza-admin">{t('dashAdmin')}</a>
          </nav>
        </div>
      </header>
      <div className="dash-grid">
        <main className="dash-main">
          <p className="muted" style={{ margin: 0 }}>{t('dashSub')}</p>

          <section className="card card-pad">
            <h2>{t('demoTitle')}</h2>
            <p style={{ margin: 0 }}>{t('demoReal')}</p>
            <p style={{ margin: 0 }}>{t('demoMock')}</p>
          </section>

          <section className="card card-pad">
            <h2>{t('dashTry')}</h2>
            <ol className="dash-steps">
              <li><a href={pathsHref(PATHS_URL, lang)} target="plaza-paths">{t('dashPaths')}</a> · {t('dashTryPaths')}</li>
              <li><a href="/ride/gotthard" target="plaza-shop">{t('dashShop')}</a> · {t('dashTryRide')}</li>
              <li><a href={`${ADMIN_URL}#/demo`} target="plaza-admin">{t('dashAdmin')}</a> · {t('dashTryAdmin')}</li>
            </ol>
          </section>

          <section className="card card-pad">
            <h2>{t('demoConsoles')}</h2>
            <div className="row">
              {consoles.filter(([, u]) => u).map(([n, u]) => (
                <a key={n} href={u} target="_blank" rel="noreferrer">{n}</a>
              ))}
              <a href={`${ADMIN_URL}#/demo`} target="plaza-admin">{t('dashAdminTools')}</a>
            </div>
          </section>

          <section className="card card-pad">
            <h2>{t('demoReset')}</h2>
            <span className="small muted">{config?.publicDemo ? t('demoResetMine') : t('demoResetAll')}</span>
            <div className="row">
              <button type="button" className="cta2" disabled={resetting} onClick={() => void doReset()}>
                {t('demoReset')}
              </button>
            </div>
            {reset && (
              <p role="status" className={`notice ${reset.ok ? 'ok' : 'warn'}`} style={{ margin: 0 }}>
                {reset.text}
              </p>
            )}
          </section>
        </main>

        <aside className="dash-live" aria-label={t('dashLive')}>
          <div className="dash-follow">
            <span className="small muted">{basket ? t('dashFollowing') : t('dashFollowNone')}</span>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const id = other.trim();
                if (!id) return;
                followBasket(id);
                setBasket(id);
                setOther('');
              }}
            >
              <input aria-label={t('dashFollowOther')} placeholder={t('dashFollowOther')} value={other} onChange={(e) => setOther(e.target.value)} />
              <button type="submit" className="cta2 cta-s">{t('dashFollow')}</button>
            </form>
          </div>
          {/* No basket, no panel: a panel for every basket would show other visitors' baskets (the hosted demo refuses it). */}
          {basket && <DemoPanel key={basket} basket={basket} />}
        </aside>
      </div>
    </div>
  );
}
