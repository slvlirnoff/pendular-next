/**
 * S1 (14 Dec 2026, demo companies review): the sign-in page in front of both apps. A work e-mail
 * (demo: no password), a simulated company sign-in (domain, redirect, account chooser) or a demo
 * company's card opens the right app as the right person. Desk users land in the desk, employees in
 * the employee app; the company travels in the link and each app keeps it.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { appUrl, LangSwitch, rememberCompany, Show, trackDemo, useApi, useI18n, useRoute, Wordmark, type T } from '@pareto/parking-ui';
import type { DemoAccount, DemoCompany, SignInResult } from '@pareto/parking/contract';

type Step = { kind: 'start' } | { kind: 'sso' } | { kind: 'redirect'; company: DemoCompany } | { kind: 'choose'; company: DemoCompany };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The company a work e-mail or a bare domain belongs to (its own domain or a sub-domain of it). */
export function companyForDomain(companies: DemoCompany[], input: string): DemoCompany | null {
  const d = input.trim().toLowerCase().split('@').pop()!.replace(/^www\./, '');
  if (!d) return null;
  return companies.find((c) => c.domain && (d === c.domain || d.endsWith(`.${c.domain}`))) ?? null;
}

const accountLabel = (a: DemoAccount, t: T) => (a.kind === 'desk' && a.role ? cap(t(`d.role.${a.role}`)) : a.persona ? cap(t(`d.login.persona.${a.persona}`)) : (a.department ?? ''));

const moduleLabel = (m: string, t: T) => (m === 'parking' ? t('d.login.modParking') : t(`d.mod.${m}`));

export function SignIn() {
  const { t } = useI18n();
  const { client } = useApi();
  const companies = useRoute('GET /api/demo/companies', {});
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [email, setEmail] = useState('');
  const [domain, setDomain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The simulated company sign-in "redirects" for a moment before its account chooser.
  useEffect(() => {
    if (step.kind !== 'redirect') return;
    const id = setTimeout(() => setStep({ kind: 'choose', company: step.company }), 900);
    return () => clearTimeout(id);
  }, [step]);

  const go = (r: SignInResult, via: 'card' | 'email' | 'sso') => {
    // Usage statistics: which demo company and which role or persona (never the person or the e-mail).
    const list = companies.state === 'ok' ? companies.data.companies : [];
    const account = list.find((c) => c.id === r.companyId)?.accounts.find((a) => a.id === r.user);
    trackDemo('sign_in', { company: r.companyId, as: account?.kind === 'desk' ? (account.role ?? 'desk') : (account?.persona ?? r.kind), via });
    rememberCompany(r.companyId);
    location.href = appUrl(r.kind, r.user, r.companyId);
  };

  const signIn = async (address: string, method: 'email' | 'sso', via: 'card' | 'email' | 'sso' = method) => {
    setBusy(true);
    setError(null);
    try {
      go(await client.call('POST /api/demo/sign-in', { body: { email: address, method } }), via);
    } catch (e) {
      setError((e as { status?: number }).status === 404 ? t('d.login.unknownEmail') : (e as Error).message);
      setBusy(false);
    }
  };

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    if (email.trim()) void signIn(email, 'email');
  };

  const submitSso = (e: FormEvent, list: DemoCompany[]) => {
    e.preventDefault();
    const c = companyForDomain(list, domain);
    if (!c) return setError(t('d.login.ssoUnknown'));
    if (!c.open) return setError(t('d.login.notHere'));
    setError(null);
    setStep({ kind: 'redirect', company: c });
  };

  const back = () => {
    setError(null);
    setStep({ kind: 'start' });
  };

  return (
    <div className="si" data-screen="login">
      <header className="si-top">
        <Wordmark />
        <LangSwitch />
      </header>
      <Show res={companies}>
        {({ companies: list }) => (
          <div className="si-grid">
            <section className="pd-card si-form" aria-labelledby="si-title">
              {step.kind === 'start' ? (
                <form className="pd-stack" onSubmit={submitEmail}>
                  <h1 id="si-title">{t('d.login.title')}</h1>
                  <label className="pd-stack">
                    <span className="pd-k">{t('d.login.email')}</span>
                    <input className="pd-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="si-email" />
                  </label>
                  {error ? <p className="si-error" role="alert">{error}</p> : null}
                  <button type="submit" className="pd-btn pri si-wide" disabled={busy || !email.trim()}>
                    {t('d.login.continue')}
                  </button>
                  <div className="si-or">{t('d.login.or')}</div>
                  <button
                    type="button"
                    className="pd-btn si-wide"
                    onClick={() => {
                      setError(null);
                      setDomain(email);
                      setStep({ kind: 'sso' });
                    }}
                    data-testid="si-sso"
                  >
                    {t('d.login.sso')}
                  </button>
                  <p className="pd-k">{t('d.login.demoNote')}</p>
                </form>
              ) : step.kind === 'sso' ? (
                <form className="pd-stack" onSubmit={(e) => submitSso(e, list)}>
                  <h1 id="si-title">{t('d.login.ssoTitle')}</h1>
                  <label className="pd-stack">
                    <span className="pd-k">{t('d.login.ssoEmail')}</span>
                    <input className="pd-input" value={domain} onChange={(e) => setDomain(e.target.value)} autoFocus data-testid="si-domain" />
                  </label>
                  {error ? <p className="si-error" role="alert">{error}</p> : null}
                  <button type="submit" className="pd-btn pri si-wide" disabled={!domain.trim()}>
                    {t('d.login.continue')}
                  </button>
                  <button type="button" className="pd-linkbtn" onClick={back}>
                    {t('d.login.back')}
                  </button>
                </form>
              ) : step.kind === 'redirect' ? (
                <div className="pd-stack si-redirect" role="status">
                  <h1 id="si-title">{t('d.login.ssoTitle')}</h1>
                  <div className="si-spinner" aria-hidden="true" />
                  <p>{t('d.login.redirect', { company: step.company.name })}</p>
                </div>
              ) : (
                <div className="si-idp" data-testid="si-idp">
                  <div className="si-idp-head">
                    <b>{step.company.name}</b>
                    <span className="pd-k">{t('d.login.ssoTitle')}</span>
                  </div>
                  <h1 id="si-title">{t('d.login.choose')}</h1>
                  <ul className="si-accounts">
                    {step.company.accounts.map((a) => (
                      <li key={a.id}>
                        <button type="button" className="si-account" disabled={busy} onClick={() => void signIn(a.email, 'sso')}>
                          <span className="si-avatar" aria-hidden="true">
                            {a.name
                              .split(' ')
                              .map((w) => w[0])
                              .slice(0, 2)
                              .join('')}
                          </span>
                          <span className="si-account-text">
                            <b>{a.name}</b>
                            <span className="pd-k">
                              {a.email} · {accountLabel(a, t)}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {error ? <p className="si-error" role="alert">{error}</p> : null}
                  <button
                    type="button"
                    className="pd-linkbtn"
                    onClick={() => {
                      setError(null);
                      setStep({ kind: 'sso' });
                    }}
                  >
                    {t('d.login.another')}
                  </button>
                </div>
              )}
            </section>
            <section className="si-demos" aria-labelledby="si-demos">
              <h2 id="si-demos">{t('d.login.demos')}</h2>
              {list.map((c) => (
                <DemoCard key={c.id} company={c} busy={busy} onPick={(a) => void signIn(a.email, 'email', 'card')} />
              ))}
            </section>
          </div>
        )}
      </Show>
    </div>
  );
}

function DemoCard({ company: c, busy, onPick }: { company: DemoCompany; busy: boolean; onPick(a: DemoAccount): void }) {
  const { t } = useI18n();
  const desk = c.accounts.filter((a) => a.kind === 'desk');
  const people = c.accounts.filter((a) => a.kind === 'employee');
  const about = t(`d.login.about.${c.id}`);
  return (
    <article className={`pd-card si-demo${c.open ? '' : ' off'}`} data-testid={`si-demo-${c.id}`}>
      <div className="si-demo-head">
        <b>{c.blank ? t('d.login.blankName') : c.name}</b>
        {c.open ? null : <span className="pd-chip">{t('d.login.notHere')}</span>}
      </div>
      {c.blank ? null : <div className="pd-k">{t('d.login.size', { n: c.staff.toLocaleString('de-CH'), s: c.sites })}</div>}
      {about !== `d.login.about.${c.id}` ? <p className="si-about">{about}</p> : null}
      {c.modules.length ? (
        <div className="si-tags">
          {c.modules.map((m) => (
            <span key={m} className="si-tag">
              {moduleLabel(m, t)}
            </span>
          ))}
        </div>
      ) : null}
      {desk.length ? (
        <div className="si-chips">
          <span className="pd-k">{t('c.desk')}</span>
          {desk.map((a) => (
            <button key={a.id} type="button" className="pd-btn pd-btn-s" disabled={busy} title={`${a.name} · ${a.email}`} onClick={() => onPick(a)}>
              {accountLabel(a, t)}
            </button>
          ))}
        </div>
      ) : null}
      {people.length ? (
        <div className="si-chips">
          <span className="pd-k">{t('d.login.employees')}</span>
          {people.map((a) => (
            <button key={a.id} type="button" className="pd-btn pd-btn-s" disabled={busy} title={a.email} onClick={() => onPick(a)}>
              {a.name.split(' ')[0]} · {accountLabel(a, t)}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}
