import type { ReactNode } from 'react';
import type { Lang } from '@pareto/parking';
import { useApi, type Loaded } from '../api.js';
import { LANGS, useI18n } from '../i18n.js';

export function Wordmark({ size = 18 }: { size?: number }) {
  return (
    <span className="pd-wm" style={{ fontSize: size }}>
      <b>P</b>endular
    </span>
  );
}

export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <span className="pd-seg" role="group" aria-label={t('c.lang')}>
      {LANGS.map((l: Lang) => (
        <button key={l} type="button" aria-pressed={l === lang} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

/** Shows loading, an error, or the data. */
export function Show<T>({ res, children }: { res: Loaded<T>; children: (data: T) => ReactNode }) {
  const { t } = useI18n();
  if (res.state === 'loading') return <p className="pd-k">{t('c.loading')}</p>;
  if (res.state === 'error') return <p className="pd-error">{t('c.error', { message: res.error.message })}</p>;
  return <>{children(res.data)}</>;
}

/** The head of a screen: its id (A1…), title, a line under it, and who builds it next. */
export function ScreenHead({ id, title, sub, owner }: { id: string; title: string; sub?: string; owner?: string }) {
  const { t } = useI18n();
  return (
    <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="pd-k">
        {id}
        {owner ? <> · <span className="pd-guess">{t('c.todo', { owner })}</span></> : null}
      </span>
      <h1>{title}</h1>
      {sub ? <span className="pd-k">{sub}</span> : null}
    </header>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="pd-card pd-stat">
      <div className="pd-k">{label}</div>
      <div className="v">{value}</div>
      {sub ? <div className="pd-k">{sub}</div> : null}
    </div>
  );
}

/**
 * Mock mode (?mock=1) says so at the top of every page (R4, C-04): the figures come from the
 * browser's copy of the demo data and can differ from the API the live demo runs on.
 */
export function MockBanner() {
  const { mock } = useApi();
  const { t } = useI18n();
  if (!mock) return null;
  return (
    <div className="pd-mock-banner" role="status">
      {t('c.mock.banner')}
    </div>
  );
}
