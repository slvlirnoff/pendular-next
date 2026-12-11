import type { ReactNode } from 'react';
import type { Lang } from '@pareto/parking';
import { useApi, type Loaded } from '../api.js';
import { LANGS, useI18n } from '../i18n.js';
import { errorSentence, PlainApiError } from '../errors.js';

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
  const { t, lang } = useI18n();
  if (res.state === 'loading') return <p className="pd-k">{t('c.loading')}</p>;
  // A call error is written again in the page's current language (it may have changed since).
  if (res.state === 'error') return <p className="pd-error">{t('c.error', { message: res.error instanceof PlainApiError ? errorSentence(res.error, lang) : res.error.message })}</p>;
  return <>{children(res.data)}</>;
}

/**
 * The head of a screen: its title, an optional line under it and the screen's own buttons on the
 * right (layout review: `crumb` is the way back above the title, `status` a chip after it). The screen id (A1…) is not printed (N0): it stays as `data-screen` for tests and scripts.
 */
export function ScreenHead({ id, title, sub, owner, actions, crumb, status }: { id?: string; title: ReactNode; sub?: ReactNode; owner?: string; actions?: ReactNode; crumb?: ReactNode; status?: ReactNode }) {
  const { t } = useI18n();
  return (
    <header className="pd-screenhead" data-screen={id}>
      <div className="pd-screenhead-text">
        {crumb}
        <div className="pd-screenhead-title">
          <h1>{title}</h1>
          {status ? <span className="pd-screenhead-status">{status}</span> : null}
        </div>
        {sub ? <span className="pd-k">{sub}</span> : null}
        {owner ? <span className="pd-guess">{t('c.todo', { owner })}</span> : null}
      </div>
      {actions ? <div className="pd-screenhead-actions">{actions}</div> : null}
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

/**
 * The desk opened this person's app from their page ("Open their app", `?deskView=1`): say whose
 * app it is and that nothing can be changed here (api.tsx refuses every write).
 */
export function DeskViewBanner({ name }: { name?: string }) {
  const { deskView } = useApi();
  const { t } = useI18n();
  if (!deskView) return null;
  return (
    <div className="pd-mock-banner pd-deskview-banner" role="status" data-testid="desk-view-banner">
      {t('c.deskView.banner', { name: name ?? '…' })}
    </div>
  );
}
