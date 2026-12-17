import { CONFIG } from '../config.js';
import { useI18n } from '../i18n/index.js';

/**
 * The shop's own bar on top of Paths (Plaza, VITE_PATHS_PLAZA_URL): its name and its pages, as
 * in the shop's header, with "Plan a trip" the page shown. Paths keeps its own language picker:
 * the shop's pages open in the language chosen here.
 */
export function ShopBar() {
  const { t, lang } = useI18n();
  const shop = CONFIG.shopUrl;
  if (!shop) return null;
  const page = (path: string) => `${shop}${path}?lang=${lang}`;
  return (
    <header className="shop-bar">
      <a className="shop-brand" href={page('/')}>
        <b>P</b>laza
      </a>
      <nav aria-label="Plaza">
        <a href={location.pathname} aria-current="page" onClick={(e) => e.preventDefault()}>
          {t('p.shop.plan')}
        </a>
        <a href={page('/')}>{t('p.shop.shuttles')}</a>
        <a href={page('/me')}>{t('p.shop.me')}</a>
      </nav>
    </header>
  );
}
