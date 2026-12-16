/**
 * The admin's demo tools (#/demo), outside the admin's own screens: the demo staff accounts (one click
 * signs in), the partner fault switches and the full reset (admin role). The shop's demo dashboard (/demo) links here;
 * the admin's login and screens show none of it.
 */
import { useEffect, useState } from 'react';
import { api, post, put, useApi } from '../api.js';
import { useI18n, LANGS, type Lang } from '../i18n.js';
import type { Me } from '../types.js';
import { Wordmark } from '../kit/Shell.js';
import { Card, Loading, Notice } from '../kit/Kit.js';

/** The shop, for its demo dashboard (/demo). */
const SHOP_URL: string = import.meta.env.VITE_PLAZA_SHOP_URL ?? 'http://localhost:5180/';

interface Account { email: string; name: string; role: string; operator: string | null; password: string }
interface Faults { connected: boolean; faults: { name: string; kind: 'boolean' | 'number'; value: boolean | number }[] }

export function DemoTools({ me, onSignedIn, onSignOut }: { me: Me | null; onSignedIn: (me: Me) => void; onSignOut: () => void }) {
  const { t, lang, setLang } = useI18n();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Account[]>('/demo-accounts').then(setAccounts, () => setAccounts([])); }, []);
  const signIn = async (a: Account) => {
    setError('');
    try {
      if (me) await post('/logout').catch(() => undefined);
      onSignedIn(await post<Me>('/login', { email: a.email, password: a.password }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="demo-tools">
      <div className="row">
        <Wordmark />
        <span className="grow" />
        <a href={`${SHOP_URL}demo`}>{t('demo.dashboard')}</a>
        <a href="#/overview">{t('demo.open')}</a>
        <select className="in" aria-label={t('top.lang')} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          {LANGS.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
        </select>
      </div>
      <h1>{t('demo.title')}</h1>
      <Card title={t('demo.accounts')}>
        <span className="muted">{me ? t('demo.signedInAs', { name: me.name }) : t('demo.accountsNote')}</span>
        {error && <div className="err" role="alert">{error}</div>}
        {!accounts ? <Loading /> : accounts.length === 0 ? <Notice>{t('demo.off')}</Notice> : (
          <div className="accounts">
            {accounts.map((a) => (
              <button type="button" key={a.email} aria-current={me?.email === a.email || undefined} onClick={() => void signIn(a)}>
                <span><b>{a.name}</b><br /><span className="subtle">{a.email} · {a.password}</span></span>
                <span className="subtle">{t(`role.${a.role}`)}{a.operator ? ` · ${a.operator}` : ''}</span>
              </button>
            ))}
          </div>
        )}
        {me && <div><button className="btn s" onClick={onSignOut}>{t('top.signOut')}</button></div>}
      </Card>
      <Card title={t('st.faults')}>
        <span className="muted">{t('st.faultsNote')}</span>
        {me?.role === 'admin' ? <FaultSwitches /> : <Notice>{t('demo.faultsAdmin')}</Notice>}
      </Card>
      <Card title={t('demo.reset')}>
        <span className="muted">{t('demo.resetNote')}</span>
        {me?.role === 'admin' ? <FullReset /> : <Notice>{t('demo.resetAdmin')}</Notice>}
      </Card>
    </div>
  );
}

function FaultSwitches() {
  const { t } = useI18n();
  const faults = useApi<Faults>('/settings/faults');
  const [note, setNote] = useState('');
  const setFault = async (name: string, value: boolean | number) => {
    const r = await put<{ pushed: string }>('/settings/faults', { [name]: value });
    setNote(t('st.pushed', { pushed: r.pushed }));
    faults.reload();
  };
  return (
    <>
      {note && <Notice>{note}</Notice>}
      {faults.data && !faults.data.connected && <Notice>{t('st.notConnected')}</Notice>}
      {!faults.data ? <Loading /> : faults.data.faults.map((fl) => (
        <label key={fl.name} className="row">
          {fl.kind === 'boolean'
            ? <input type="checkbox" checked={!!fl.value} onChange={(e) => void setFault(fl.name, e.target.checked)} />
            : <input className="in" type="number" min={0} max={120} defaultValue={Number(fl.value)} onBlur={(e) => void setFault(fl.name, Number(e.target.value))} />}
          {t(`st.fault.${fl.name}`)}
        </label>
      ))}
    </>
  );
}

/** The whole demo afresh: every basket and order, the mocks, the test inbox; the admin's demo history seeded again. */
function FullReset() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [token, setToken] = useState('');
  const run = async () => {
    if (!token || !window.confirm(t('demo.resetConfirm'))) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await post<{ partners: string; seeded: { baskets: number; orders: number } | null }>('/demo/reset', { token });
      setToken('');
      const failed = r.partners.startsWith('failed') ? r.partners.replace(/^failed:\s*/, '') : '';
      const done = r.seeded ? t('demo.resetDoneSeeded', { orders: r.seeded.orders }) : t('demo.resetDone');
      setNote(failed ? { ok: false, text: `${done} ${t('demo.resetPartners', { msg: failed })}` } : { ok: true, text: done });
    } catch (e) {
      setNote({ ok: false, text: t('demo.resetFailed', { msg: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {note && (note.ok ? <Notice>{note.text}</Notice> : <div className="err" role="alert">{note.text}</div>)}
      <label className="field">{t('demo.resetToken')}
        <input className="in" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
      </label>
      <div><button className="btn s" type="button" disabled={busy || !token} onClick={() => void run()}>{t('demo.resetButton')}</button></div>
    </>
  );
}
