/**
 * Production sign-in (split of 14 Dec 2026): the company sign-in (Infomaniak for PathWorks Tech) and,
 * when the server allows it, e-mail and password. `#set-password?token=` sets a password from a one-time
 * link. Desk users land in the desk, employees in their app (`#login?app=me`: a desk user came from theirs).
 * No demo company, no account list.
 */
import { useState, type FormEvent } from 'react';
import { deskBase, LangSwitch, meBase, serverMode, useI18n, Wordmark } from '@pareto/parking-ui';
import { MIN_PASSWORD, type LoginResult } from '@pareto/parking/contract';

const hashParams = () => new URLSearchParams(location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : '');

async function post(path: string, body: unknown): Promise<{ status: number; body: LoginResult & { error?: string; message?: string } }> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as LoginResult & { error?: string } };
}

/** Opens the app of the signed-in account. */
function open(who: LoginResult) {
  const toMe = who.kind === 'employee' || hashParams().get('app') === 'me';
  location.href = toMe ? meBase() : `${deskBase()}#`;
  if (!toMe) location.reload();
}

export function ProdSignIn() {
  const { t } = useI18n();
  const mode = serverMode();
  const token = location.hash.startsWith('#set-password') ? hashParams().get('token') : null;
  const why = hashParams().get('error');
  const app = hashParams().get('app') === 'me' ? 'me' : null;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(why ? t(`d.login.err.${why}`) : null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (token) {
      if (password.length < MIN_PASSWORD) return setError(t('d.login.err.passwordShort', { n: MIN_PASSWORD }));
      if (password !== again) return setError(t('d.login.err.mismatch'));
    }
    setBusy(true);
    const r = token ? await post('/api/auth/set-password', { token, password }) : await post('/api/auth/login', { email, password });
    if (r.status === 200) return open(r.body);
    setBusy(false);
    setError(t(`d.login.err.${r.body.error ?? 'wrongPassword'}`));
  };

  const sso = mode.signIn?.sso;
  return (
    <div className="si" data-screen="login">
      <header className="si-top">
        <Wordmark />
        <LangSwitch />
      </header>
      <div className="si-grid si-grid-one">
        <section className="pd-card si-form" aria-labelledby="si-title">
          {token ? (
            <form className="pd-stack" onSubmit={submit}>
              <h1 id="si-title">{t('d.login.setTitle')}</h1>
              <label className="pd-stack">
                <span className="pd-k">{t('d.login.newPassword', { n: MIN_PASSWORD })}</span>
                <input className="pd-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="si-new-password" />
              </label>
              <label className="pd-stack">
                <span className="pd-k">{t('d.login.repeat')}</span>
                <input className="pd-input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
              </label>
              {error ? <p className="si-error" role="alert">{error}</p> : null}
              <button type="submit" className="pd-btn pri si-wide" disabled={busy || !password || !again}>
                {t('d.login.save')}
              </button>
            </form>
          ) : (
            <div className="pd-stack">
              <h1 id="si-title">{t('d.login.title')}</h1>
              {sso ? (
                <a className="pd-btn pri si-wide" href={`/api/auth/sso/start${app ? '?app=me' : ''}`} data-testid="si-sso">
                  {t('d.login.ssoWith', { name: sso })}
                </a>
              ) : null}
              {sso && mode.signIn?.password ? <div className="si-or">{t('d.login.or')}</div> : null}
              {mode.signIn?.password !== false ? (
                <form className="pd-stack" onSubmit={submit}>
                  <label className="pd-stack">
                    <span className="pd-k">{t('d.login.email')}</span>
                    <input className="pd-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="si-email" />
                  </label>
                  <label className="pd-stack">
                    <span className="pd-k">{t('d.login.password')}</span>
                    <input className="pd-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="si-password" />
                  </label>
                  {error ? <p className="si-error" role="alert">{error}</p> : null}
                  <button type="submit" className={sso ? 'pd-btn si-wide' : 'pd-btn pri si-wide'} disabled={busy || !email.trim() || !password}>
                    {t('d.login.continue')}
                  </button>
                </form>
              ) : error ? (
                <p className="si-error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
