/**
 * P8: desk users and their roles (M9). Layout round 2 (M2, option A): a read list; Add a user and a row's
 * Change open a side panel; Remove asks first. Others see the list only (no buttons, R2).
 */
import { useState } from 'react';
import { SettingsLock } from '../components/SettingsLock.js';
import { useConfirm } from '../components/ReasonPrompt.js';
import { areaOn, DESK_ROLES, deskUsersProblems, ROLE_ACCESS, ROLE_MODULE } from '@pareto/parking/contract';
import type { CompanyModules } from '@pareto/parking';
import type { DeskRole, DeskUser } from '@pareto/parking/types';
import { DataTable, FilterBar, FilterMenu, FormActions, ListCard, Panel, ScreenHead, SearchBox, Show, SortedBy, useI18n, useListView, useRoute, type Column } from '@pareto/parking-ui';
import { ListExport } from '../components/ListExport.js';
import { useAction, useCompany } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';
import { useModules } from '../lib/modules.js';

/** `bare`: inside Company setup (U9 step), without the screen title. */
export function DeskUsers({ bare }: { bare?: boolean } = {}) {
  const res = useRoute('GET /api/desk-users', {});
  return <Show res={res}>{(users) => <UserList saved={users} bare={bare} />}</Show>;
}

/** N4b: what a role sees and changes, in words. */
function accessWords(role: DeskRole, t: (k: string, p?: Record<string, string>) => string, mods: CompanyModules): string {
  const a = ROLE_ACCESS[role];
  // Modules (14 Dec): the HR words of a travel-only company name no occupancy or fleet.
  const see = a.see.filter((x) => areaOn(x, mods));
  const write = a.write.filter((x) => areaOn(x, mods));
  if (role === 'mobilityManager') return t(mods.travelExpense || mods.fleet ? 'd.dash.users.mm' : 'd.mo.users.mm');
  const sees = t('d.b4.users.sees', { list: see.map((x) => t(`d.p8.area.${x}`)).join(', ') });
  return `${sees} · ${write.length ? t('d.b4.users.changes', { list: write.map((x) => t(`d.p8.area.${x}`)).join(', ') }) : t('d.b4.users.none')}`;
}

function UserList({ saved, bare }: { saved: DeskUser[]; bare?: boolean | undefined }) {
  const { t } = useI18n();
  const company = useCompany();
  const canWrite = useCanWrite('users');
  const mods = useModules();
  const confirm = useConfirm();
  const { run, error } = useAction();
  const [editing, setEditing] = useState<DeskUser | 'new' | null>(null);
  const parks = company?.carParks ?? [];
  const parkNames = (u: DeskUser) => (u.carParkIds?.length ? u.carParkIds.map((id) => parks.find((c) => c.id === id)?.name ?? id).join(', ') : t('d.p8.users.allParks'));
  const [role, setRole] = useState('');
  // Tables review (TB5): search, role filter, sort, 50 a page, export.
  const view = useListView(saved, {
    text: (u) => [u.name, u.id, u.email, t(`d.role.${u.role}`)],
    filter: (u) => !role || u.role === role,
    resetKey: role,
    sortValue: (u, k) => (k === 'name' ? u.name || u.id : k === 'email' ? u.email : k === 'role' ? t(`d.role.${u.role}`) : null),
  });
  const roles = [...new Set(saved.map((u) => u.role))];
  const columns: Column<DeskUser>[] = [
    { key: 'name', sort: 'name', head: t('d.p8.users.name'), cell: (u) => u.name || u.id, minWidth: 140 },
    { key: 'email', sort: 'email', head: t('d.p8.users.email'), cell: (u) => u.email ?? '–', minWidth: 160 },
    {
      key: 'role',
      sort: 'role',
      head: t('d.p8.users.role'),
      minWidth: 260,
      cell: (u) => (
        <div className="pd-stack pd-stack-1">
          <span>
            <span className="pd-pill">{t(`d.role.${u.role}`)}</span>
          </span>
          <span className="pd-k">{accessWords(u.role, t, mods)}</span>
        </div>
      ),
    },
    // Car parks scope the reception's gate list: no parking, no column.
    ...(mods.parking ? [{ key: 'parks', head: t('d.p8.users.carParks'), cell: (u: DeskUser) => <span className={u.carParkIds?.length ? undefined : 'pd-k'}>{parkNames(u)}</span>, minWidth: 160 }] : []),
  ];
  const cols = [
    { key: 'id', label: t('d.lay.id') },
    { key: 'name', label: t('d.p8.users.name') },
    { key: 'email', label: t('d.p8.users.email') },
    { key: 'role', label: t('d.p8.users.role') },
    { key: 'readOnly', label: t('d.tb.readOnly') },
    { key: 'employeeId', label: t('d.tb.personId') },
  ];
  const values = { ...Object.fromEntries(roles.map((r) => [`role.${r}`, t(`d.role.${r}`)])), 'readOnly.true': t('d.tb.yes'), 'readOnly.false': t('d.tb.no') };
  const remove = async (u: DeskUser) => {
    if (!(await confirm({ title: t('d.us.removeQ', { name: u.name || u.id }), go: t('d.p8.users.remove') }))) return;
    await run('PUT /api/desk-users', { body: saved.filter((x) => x.id !== u.id) });
  };
  return (
    <>
      {bare ? null : <ScreenHead id="A12" title={t('d.p8.users.title')} {...(mods.parking ? { sub: t('d.p8.users.sub') } : {})} />}
      {bare ? null : <SettingsLock />}
      <ListCard
        title={t('d.p8.users.title')}
        count={view.kept.length}
        footer={view.pager}
        note={<SortedBy sort={view.sort} columns={columns} />}
        filters={
          <FilterBar end={<ListExport list="deskUsers" file="desk-users" query={{}} total={view.kept.length} view={cols} values={values} {...(view.kept.length < saved.length ? { ids: view.kept.map((u) => u.id) } : {})} />}>
            <SearchBox value={view.q} onChange={view.setQ} placeholder={t('d.tb.search.users')} testId="desk-user-search" />
            <FilterMenu label={t('d.p8.users.role')} value={role} onChange={(x) => setRole(x as string)} options={roles.map((r) => ({ id: r, label: t(`d.role.${r}`), count: saved.filter((u) => u.role === r).length }))} testId="desk-user-role" />
          </FilterBar>
        }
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
          rows={view.rows}
          rowKey={(u) => u.id}
          columns={columns}
          sort={view.sort}
          onSort={view.setSort}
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
  const mods = useModules();
  const parks = company?.carParks ?? [];
  // A role whose module is off (reception without parking, fleet manager without pool vehicles) is not offered; a user who has it keeps it.
  const roles = DESK_ROLES.filter((r) => { const m = ROLE_MODULE[r]; return !m || mods[m] || user?.role === r; });
  const [u, setU] = useState<DeskUser>(() => {
    if (user) return { ...user };
    let n = all.length + 1;
    while (all.some((r) => r.id === `desk-user-${n}`)) n++;
    return mods.parking ? { id: `desk-user-${n}`, name: '', role: 'reception', readOnly: false, ...(parks[0] ? { carParkIds: [parks[0].id] } : {}) } : { id: `desk-user-${n}`, name: '', role: 'viewer', readOnly: true };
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
            {roles.map((r) => (
              <option key={r} value={r}>
                {t(`d.role.${r}`)}
              </option>
            ))}
          </select>
          <span className="pd-k">{accessWords(u.role, t, mods)}</span>
        </label>
        {mods.parking ? (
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
        ) : null}
      </form>
    </Panel>
  );
}
