import { useState } from 'react';
import { useApi, post, put, del } from '../api.js';
import { useI18n } from '../i18n.js';
import { dateTime } from '../format.js';
import type { Me } from '../types.js';
import { Card, ErrorBox, Field, Loading, Notice, Panel, ScreenHead, Badge } from '../kit/Kit.js';
import { DataTable } from '../kit/Table.js';

interface Staff { id: string; email: string; name: string; role: string; operator: string | null; created_at: string }
interface Faults { connected: boolean; faults: { name: string; kind: 'boolean' | 'number'; value: boolean | number }[] }
interface Audit { id: number; staff_name: string | null; action: string; target: string | null; detail: Record<string, unknown>; ts: string }

export function Settings({ me }: { me: Me }) {
  const { t } = useI18n();
  const staff = useApi<Staff[]>('/settings/staff');
  const faults = useApi<Faults>('/settings/faults');
  const audit = useApi<Audit[]>('/settings/audit');
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const setFault = async (name: string, value: boolean | number) => {
    const r = await put<{ pushed: string }>('/settings/faults', { [name]: value });
    setNote(t('st.pushed', { pushed: r.pushed }));
    faults.reload();
    audit.reload();
  };
  return (
    <>
      <ScreenHead title={t('nav.settings')} />
      {note && <Notice>{note}</Notice>}
      <Card title={t('st.staff')} count={staff.data?.length} flush actions={<button className="btn s" onClick={() => setAdding(true)}>{t('st.addStaff')}</button>}>
        {staff.error && <ErrorBox error={staff.error} />}
        <DataTable
          rows={staff.data ?? []}
          rowKey={(s) => s.id}
          cols={[
            { key: 'n', label: t('col.name'), render: (s) => <>{s.name}<br /><span className="subtle">{s.email}</span></> },
            { key: 'r', label: t('col.role'), render: (s) => <Badge tone={s.role === 'admin' ? 'info' : ''}>{t(`role.${s.role}`)}{s.operator ? ` · ${s.operator}` : ''}</Badge> },
            { key: 'c', label: t('col.created'), render: (s) => <span className="num">{dateTime(s.created_at)}</span> },
            { key: 'x', label: '', render: (s) => (s.id !== me.id ? <button className="btn s" onClick={async () => { if (confirm(t('st.removeConfirm', { name: s.name }))) { await del(`/settings/staff/${s.id}`); staff.reload(); } }}>{t('st.remove')}</button> : null) },
          ]}
        />
      </Card>
      <Card title={t('st.faults')}>
        <span className="muted">{t('st.faultsNote')}</span>
        {faults.data && !faults.data.connected && <Notice>{t('st.notConnected')}</Notice>}
        {!faults.data ? <Loading /> : faults.data.faults.map((fl) => (
          <label key={fl.name} className="row">
            {fl.kind === 'boolean'
              ? <input type="checkbox" checked={!!fl.value} onChange={(e) => void setFault(fl.name, e.target.checked)} />
              : <input className="in" type="number" min={0} max={120} defaultValue={Number(fl.value)} onBlur={(e) => void setFault(fl.name, Number(e.target.value))} />}
            {t(`st.fault.${fl.name}`)}
          </label>
        ))}
      </Card>
      <Card title={t('st.audit')} flush>
        {!audit.data ? <Loading /> : (
          <DataTable
            rows={audit.data}
            rowKey={(a) => String(a.id)}
            cols={[
              { key: 'ts', label: t('col.time'), render: (a) => <span className="num">{dateTime(a.ts)}</span> },
              { key: 's', label: t('st.staff'), render: (a) => a.staff_name ?? '–' },
              { key: 'a', label: t('col.type'), render: (a) => t(`audit.${a.action}`) },
              { key: 't', label: t('col.id'), render: (a) => <span className="subtle">{a.target}</span> },
            ]}
          />
        )}
      </Card>
      {adding && <AddStaff onClose={() => setAdding(false)} onDone={() => { setAdding(false); staff.reload(); audit.reload(); }} />}
    </>
  );
}

function AddStaff({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [v, setV] = useState({ name: '', email: '', role: 'support', operator: 'mybuxi', password: '' });
  const [err, setErr] = useState('');
  const submit = async () => {
    try {
      await post('/settings/staff', v);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Panel title={t('st.addStaff')} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('c.cancel')}</button><button className="btn primary" onClick={() => void submit()}>{t('c.save')}</button></>}>
      <Field label={t('col.name')}><input className="in" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label={t('col.email')}><input className="in" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
      <Field label={t('col.role')}>
        <select className="in" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>
          {['admin', 'support', 'operator'].map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
        </select>
      </Field>
      {v.role === 'operator' && (
        <Field label={t('st.operator')}>
          <select className="in" value={v.operator} onChange={(e) => setV({ ...v, operator: e.target.value })}>
            {['SBB', 'mybuxi'].map((o) => <option key={o}>{o}</option>)}
          </select>
        </Field>
      )}
      <Field label={t('st.password')}><input className="in" type="password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
      {err && <div className="err" role="alert">{err}</div>}
    </Panel>
  );
}
