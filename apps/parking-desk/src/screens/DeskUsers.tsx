/**
 * P8: desk users and their roles (M9). The mobility manager adds people, changes roles and the car
 * parks a reception user works for; others see the list read only, with the reason on the buttons (R5).
 */
import { useEffect, useState } from 'react';
import { SettingsLock } from '../components/SettingsLock.js';
import { DESK_ROLES, deskUsersProblems, ROLE_ACCESS } from '@pareto/parking/contract';
import type { DeskRole, DeskUser } from '@pareto/parking/types';
import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';

/** `bare`: inside Company setup (U9 step), without the screen title. */
export function DeskUsers({ bare }: { bare?: boolean } = {}) {
  const res = useRoute('GET /api/desk-users', {});
  return <Show res={res}>{(users) => <Editor saved={users} bare={bare} />}</Show>;
}

/** N4b: what a role sees and changes, in words. */
function accessWords(role: DeskRole, t: (k: string, p?: Record<string, string>) => string): string {
  const a = ROLE_ACCESS[role];
  if (role === 'mobilityManager') return t('d.dash.users.mm');
  const sees = t('d.b4.users.sees', { list: a.see.map((x) => t(`d.p8.area.${x}`)).join(', ') });
  return `${sees} · ${a.write.length ? t('d.b4.users.changes', { list: a.write.map((x) => t(`d.p8.area.${x}`)).join(', ') }) : t('d.b4.users.none')}`;
}

function Editor({ saved, bare }: { saved: DeskUser[]; bare?: boolean | undefined }) {
  const { t } = useI18n();
  const company = useCompany();
  const canWrite = useCanWrite('users');
  const { run, busy, error } = useAction();
  const [rows, setRows] = useState<DeskUser[]>(saved);
  const [done, setDone] = useState(false);
  useEffect(() => setRows(saved), [saved]);
  const parks = company?.carParks ?? [];
  const set = (i: number, p: Partial<DeskUser>) => {
    setDone(false);
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  };
  const problems = deskUsersProblems(rows, new Set(parks.map((c) => c.id)), new Set((company?.sites ?? []).map((s) => s.id)));
  const changed = JSON.stringify(rows) !== JSON.stringify(saved);
  const roWhy = canWrite ? undefined : t('d.p8.users.ro');
  const saveWhy = roWhy ?? (problems.length ? problems.join('; ') : !changed ? t('d.p8.users.nothing') : undefined);
  const add = () => {
    let n = rows.length + 1;
    while (rows.some((r) => r.id === `desk-user-${n}`)) n++;
    setDone(false);
    setRows([
      ...rows,
      {
        id: `desk-user-${n}`,
        name: '',
        role: 'reception',
        readOnly: false,
        ...(parks[0] ? { carParkIds: [parks[0].id] } : {}),
      },
    ]);
  };
  return (
    <>
      {bare ? null : <ScreenHead id="A12" title={t('d.p8.users.title')} sub={t('d.p8.users.sub')} />}
      {bare ? null : <SettingsLock />}
      <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="pd-table" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th>{t('d.p8.users.name')}</th>
              <th>{t('d.p8.users.email')}</th>
              <th>{t('d.p8.users.role')}</th>
              <th>{t('d.p8.users.carParks')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((u, i) => (
              <tr key={i}>
                <td>
                  <input className="dk-input" style={{ width: '100%', minWidth: 110 }} value={u.name} disabled={!canWrite} title={roWhy} aria-label={t('d.p8.users.name')} onChange={(e) => set(i, { name: e.target.value })} />
                </td>
                <td>
                  <input className="dk-input" style={{ width: '100%', minWidth: 140 }} type="email" value={u.email ?? ''} disabled={!canWrite} title={roWhy} aria-label={t('d.p8.users.email')} onChange={(e) => set(i, { email: e.target.value || undefined })} />
                </td>
                <td>
                  <select className="pd-select" value={u.role} disabled={!canWrite} title={roWhy} aria-label={t('d.p8.users.role')} onChange={(e) => set(i, { role: e.target.value as DeskRole })}>
                    {DESK_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`d.role.${r}`)}
                      </option>
                    ))}
                  </select>
                  {/* N4b: what the role sees and changes, in words, under the role it follows from. */}
                  <div className="pd-k" style={{ maxWidth: 240, marginTop: 4 }}>
                    {accessWords(u.role, t)}
                  </div>
                </td>
                <td>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {(u.role === 'reception' || u.carParkIds?.length ? parks : []).map((c) => (
                      <label
                        key={c.id}
                        className="pd-k"
                        style={{
                          display: 'flex',
                          gap: 4,
                          alignItems: 'center',
                          minWidth: 150,
                        }}
                      >
                        <input
                          type="checkbox"
                          disabled={!canWrite}
                          title={roWhy}
                          checked={u.carParkIds?.includes(c.id) ?? false}
                          onChange={(e) => {
                            const next = e.target.checked ? [...(u.carParkIds ?? []), c.id] : (u.carParkIds ?? []).filter((x) => x !== c.id);
                            set(i, {
                              carParkIds: next.length ? next : undefined,
                            });
                          }}
                        />
                        {c.name}
                      </label>
                    ))}
                    {!u.carParkIds?.length ? <span className="pd-k">{t('d.p8.users.allParks')}</span> : null}
                  </span>
                </td>
                <td>
                  <button type="button" className="pd-btn dk-icon" disabled={!canWrite} title={roWhy ?? t('d.p8.users.remove')} aria-label={t('d.p8.users.remove')} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <span
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <button type="button" className="pd-btn" disabled={!canWrite} title={roWhy} onClick={add}>
          {t('d.p8.users.add')}
        </button>
        <button
          type="button"
          className="pd-btn pri"
          disabled={busy || !!saveWhy}
          title={saveWhy}
          onClick={async () => {
            const r = await run('PUT /api/desk-users', { body: rows });
            if (r) setDone(true);
          }}
        >
          {t('d.p8.users.save')}
        </button>
        {roWhy ? <span className="pd-k">{roWhy}</span> : problems.length && changed ? <span className="pd-error">{problems.join('; ')}</span> : null}
        {done ? <span className="pd-k">{t('d.p8.users.saved')}</span> : null}
        {error ? <span className="pd-error">{error}</span> : null}
      </span>
    </>
  );
}
