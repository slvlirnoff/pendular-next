/** Page shell: sidebar with the wordmark and screens, top bar with scope, language and sign-out. */
import type { ReactNode } from 'react';
import { useI18n, LANGS, type Lang } from '../i18n.js';
import type { Me } from '../types.js';
import { href } from '../router.js';
import { Badge } from './Kit.js';

const ICONS: Record<string, string> = {
  overview: 'M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z',
  baskets: 'M3 6h18l-2 12H5zM8 6l2-3M16 6l-2-3',
  orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  customers: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  rides: 'M5 16V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8M5 12h14M7 19a1.5 1.5 0 1 0 0-.1M17 19a1.5 1.5 0 1 0 0-.1',
  events: 'M4 6h16M4 12h16M4 18h10',
  reports: 'M5 20V10M12 20V4M19 20v-7',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12h2M3 12h2M12 3v2M12 19v2M17 7l1.5-1.5M5.5 18.5 7 17M17 17l1.5 1.5M5.5 5.5 7 7',
};

export function Wordmark() {
  const { t } = useI18n();
  return <span className="wm"><b>P</b>laza<small>{t('app.admin')}</small></span>;
}

export function Shell({ me, current, onSignOut, children }: { me: Me; current: string; onSignOut: () => void; children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  const screens = ['overview', 'baskets', 'orders', 'customers', 'rides', 'events', 'reports', ...(me.role === 'admin' ? ['settings'] : [])];
  return (
    <div className="shell">
      <aside className="side">
        <a href={href('overview')} aria-label="Plaza Admin"><Wordmark /></a>
        <nav>
          {screens.map((s) => (
            <a key={s} href={href(s)} aria-current={current === s ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[s]} /></svg>
              {t(`nav.${s}`)}
            </a>
          ))}
        </nav>
        <div className="foot subtle">A PathWorks Tech demo</div>
      </aside>
      <div className="main">
        <div className="top">
          {me.operator && <Badge tone="info">{t('top.operatorScope', { operator: me.operator })}</Badge>}
          <span className="grow" />
          <select className="in" aria-label={t('top.lang')} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGS.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
          </select>
          <span className="subtle">{t('top.signedInAs')} <b>{me.name}</b> · {t(`role.${me.role}`)}</span>
          <button className="btn s" onClick={onSignOut}>{t('top.signOut')}</button>
        </div>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
