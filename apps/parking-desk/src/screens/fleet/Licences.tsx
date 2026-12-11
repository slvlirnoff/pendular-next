/**
 * Y10 (run 4 F-03): driving licences the desk has seen (A16, Driving licences tab). Expired and
 * soon-ending ones first; record a licence for a colleague, change its categories or end date,
 * remove it. Pool cars and vans are booked only on a licence valid that day. Rules: `contract/licences.ts`.
 */
import { useState } from 'react';
import type { LicenceRow, LicenceState, LicenceList } from '@pareto/parking/contract';
import { DataTable, FormActions, href, ListCard, Panel, ScreenHead, Show, StatTile, StatTiles, useApi, useI18n, usePaged, useRoute, DateField, type Column, type Loaded } from '@pareto/parking-ui';
import { PersonName } from '../../components/InboxM5.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateYear } from '../../lib/format.js';
import { useCompany } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { PersonPick } from '../../components/PersonPick.js';
import { FleetTabs } from './FleetTabs.js';

type Filter = 'all' | 'expired' | 'expiresSoon';

export function LicencesScreen() {
  const { t } = useI18n();
  const res = useRoute('GET /api/fleet/licences', {});
  const canWrite = useCanWrite('fleet');
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {/* Same title as the Fleet tabs it sits under, like Rounds | Tier policies. */}
      <ScreenHead
        id="A16"
        title={t('d.fl.title')}
        actions={
          canWrite ? (
            <button type="button" className="pd-btn pri" disabled={editing === ''} onClick={() => setEditing('')}>
              {t('d.b7.lic.record')}
            </button>
          ) : undefined
        }
      />
      <FleetTabs at="licences" />
      {editing === '' ? <LicenceForm onDone={() => setEditing(null)} /> : null}
      {editing !== null && editing !== '' ? <LicenceEdit id={editing} res={res} onDone={() => setEditing(null)} /> : null}
      <Show res={res}>
        {(v) => <LicenceTable v={v} filter={filter} setFilter={setFilter} canWrite={canWrite} onEdit={setEditing} />}
      </Show>
    </>
  );
}

function LicenceEdit({ id, res, onDone }: { id: string; res: Loaded<LicenceList>; onDone(): void }) {
  const row = res.state === 'ok' ? res.data.rows.find((r) => r.employeeId === id) : undefined;
  return row ? <LicenceForm row={row} onDone={onDone} /> : null;
}

const TONE: Record<LicenceState, string> = { expired: 'dk-tone-bad', expiresSoon: 'dk-tone-warn', valid: '' };

function LicenceTable({ v, filter, setFilter, canWrite, onEdit }: { v: LicenceList; filter: Filter; setFilter(f: Filter): void; canWrite: boolean; onEdit(id: string): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const company = useCompany();
  const site = (id: string) => company?.sites.find((s) => s.id === id)?.name ?? id;
  const rows = v.rows.filter((r) => filter === 'all' || r.state === filter);
  const page = usePaged(rows, filter);
  const remove = async (employeeId: string) => {
    await client.call('DELETE /api/fleet/licences/:employeeId', { params: { employeeId } });
    refresh();
  };
  const columns: Column<LicenceRow>[] = [
    { key: 'id', head: t('d.lay.id'), nowrap: true, cell: (r) => <a className="pd-idlink" href={href('people', r.employeeId)}>{r.employeeId}</a> },
    { key: 'who', head: t('d.fl.who'), cell: (r) => (<><PersonName id={r.employeeId} name={r.name} /> <span className="pd-k">{r.department} · {site(r.siteId)}</span></>) },
    { key: 'cats', head: t('d.b7.lic.cats'), cell: (r) => r.licence.categories.join(', ') },
    { key: 'seen', head: t('d.b7.lic.seen'), nowrap: true, cell: (r) => fmtDateYear(r.licence.seenAt.slice(0, 10), lang) },
    { key: 'until', head: t('d.b7.lic.until'), nowrap: true, cell: (r) => (r.licence.expiresOn ? fmtDateYear(r.licence.expiresOn, lang) : <span className="pd-k">{t('d.b7.lic.noEnd')}</span>) },
    { key: 'state', head: t('d.b7.lic.state'), nowrap: true, cell: (r) => <span className={TONE[r.state]}>{t(`d.b7.lic.state.${r.state}`)}</span> },
  ];
  return (
    <>
      <StatTiles>
        <StatTile label={t('d.b7.lic.onFile')} value={v.counts.onFile} active={filter === 'all'} onClick={() => setFilter('all')} />
        <StatTile label={t('d.b7.lic.expired')} value={v.counts.expired} {...(v.counts.expired ? { tone: 'warn' as const } : {})} active={filter === 'expired'} onClick={() => setFilter('expired')} />
        <StatTile label={t('d.b7.lic.soon', { n: v.soonDays })} value={v.counts.expiresSoon} active={filter === 'expiresSoon'} onClick={() => setFilter('expiresSoon')} />
      </StatTiles>
      <ListCard title={t('d.b7.lic.title')} count={rows.length} footer={page.pager}>
        <DataTable
          rows={page.rows}
          columns={columns}
          rowKey={(r) => r.employeeId}
          empty={t('d.b7.lic.none')}
          actionsLabel={t('d.lay.more')}
          {...(canWrite
            ? {
                actions: (r: LicenceRow) => [
                  { label: t('d.b7.lic.change'), onClick: () => onEdit(r.employeeId) },
                  { label: t('d.b7.lic.remove'), danger: true, onClick: () => void remove(r.employeeId) },
                ],
              }
            : {})}
        />
      </ListCard>
    </>
  );
}

function LicenceForm({ row, onDone }: { row?: LicenceRow; onDone(): void }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const [employeeId, setEmployeeId] = useState(row?.employeeId ?? '');
  const [cats, setCats] = useState(row?.licence.categories.join(', ') ?? 'B');
  const [until, setUntil] = useState(row?.licence.expiresOn ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (remove: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (remove) await client.call('DELETE /api/fleet/licences/:employeeId', { params: { employeeId } });
      else
        await client.call('PUT /api/fleet/licences/:employeeId', {
          params: { employeeId },
          body: { categories: cats.split(/[,\s]+/).filter(Boolean), expiresOn: until || null },
        });
      refresh();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={row ? `${t('d.b7.lic.title')} · ${row.name}` : t('d.b7.lic.record')}
      onClose={onDone}
      testId="licence-form"
      footer={
        <FormActions
          onCancel={onDone}
          cancelLabel={t('d.p2.cancel')}
          note={error ? <span className="pd-error">{error}</span> : null}
          danger={
            row ? (
              <button type="button" className="pd-linkbtn" disabled={busy} onClick={() => void go(true)}>
                {t('d.b7.lic.remove')}
              </button>
            ) : null
          }
        >
          <button type="submit" form="licence-form" className="pd-btn pri" disabled={busy || !employeeId}>
            {t('d.b7.lic.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="licence-form"
        className="pd-stack"
        aria-label={t('d.b7.lic.record')}
        onSubmit={(e) => {
          e.preventDefault();
          void go(false);
        }}
      >
        {row ? null : <PersonPick value={employeeId} onChange={setEmployeeId} label={t('d.fl.who')} placeholder={t('d.fl.whoHint')} />}
        <label className="dk-field">
          <span className="pd-k">{t('d.b7.lic.cats')}</span>
          <input className="dk-input" required value={cats} onChange={(e) => setCats(e.target.value.toUpperCase())} placeholder="B, BE" />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.b7.lic.until')}</span>
          <DateField className="dk-input" value={until} onChange={(e) => setUntil(e.target.value)} />
          <span className="pd-k">{t('d.b7.lic.untilHint')}</span>
        </label>
      </form>
    </Panel>
  );
}
