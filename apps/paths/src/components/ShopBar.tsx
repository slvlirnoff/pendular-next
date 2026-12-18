import { useEffect, useState } from 'react';
import { CONFIG } from '../config.js';
import { useI18n, type Lang } from '../i18n/index.js';

/** The languages in the shop's own order (apps/plaza/src/i18n.ts LANGS). */
const SHOP_LANGS: Lang[] = ['en', 'de', 'fr', 'it'];

/** The customer signed in to the shop, as its /api/me says (null: nobody, or the shop is not reachable). */
function useCustomer(shop: string): { firstName: string } | null {
  const [customer, setCustomer] = useState<{ firstName: string } | null>(null);
  useEffect(() => {
    if (!shop) return;
    let live = true;
    fetch(`${shop}/api/me`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((x: { customer?: { firstName?: string } | null } | null) => live && setCustomer(x?.customer?.firstName ? { firstName: x.customer.firstName } : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [shop]);
  return customer;
}

/**
 * The shop's own header on top of Paths (Plaza, VITE_PATHS_PLAZA_URL), drawn as the shop draws
 * it (apps/plaza `.top`: same height, width, name, tagline, links, account button and language),
 * with "Plan" the page shown, so that going from one to the other moves nothing. The language
 * picker here is Paths' own: the shop's pages open in the language chosen.
 */
export function ShopBar({ onLang }: { onLang: (l: Lang) => void }) {
  const { t, lang } = useI18n();
  const shop = CONFIG.shopUrl;
  const customer = useCustomer(shop);
  if (!shop) return null;
  const page = (path: string) => `${shop}${path}?lang=${lang}`;
  // Signing in comes back here when the shop is on this site; else to the shop's account page.
  const sameSite = new URL(shop, location.href).origin === location.origin;
  const back = sameSite ? location.pathname + location.search + location.hash : '/me';
  const signIn = `${shop}/api/auth/login?${new URLSearchParams({ returnTo: back, lang })}`;
  return (
    <header className="shop-bar">
      <div className="in">
        <a className="shop-brand" href={page('/')}>
          <span className="word">
            <b>P</b>laza
          </span>
          <span className="tagline">{t('p.shop.tagline')}</span>
        </a>
        <nav aria-label="Plaza">
          <a href={location.pathname} className="on" aria-current="page" onClick={(e) => e.preventDefault()}>
            {t('p.shop.plan')}
          </a>
          <a href={page('/')}>{t('p.shop.shuttles')}</a>
          {customer ? (
            <a className="me" href={page('/me')}>
              <span className="avatar" aria-hidden="true">
                {customer.firstName.slice(0, 1).toUpperCase()}
              </span>
              <span>{t('p.shop.me')}</span>
            </a>
          ) : (
            <a className="me" href={signIn} aria-label={t('p.shop.signIn')}>
              <span className="avatar out" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21a8 8 0 0 1 16 0" />
                </svg>
              </span>
              <span>{t('p.shop.signIn')}</span>
            </a>
          )}
          <label className="shop-langs">
            <span className="sr-only">{t('nav.lang')}</span>
            <select value={lang} onChange={(e) => onLang(e.target.value as Lang)}>
              {SHOP_LANGS.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </nav>
      </div>
    </header>
  );
}
