/**
 * Production sign-in (split of 14 Dec 2026): the company sign-in (Infomaniak for PathWorks Tech) and,
 * when the server allows it, e-mail and password. One e-mail field first (14 Dec): an address of a company
 * sign-in domain (`signIn.ssoDomains`) goes straight to the company sign-in; any other asks for the password. `#set-password?token=` sets a password from a one-time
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
  /** E-mail first: the password field shows once the address is not one of the company sign-in. */
  const [askPassword, setAskPassword] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  const sso = mode.signIn?.sso;
  const ssoDomains = mode.signIn?.ssoDomains ?? [];
  const passwordOn = mode.signIn?.password !== false;
  const ssoStart = (hint?: string) => `/api/auth/sso/start?${new URLSearchParams({ ...(app ? { app } : {}), ...(hint ? { login_hint: hint } : {}) }).toString()}`;
  const domainOf = (a: string) => a.trim().toLowerCase().split('@')[1] ?? '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token && !askPassword) {
      const address = email.trim();
      if (sso && ssoDomains.includes(domainOf(address))) {
        setRedirecting(true);
        location.href = ssoStart(address);
        return;
      }
      if (passwordOn) return setAskPassword(true);
      return setError(t('d.login.ssoUnknown'));
    }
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

  // Without the domains the server knows, the company sign-in keeps its own button.
  const ssoButton = sso && !ssoDomains.length;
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
              {ssoButton ? (
                <a className="pd-btn pri si-wide" href={ssoStart()} data-testid="si-sso">
                  {t('d.login.ssoWith', { name: sso })}
                </a>
              ) : null}
              {ssoButton && passwordOn ? <div className="si-or">{t('d.login.or')}</div> : null}
              {passwordOn || ssoDomains.length ? (
                <form className="pd-stack" onSubmit={submit}>
                  <label className="pd-stack">
                    <span className="pd-k">{t('d.login.email')}</span>
                    <input
                      className="pd-input"
                      type="email"
                      autoComplete="username"
                      autoFocus
                      value={email}
                      readOnly={askPassword}
                      onChange={(e) => setEmail(e.target.value)}
                      data-testid="si-email"
                    />
                  </label>
                  {askPassword ? (
                    <label className="pd-stack">
                      <span className="pd-k">{t('d.login.password')}</span>
                      <input className="pd-input" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} data-testid="si-password" />
                    </label>
                  ) : null}
                  {redirecting && sso ? <p className="pd-k">{t('d.login.redirect', { company: sso })}</p> : null}
                  {error ? <p className="si-error" role="alert">{error}</p> : null}
                  <button type="submit" className={ssoButton ? 'pd-btn si-wide' : 'pd-btn pri si-wide'} disabled={busy || redirecting || !email.trim() || (askPassword && !password)}>
                    {t('d.login.continue')}
                  </button>
                  {askPassword ? (
                    <button
                      type="button"
                      className="pd-btn ghost si-wide"
                      onClick={() => {
                        setAskPassword(false);
                        setPassword('');
                        setError(null);
                      }}
                    >
                      {t('d.login.another')}
                    </button>
                  ) : null}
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
