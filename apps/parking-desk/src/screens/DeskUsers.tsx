/**
 * P8: desk users and their roles (M9). Layout round 2 (M2, option A): a read list; Add a user and a row's
 * Change open a side panel; Remove asks first. Others see the list only (no buttons, R2).
 */
import { useState } from 'react';
import { SettingsLock } from '../components/SettingsLock.js';
import { useConfirm } from '../components/ReasonPrompt.js';
import { DESK_ROLES, deskUsersProblems, ROLE_ACCESS } from '@pareto/parking/contract';
import type { DeskRole, DeskUser } from '@pareto/parking/types';
import { DataTable, FormActions, ListCard, Panel, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';

/** `bare`: inside Company setup (U9 step), without the screen title. */
export function DeskUsers({ bare }: { bare?: boolean } = {}) {
  const res = useRoute('GET /api/desk-users', {});
  return <Show res={res}>{(users) => <UserList saved={users} bare={bare} />}</Show>;
}

/** N4b: what a role sees and changes, in words. */
function accessWords(role: DeskRole, t: (k: string, p?: Record<string, string>) => string): string {
  const a = ROLE_ACCESS[role];
  if (role === 'mobilityManager') return t('d.dash.users.mm');
  const sees = t('d.b4.users.sees', { list: a.see.map((x) => t(`d.p8.area.${x}`)).join(', ') });
  return `${sees} · ${a.write.length ? t('d.b4.users.changes', { list: a.write.map((x) => t(`d.p8.area.${x}`)).join(', ') }) : t('d.b4.users.none')}`;
}

function UserList({ saved, bare }: { saved: DeskUser[]; bare?: boolean | undefined }) {
  const { t } = useI18n();
  const company = useCompany();
  const canWrite = useCanWrite('users');
  const confirm = useConfirm();
  const { run, error } = useAction();
  const [editing, setEditing] = useState<DeskUser | 'new' | null>(null);
  const parks = company?.carParks ?? [];
  const parkNames = (u: DeskUser) => (u.carParkIds?.length ? u.carParkIds.map((id) => parks.find((c) => c.id === id)?.name ?? id).join(', ') : t('d.p8.users.allParks'));
  const remove = async (u: DeskUser) => {
    if (!(await confirm({ title: t('d.us.removeQ', { name: u.name || u.id }), go: t('d.p8.users.remove') }))) return;
    await run('PUT /api/desk-users', { body: saved.filter((x) => x.id !== u.id) });
  };
  return (
    <>
      {bare ? null : <ScreenHead id="A12" title={t('d.p8.users.title')} sub={t('d.p8.users.sub')} />}
      {bare ? null : <SettingsLock />}
      <ListCard
        title={t('d.p8.users.title')}
        count={saved.length}
        actions={
          canWrite ? (
            <button type="button" className="pd-btn pd-btn-s" onClick={() => setEditing('new')}>
              {t('d.p8.users.add')}
            </button>
          ) : undefined
        }
      >
        {error ? <p className="pd-error pd-pad">{error}</p> : null}
        <DataTable
          rows={saved}
          rowKey={(u) => u.id}
          columns={[
            { key: 'name', head: t('d.p8.users.name'), cell: (u) => u.name || u.id, minWidth: 140 },
            { key: 'email', head: t('d.p8.users.email'), cell: (u) => u.email ?? '–', minWidth: 160 },
            {
              key: 'role',
              head: t('d.p8.users.role'),
              minWidth: 260,
              cell: (u) => (
                <div className="pd-stack pd-stack-1">
                  <span>
                    <span className="pd-pill">{t(`d.role.${u.role}`)}</span>
                  </span>
                  <span className="pd-k">{accessWords(u.role, t)}</span>
                </div>
              ),
            },
            { key: 'parks', head: t('d.p8.users.carParks'), cell: (u) => <span className={u.carParkIds?.length ? undefined : 'pd-k'}>{parkNames(u)}</span>, minWidth: 160 },
          ]}
          {...(canWrite
            ? {
                actions: (u: DeskUser) => [
                  { label: t('d.lay.change'), onClick: () => setEditing(u) },
                  { label: t('d.p8.users.remove'), danger: true, onClick: () => void remove(u) },
                ],
              }
            : {})}
        />
      </ListCard>
      {editing ? <UserForm all={saved} user={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}
    </>
  );
}

function UserForm({ all, user, onDone }: { all: DeskUser[]; user: DeskUser | null; onDone(): void }) {
  const { t } = useI18n();
  const company = useCompany();
  const { run, busy, error } = useAction();
  const parks = company?.carParks ?? [];
  const [u, setU] = useState<DeskUser>(() => {
    if (user) return { ...user };
    let n = all.length + 1;
    while (all.some((r) => r.id === `desk-user-${n}`)) n++;
    return { id: `desk-user-${n}`, name: '', role: 'reception', readOnly: false, ...(parks[0] ? { carParkIds: [parks[0].id] } : {}) };
  });
  const set = (p: Partial<DeskUser>) => setU((x) => ({ ...x, ...p }));
  const next = user ? all.map((x) => (x.id === user.id ? u : x)) : [...all, u];
  const problems = deskUsersProblems(next, new Set(parks.map((c) => c.id)), new Set((company?.sites ?? []).map((s) => s.id)));
  const save = async () => {
    if (await run('PUT /api/desk-users', { body: next })) onDone();
  };
  return (
    <Panel
      title={user ? t('d.us.change') : t('d.p8.users.add')}
      {...(user ? { sub: user.name } : {})}
      onClose={onDone}
      testId="desk-user-form"
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : problems.length ? <span className="pd-error">{problems.join('; ')}</span> : null}>
          <button type="submit" form="desk-user-form" className="pd-btn pri" disabled={busy || problems.length > 0 || !u.name.trim()}>
            {t('d.p8.users.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="desk-user-form"
        className="pd-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="dk-field">
          <span className="pd-k">{t('d.p8.users.name')}</span>
          <input className="dk-input" required value={u.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.p8.users.email')}</span>
          <input className="dk-input" type="email" value={u.email ?? ''} onChange={(e) => set({ email: e.target.value || undefined })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.p8.users.role')}</span>
          <select className="pd-select" value={u.role} onChange={(e) => set({ role: e.target.value as DeskRole })}>
            {DESK_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`d.role.${r}`)}
              </option>
            ))}
          </select>
          <span className="pd-k">{accessWords(u.role, t)}</span>
        </label>
        <fieldset className="dk-fieldset pd-stack pd-stack-1">
          <legend className="pd-k">{t('d.p8.users.carParks')}</legend>
          {parks.map((c) => (
            <label key={c.id} className="pd-row pd-check">
              <input
                type="checkbox"
                checked={u.carParkIds?.includes(c.id) ?? false}
                onChange={(e) => {
                  const ids = e.target.checked ? [...(u.carParkIds ?? []), c.id] : (u.carParkIds ?? []).filter((x) => x !== c.id);
                  set({ carParkIds: ids.length ? ids : undefined });
                }}
              />
              {c.name}
            </label>
          ))}
          {!u.carParkIds?.length ? <span className="pd-k">{t('d.p8.users.allParks')}</span> : null}
        </fieldset>
      </form>
    </Panel>
  );
}
