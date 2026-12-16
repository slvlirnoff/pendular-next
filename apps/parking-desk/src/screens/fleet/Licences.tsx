/**
 * Y10 (run 4 F-03): driving licences the desk has seen (A16, Driving licences tab). Expired and
 * soon-ending ones first; record a licence for a colleague, change its categories or end date,
 * remove it. Rules: `contract/licences.ts`.
 *
 * Licence check at pick-up (Cyprien 14 Dec): anyone may book a pool car; the desk sees the licence in
 * person before the key is handed over. The "Check before pick-up" list shows the bookings of the
 * next 14 days still waiting for it; `#/fleet-licences/<employee>` opens the form for that person.
 */
import { useState } from 'react';
import { sortParam, parseSort, LICENCE_SORT_KEYS } from '@pareto/parking/contract';
import type { LicenceDueRow, LicenceRow, LicenceState, LicenceList } from '@pareto/parking/contract';
import { ClearFilters, DataTable, FilterBar, FilterMenu, FormActions, href, ListCard, Pager, Panel, ScreenHead, SearchBox, Show, SortedBy, StatTile, StatTiles, useApi, useI18n, useRoute, DateField, type Column } from '@pareto/parking-ui';
import { ListExport } from '../../components/ListExport.js';
import { PersonName } from '../../components/InboxM5.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateYear } from '../../lib/format.js';
import { when } from './FleetParts.js';
import { useCompany } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { PersonPick } from '../../components/PersonPick.js';
import { FleetTabs } from './FleetTabs.js';

type Filter = 'all' | 'expired' | 'expiresSoon' | 'recheck';
/** The list's search, filters, sort and page (list contract, TB3). */
interface LicQuery {
  q?: string;
  state: Filter;
  siteId?: string;
  cat?: string;
  sort?: string;
  page: number;
}

export function LicencesScreen({ person }: { person?: string | undefined }) {
  const { t } = useI18n();
  const [lq, setLq] = useState<LicQuery>({ state: 'all', page: 1 });
  const query = { ...(lq.q ? { q: lq.q } : {}), ...(lq.state !== 'all' ? { state: lq.state } : {}), ...(lq.siteId ? { siteId: lq.siteId } : {}), ...(lq.cat ? { cat: lq.cat } : {}), ...(lq.sort ? { sort: lq.sort } : {}) };
  const res = useRoute('GET /api/fleet/licences', { query: { ...query, page: lq.page, pageSize: 50 } }, { keep: true });
  const canWrite = useCanWrite('fleet');
  const [picked, setPicked] = useState<string | null>(null);
  // A person in the address (from Needs you or the list below) opens their form.
  const editing = picked ?? (person && canWrite ? person : null);
  const setEditing = (id: string | null) => {
    setPicked(id);
    if (id === null && person) location.hash = href('fleet-licences');
  };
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
      {editing !== null && editing !== '' ? <LicenceEdit id={editing} onDone={() => setEditing(null)} /> : null}
      <Show res={res}>
        {(v) => (
          <>
            <DueTable v={v} canWrite={canWrite} onRecord={setEditing} />
            <LicenceTable v={v} busy={res.state === 'ok' && !!res.stale} lq={lq} setLq={setLq} query={query} canWrite={canWrite} onEdit={setEditing} />
          </>
        )}
      </Show>
    </>
  );
}

function LicenceEdit({ id, onDone }: { id: string; onDone(): void }) {
  // The person may sit on another page of the list: their own answer.
  const res = useRoute('GET /api/fleet/licences', { query: { q: id } });
  if (res.state !== 'ok') return null;
  const row = res.data.rows.find((r) => r.employeeId === id);
  const due = res.data.due.find((r) => r.employeeId === id);
  // Seen again: today's check; a person with nothing on file starts with B.
  return row ? <LicenceForm row={row} onDone={onDone} /> : <LicenceForm employeeId={id} {...(due ? { name: due.name } : {})} onDone={onDone} />;
}

const TONE: Record<LicenceState, string> = { expired: 'dk-tone-bad', recheck: 'dk-tone-warn', expiresSoon: 'dk-tone-warn', valid: '' };

/** Bookings whose driver must still show their licence before the key is handed over. */
function DueTable({ v, canWrite, onRecord }: { v: LicenceList; canWrite: boolean; onRecord(id: string): void }) {
  const { t, lang } = useI18n();
  if (!v.due.length) return null;
  const columns: Column<LicenceDueRow>[] = [
    { key: 'id', head: t('d.lay.id'), nowrap: true, cell: (r) => <a className="pd-idlink" href={href('people', r.employeeId)}>{r.employeeId}</a> },
    { key: 'who', head: t('d.fl.who'), cell: (r) => (<><PersonName id={r.employeeId} name={r.name} /> <span className="pd-k">{r.department}</span></>) },
    { key: 'vehicle', head: t('d.lp.vehicle'), cell: (r) => `${r.vehicleName} · ${when(r.from, lang)}` },
    { key: 'by', head: t('d.lp.by'), nowrap: true, cell: (r) => (r.late ? <span className="dk-tone-bad">{t('d.lp.beforePickUp')}</span> : when(r.dueBy, lang)) },
    { key: 'why', head: t('d.lp.reason'), cell: (r) => t(`d.fs.licenceWhy.${r.reason}`, { need: r.need }) },
  ];
  return (
    <ListCard title={t('d.lp.dueTitle')} count={v.due.length}>
      <DataTable
        rows={v.due}
        columns={columns}
        rowKey={(r) => r.bookingId}
        actionsLabel={t('d.lay.more')}
        {...(canWrite ? { actions: (r: LicenceDueRow) => [{ label: t('d.fs.recordLicence'), onClick: () => onRecord(r.employeeId) }] } : {})}
      />
    </ListCard>
  );
}

function LicenceTable({ v, busy, lq, setLq, query, canWrite, onEdit }: { v: LicenceList; busy: boolean; lq: LicQuery; setLq(q: LicQuery): void; query: Record<string, string>; canWrite: boolean; onEdit(id: string): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const company = useCompany();
  const site = (id: string) => company?.sites.find((s) => s.id === id)?.name ?? id;
  const set = (p: Partial<LicQuery>) => setLq({ ...lq, ...p, page: p.page ?? 1 });
  const setFilter = (state: Filter) => set({ state });
  const filter = lq.state;
  const sort = parseSort(lq.sort, LICENCE_SORT_KEYS);
  const remove = async (employeeId: string) => {
    await client.call('DELETE /api/fleet/licences/:employeeId', { params: { employeeId } });
    refresh();
  };
  const columns: Column<LicenceRow>[] = [
    { key: 'id', sort: 'id', head: t('d.lay.id'), nowrap: true, cell: (r) => <a className="pd-idlink" href={href('people', r.employeeId)}>{r.employeeId}</a> },
    { key: 'who', sort: 'person', head: t('d.fl.who'), cell: (r) => (<><PersonName id={r.employeeId} name={r.name} /> <span className="pd-k">{r.department} · {site(r.siteId)}</span></>) },
    { key: 'cats', sort: 'cats', head: t('d.b7.lic.cats'), cell: (r) => r.licence.categories.join(', ') },
    { key: 'seen', sort: 'seen', firstDir: 'desc', head: t('d.b7.lic.seen'), nowrap: true, cell: (r) => fmtDateYear(r.licence.seenAt.slice(0, 10), lang) },
    { key: 'until', sort: 'until', head: t('d.b7.lic.until'), nowrap: true, cell: (r) => (r.licence.expiresOn ? fmtDateYear(r.licence.expiresOn, lang) : <span className="pd-k">{t('d.b7.lic.noEnd')}</span>) },
    { key: 'state', sort: 'state', head: t('d.b7.lic.state'), nowrap: true, cell: (r) => <span className={TONE[r.state]}>{t(`d.b7.lic.state.${r.state}`)}</span> },
  ];
  const cols = [
    { key: 'employeeId', label: t('d.lay.id') },
    { key: 'name', label: t('d.fl.who') },
    { key: 'department', label: t('d.col.department') },
    { key: 'siteId', label: t('d.col.site') },
    { key: 'licence.categories', label: t('d.b7.lic.cats') },
    { key: 'licence.seenAt', label: t('d.b7.lic.seen') },
    { key: 'licence.expiresOn', label: t('d.b7.lic.until') },
    { key: 'state', label: t('d.b7.lic.state') },
  ];
  const values = {
    ...Object.fromEntries((['valid', 'expiresSoon', 'expired', 'recheck'] as const).map((s) => [`state.${s}`, t(`d.b7.lic.state.${s}`)])),
    ...Object.fromEntries((company?.sites ?? []).map((s) => [`siteId.${s.id}`, s.name])),
  };
  const cats = Object.keys(v.byCategory ?? {}).sort();
  const total = v.total ?? v.rows.length;
  const filtered = !!(lq.q || lq.siteId || lq.cat || lq.state !== 'all');
  return (
    <>
      <StatTiles>
        <StatTile label={t('d.b7.lic.onFile')} value={v.counts.onFile} active={filter === 'all'} onClick={() => setFilter('all')} />
        <StatTile label={t('d.b7.lic.expired')} value={v.counts.expired} {...(v.counts.expired ? { tone: 'warn' as const } : {})} active={filter === 'expired'} onClick={() => setFilter('expired')} />
        <StatTile label={t('d.b7.lic.soon', { n: v.soonDays })} value={v.counts.expiresSoon} active={filter === 'expiresSoon'} onClick={() => setFilter('expiresSoon')} />
        <StatTile label={t('d.lp.recheck', { n: v.recheckMonths })} value={v.counts.recheck} active={filter === 'recheck'} onClick={() => setFilter('recheck')} />
      </StatTiles>
      <ListCard
        title={t('d.b7.lic.title')}
        count={total}
        busy={busy}
        note={<SortedBy sort={sort} columns={columns} />}
        filters={
          <FilterBar end={<ListExport list="licences" file="licences" query={query} total={total} view={cols} values={values} />}>
            <SearchBox value={lq.q ?? ''} onChange={(q) => set({ ...(q ? { q } : { q: undefined }) } as Partial<LicQuery>)} placeholder={t('d.tb.search.licences')} testId="licence-search" />
            {(company?.sites.length ?? 0) > 1 ? <FilterMenu label={t('d.col.site')} value={lq.siteId ?? ''} onChange={(x) => set({ siteId: (x as string) || undefined } as Partial<LicQuery>)} options={(company?.sites ?? []).map((s) => ({ id: s.id, label: s.name, count: v.bySite?.[s.id] ?? 0 }))} testId="licence-site" /> : null}
            <FilterMenu label={t('d.b7.lic.cats')} value={lq.cat ?? ''} onChange={(x) => set({ cat: (x as string) || undefined } as Partial<LicQuery>)} options={cats.map((c) => ({ id: c, label: c, count: v.byCategory?.[c] ?? 0 }))} testId="licence-cat" />
            <ClearFilters show={filtered} onClear={() => setLq({ state: 'all', page: 1, ...(lq.sort ? { sort: lq.sort } : {}) })} />
          </FilterBar>
        }
        footer={<Pager total={total} offset={((v.page ?? 1) - 1) * (v.pageSize ?? 50)} shown={v.rows.length} pageSize={v.pageSize ?? 50} onPage={(page) => setLq({ ...lq, page })} />}
      >
        <DataTable
          rows={v.rows}
          columns={columns}
          rowKey={(r) => r.employeeId}
          sort={sort}
          onSort={(s) => setLq({ ...lq, page: 1, ...(s ? { sort: sortParam(s)! } : { sort: undefined }) } as LicQuery)}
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

function LicenceForm({ row, employeeId: preset, name, onDone }: { row?: LicenceRow; employeeId?: string; name?: string; onDone(): void }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const [employeeId, setEmployeeId] = useState(row?.employeeId ?? preset ?? '');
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
      title={row ? `${t('d.b7.lic.title')} · ${row.name}` : name ? `${t('d.b7.lic.record')} · ${name}` : t('d.b7.lic.record')}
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
        {row ? <p className="pd-k">{t('d.lp.seenNow')}</p> : null}
        {row || preset ? null : <PersonPick value={employeeId} onChange={setEmployeeId} label={t('d.fl.who')} placeholder={t('d.fl.whoHint')} />}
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
