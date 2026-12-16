import { useEffect, useState } from 'react';
import { api, post } from '../api.js';
import { useI18n, LANGS, type Lang } from '../i18n.js';
import type { Me } from '../types.js';
import { Wordmark } from '../kit/Shell.js';
import { Field } from '../kit/Kit.js';

interface Demo { email: string; name: string; role: string; operator: string | null; password: string }

export function Login({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const { t, lang, setLang } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<Demo[]>([]);
  useEffect(() => { api<Demo[]>('/demo-accounts').then(setDemo, () => setDemo([])); }, []);
  const submit = async (e?: React.FormEvent, creds?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSignedIn(await post<Me>('/login', creds ?? { email, password }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <form className="box" onSubmit={submit}>
        <div className="row">
          <Wordmark />
          <span className="grow" />
          <select className="in" aria-label={t('top.lang')} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGS.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
          </select>
        </div>
        <h1>{t('login.title')}</h1>
        <Field label={t('login.email')}><input className="in" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label={t('login.password')}><input className="in" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <div className="err" role="alert">{error}</div>}
        <button className="btn primary" type="submit" disabled={busy}>{t('login.submit')}</button>
        <div className="subtle">{t('login.customers')}</div>
        {demo.length > 0 && (
          <div className="demo">
            <span className="subtle">{t('login.demo')}</span>
            {demo.map((d) => (
              <button type="button" key={d.email} onClick={() => { setEmail(d.email); setPassword(d.password); void submit(undefined, d); }}>
                <span><b>{d.name}</b><br /><span className="subtle">{d.email}</span></span>
                <span className="subtle">{t(`role.${d.role}`)}{d.operator ? ` · ${d.operator}` : ''}</span>
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
