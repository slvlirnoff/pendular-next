/**
 * P8, A14 reception (M9): plate lookup, today's gate list (visitors included) and incidents for the
 * car parks the user works for. Shows the minimum of each person: name, department, internal phone,
 * why the car may park today and the space. Never commute, address, payroll or history.
 */
import { useEffect, useState } from 'react';
import { exportRowId, sortRows, type ListSort, type PlateHit, type PlateLookup, type ReceptionRow } from '@pareto/parking/contract';
import type { Incident } from '@pareto/parking/types';
import { DataTable, FilterBar, FilterChips, FormActions, ListCard, Paged, Panel, ScreenHead, Show, SortedBy, Tabs, useApi, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { ListExport } from '../components/ListExport.js';
import { useAction, useCompany } from '../lib/data.js';
import { fmtDate, fmtDateTime, fmtTime } from '../lib/format.js';
import { useCanWrite } from '../lib/roles.js';
import { useAskReason } from '../components/ReasonPrompt.js';
import { useModules } from '../lib/modules.js';
import { TaxiList } from './Taxis.js';

const FILTERS = ['all', 'visitor', 'booking', 'added'] as const;
type Filter = (typeof FILTERS)[number];
type DeskKind = Exclude<Incident['kind'], 'full'>;
const KINDS: DeskKind[] = ['blocking', 'noRight', 'damage', 'other'];

/** Pure: rows a filter keeps, and a typed plate or name narrows. */
export function filterRows(rows: ReceptionRow[], f: Filter, q: string): ReceptionRow[] {
  const key = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const text = q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (f === 'all' || r.why === f) &&
      (!text ||
        (r.plate &&
          key &&
          r.plate
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
            .includes(key)) ||
        r.name.toLowerCase().includes(text) ||
        (r.hostName ?? '').toLowerCase().includes(text)),
  );
}

/**
 * Today's list under a search (B5 Y4, run 5 W1): rows that match, or the whole list when nothing
 * matches. `kept` (the "Nobody on today's list matches" line) only when the plate lookup found
 * nobody either: a person found elsewhere (released today, another car park) is shown above.
 */
export function listView(rows: ReceptionRow[], f: Filter, q: string, found: boolean): { rows: ReceptionRow[]; kept: boolean } {
  const narrowed = filterRows(rows, f, q);
  if (q.trim() === '' || narrowed.length) return { rows: narrowed, kept: false };
  return { rows: filterRows(rows, f, ''), kept: !found };
}

/**
 * The gate's incident card (run 5 T-004): today's incidents and every one still open from an
 * earlier day (Friday's "parked with no right" stays in view on Monday until someone closes it).
 */
export function gateIncidents(list: Incident[], today: string | undefined): Incident[] {
  return list.filter((i) => !i.closedAt || (today !== undefined && i.at.slice(0, 10) === today));
}

export function Reception() {
  const { t, lang } = useI18n();
  const me = useRoute('GET /api/me', {});
  const company = useCompany();
  const modules = useModules();
  const clock = useRoute('GET /api/demo/clock', {});
  const mine = me.state === 'ok' && me.data.kind === 'desk' ? me.data.user.carParkIds : undefined;
  const parks = (company?.carParks ?? []).filter((c) => !mine?.length || mine.includes(c.id));
  const [picked, setPicked] = useState<string>('');
  // N3: one search box: typing narrows today's list, Find looks the plate up everywhere.
  const [plate, setPlate] = useState('');
  // The plate lookup found someone (shown in its card): the list then drops the "Nobody matches" line.
  const [found, setFound] = useState(false);
  const carParkId = picked || parks[0]?.id || '';
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : undefined;
  const parkName = (id?: string) => company?.carParks.find((c) => c.id === id)?.name ?? id ?? '';
  // JM task 2 (O8): reception also books the taxis for visitors.
  const taxis = modules.operations ? <TaxiList links={false} /> : null;
  if (!carParkId)
    return (
      <>
        <ScreenHead id="A14" title={t('d.p8.title')} />
        {taxis}
      </>
    );
  return (
    <>
      <ScreenHead
        id="A14"
        title={t('d.p8.title')}
        sub={t('d.p8.sub', {
          carPark: parkName(carParkId),
          date: today ? fmtDate(today, lang) : '',
        })}
      />
      {parks.length > 1 ? (
        <label className="pd-k" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {t('d.p8.carPark')}
          <select className="pd-select" value={carParkId} onChange={(e) => setPicked(e.target.value)}>
            {parks.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <PlateSearch carParkId={carParkId} parkName={parkName} plate={plate} setPlate={setPlate} onFound={setFound} />
      <TodayList carParkId={carParkId} q={plate} found={found} />
      <Incidents carParkId={carParkId} />
      {taxis}
    </>
  );
}

function PlateSearch({ carParkId, parkName, plate, setPlate, onFound }: { carParkId: string; parkName: (id?: string) => string; plate: string; setPlate(v: string): void; onFound(found: boolean): void }) {
  const { t } = useI18n();
  const { client } = useApi();
  const [hit, setHit] = useState<PlateLookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const look = async () => {
    if (!plate.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      setHit(
        await client.call('GET /api/reception/plate', {
          query: { plate: plate.trim() },
        }),
      );
      setLogging(false);
    } catch (e) {
      setErr(t('c.error', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };
  const hits = hit ? (hit.byName ? (hit.matches ?? []) : hit.found ? [hit.found] : []) : [];
  useEffect(() => onFound(hits.length > 0), [hits.length, onFound]);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="plate-lookup">
      <form
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void look();
        }}
      >
        <label htmlFor="p8-plate" style={{ fontWeight: 600 }}>
          {t('d.p8.plate')}
        </label>
        <input id="p8-plate" className="dk-input" style={{ minWidth: 200, fontSize: 15, letterSpacing: 1 }} value={plate} placeholder={t('d.b4.reception.ph')} autoComplete="off" onChange={(e) => setPlate(e.target.value)} />
        <button type="submit" className="pd-btn pri" disabled={busy || !plate.trim()} title={!plate.trim() ? t('d.p8.typePlate') : undefined}>
          {t('d.p8.find')}
        </button>
        {err ? <span className="pd-error">{err}</span> : null}
      </form>
      {hit ? (
        hits.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="plate-result">
            {hit.byName && hit.total ? <span className="pd-k">{t('d.r3.rec.cut', { n: hits.length, of: hit.total })}</span> : hit.byName && hits.length > 1 ? <span className="pd-k">{t('d.b5.rec.matches', { n: hits.length })}</span> : null}
            {hits.map((f, i) => (
              <HitCard key={`${f.name}-${i}`} f={f} carParkId={carParkId} parkName={parkName} searched={hit.byName ? null : hit.plate} onLog={() => setLogging((x) => !x)} logging={logging} onLetIn={look} />
            ))}
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              gap: 12,
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
            data-testid="plate-result"
          >
            <span>{hit.byName ? t('d.b5.rec.noName', { name: hit.plate }) : t('d.p8.unknown', { plate: hit.plate })}</span>
            {hit.byName ? null : (
              <button type="button" className="pd-btn" onClick={() => setLogging((x) => !x)} aria-expanded={logging}>
                {t('d.p8.logIncident')}
              </button>
            )}
          </div>
        )
      ) : null}
      {logging && hit ? <IncidentForm carParkId={carParkId} plate={hit.byName ? (hits[0]?.plate ?? '') : hit.plate} onDone={() => setLogging(false)} /> : null}
    </section>
  );
}

/**
 * One person the lookup found: the minimum (name, department, internal phone), why the car may park
 * today and, for a holder who released today (B5, Q3), "Let in": takes the day back when nobody
 * rebooked it, else a free day space when one is free.
 */
function HitCard({ f, carParkId, parkName, searched, onLog, logging, onLetIn }: { f: PlateHit; carParkId: string; parkName: (id?: string) => string; searched: string | null; onLog(): void; logging: boolean; onLetIn(): Promise<void> }) {
  const { t, lang } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy, error } = useAction();
  const [done, setDone] = useState<string | null>(null);
  const released = f.why === 'releasedToday' && f.released;
  const rebookedFull = released && f.released!.rebooked && (f.freeDaySpaces ?? 0) < 1;
  const letIn = async () => {
    const r = await run('POST /api/reception/let-in', { body: { carParkId: f.carParkId ?? carParkId, releaseId: f.released!.id } });
    if (r) {
      setDone(r.outcome === 'tookBack' ? t('d.b5.rec.tookBack', { name: r.name }) : t('d.b5.rec.daySpace', { name: r.name, carPark: parkName(r.carParkId) }));
      await onLetIn();
    }
  };
  const pill = f.allowedToday ? { background: 'var(--success-tint)', color: 'var(--success)' } : released ? { background: 'var(--accent-tint)', color: 'var(--accent-dark)' } : { background: 'var(--signal-tint)', color: 'var(--signal)' };
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }} data-testid="plate-hit">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 260 }}>
        <span>
          <b>{f.name}</b> · {f.hostName ? t('d.p8.guestOf', { name: f.hostName }) : f.department}
          {f.plate && f.plate !== searched ? <span className="pd-k"> · {f.plate}</span> : null}
        </span>
        <span className="pd-pill" style={{ alignSelf: 'flex-start', ...pill }}>
          {f.allowedToday ? t('d.p8.allowed') : released ? t('d.b5.rec.releasedPill') : t('d.p8.notAllowed')}
        </span>
        <span className="pd-k">
          {f.allowedToday ? `${t(`d.p8.why.${f.why}`)} · ${parkName(f.carParkId)}` : released ? t(f.released!.rebooked ? 'd.b5.rec.releasedRebooked' : 'd.b5.rec.releasedFree', { carPark: parkName(f.carParkId) }) : t('d.p8.noRight')}
        </span>
        {f.plateFrom ? <span className="pd-k">{t('d.b5.rec.plateFrom', { plate: searched ?? '', date: fmtDate(f.plateFrom, lang) })}</span> : null}
        {f.internalPhone ? <span>{t('d.p8.phone', { phone: f.internalPhone })}</span> : <span className="pd-k">{t('d.p8.noPhone')}</span>}
        {done ? (
          <span role="status" className="dk-ok">
            {done}
          </span>
        ) : null}
        {error ? <span className="pd-error">{error}</span> : null}
      </div>
      <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {released && canWrite && !done ? (
          <button type="button" className="pd-btn pri" disabled={busy || !!rebookedFull} title={rebookedFull ? t('d.b5.rec.noFree') : undefined} onClick={() => void letIn()}>
            {f.released!.rebooked ? t('d.b5.rec.letInDay', { n: f.freeDaySpaces ?? 0 }) : t('d.b5.rec.letIn')}
          </button>
        ) : null}
        <button type="button" className="pd-btn" onClick={onLog} aria-expanded={logging}>
          {t('d.p8.logIncident')}
        </button>
      </span>
      {rebookedFull ? <span className="pd-k" style={{ flexBasis: '100%' }}>{t('d.b5.rec.noFree')}</span> : null}
    </div>
  );
}

function IncidentForm({ carParkId, plate: first, onDone }: { carParkId: string; plate?: string; onDone(): void }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy, error } = useAction();
  const [plate, setPlate] = useState(first ?? '');
  const [kind, setKind] = useState<DeskKind>('blocking');
  const [text, setText] = useState('');
  const why = !canWrite ? t('d.p8.cannotLog') : !plate.trim() ? t('d.p8.typePlate') : !text.trim() ? t('d.p8.sayWhat') : undefined;
  return (
    <Panel
      title={t('d.p8.newIncident')}
      onClose={onDone}
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p8.cancel')} note={error ? <span className="pd-error">{error}</span> : why && !canWrite ? why : null}>
          <button type="submit" form="incident-form" className="pd-btn pri" disabled={busy || !!why} title={why}>
            {t('d.p8.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="incident-form"
        className="pd-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (why) return;
          const r = await run('POST /api/reception/incidents', {
            body: { carParkId, plate: plate.trim(), kind, text: text.trim() },
          });
          if (r) onDone();
        }}
        data-testid="incident-form"
      >
        <label className="dk-field">
          <span className="pd-k">{t('d.p8.plate')}</span>
          <input className="dk-input" value={plate} onChange={(e) => setPlate(e.target.value)} disabled={!canWrite} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.p8.kind')}</span>
          <select className="pd-select" value={kind} onChange={(e) => setKind(e.target.value as DeskKind)} disabled={!canWrite}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`d.p8.kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.p8.what')}</span>
          <textarea className="dk-input" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} disabled={!canWrite} placeholder={t('d.p8.whatPh')} />
        </label>
        <span className="pd-k">{t('d.p8.incidentHint')}</span>
      </form>
    </Panel>
  );
}

function TodayList({ carParkId, q, found }: { carParkId: string; q: string; found: boolean }) {
  const { t } = useI18n();
  const users = useRoute('GET /api/desk-users', {});
  const deskName = (id: string) => (users.state === 'ok' ? users.data.find((u) => u.id === id)?.name : undefined) ?? id;
  const res = useRoute('GET /api/reception/today', { query: { carParkId } });
  const [f, setF] = useState<Filter>('all');
  const [sort, setSort] = useState<ListSort | undefined>();
  return (
    <Show res={res}>
      {(l) => {
        // B5 (Y4): a search that matches nobody on today's list leaves the whole list in view.
        const view = listView(l.rows, f, q, found);
        const kept = view.kept;
        const rows = sortRows(view.rows, sort, (r, k) => (k === 'plate' ? r.plate : k === 'name' ? r.name : k === 'why' ? t(`d.p8.why.${r.why}`) : k === 'from' ? r.from : null));
        const columns: Column<ReceptionRow>[] = [
          { key: 'plate', sort: 'plate', head: t('d.p8.col.plate'), nowrap: true, cell: (r) => r.plate ?? <span className="pd-k">{t('d.p8.noPlate')}</span> },
          {
            key: 'name',
            sort: 'name',
            head: t('d.p8.col.name'),
            cell: (r) => (
              <>
                {r.name}
                {r.hostName ? <span className="pd-k"> · {t('d.p8.guestOf', { name: r.hostName })}</span> : null}
              </>
            ),
          },
          {
            key: 'why',
            sort: 'why',
            head: t('d.p8.col.why'),
            cell: (r) => (
              <>
                {t(`d.p8.why.${r.why}`)}
                {r.addedBy ? <span className="pd-k"> · {t('d.b4.access.by', { name: deskName(r.addedBy) })}</span> : null}
                {r.why === 'visitor' && r.from && r.to ? <span className="pd-k"> · {t('d.p8.hours', { from: r.from, to: r.to })}</span> : r.why === 'visitor' && r.from ? <span className="pd-k"> · {t('d.b8.arrives', { time: r.from })}</span> : null}
              </>
            ),
          },
          { key: 'act', head: '', nowrap: true, cell: (r) => (r.accessId ? <RemoveAccess id={r.accessId} /> : r.bookingId ? <Arrived id={r.bookingId} at={r.arrivedAt} /> : null) },
        ];
        const cols = [
          { key: 'plate', label: t('d.p8.col.plate') },
          { key: 'name', label: t('d.p8.col.name') },
          { key: 'hostName', label: t('d.tb.host') },
          { key: 'why', label: t('d.p8.col.why') },
          { key: 'from', label: t('d.tb.from') },
          { key: 'to', label: t('d.tb.to') },
          { key: 'arrivedAt', label: t('d.tb.arrived') },
        ];
        const values = Object.fromEntries((['permit', 'booking', 'visitor', 'carpool', 'reducedMobility', 'added'] as const).map((w) => [`why.${w}`, t(`d.p8.why.${w}`)]));

        const n = {
          all: l.counts.all,
          visitor: l.counts.visitors,
          booking: l.counts.bookings,
          added: l.counts.added ?? 0,
        };
        return (
          // Layout round 2 (M7): 50 rows a page, back to page 1 when the filter or search changes.
          <Paged rows={rows} resetKey={`${f}|${q}|${sort?.key ?? ''}${sort?.dir ?? ''}`}>
            {(paged) => (
          <div data-testid="reception-today">
            <ListCard
              title={t('d.b4.reception.today')}
              actions={<AddAccess carParkId={carParkId} />}
              note={<SortedBy sort={sort} columns={columns} />}
              filters={
                <FilterBar end={<ListExport list="gate" file="gate-list" query={{ carParkId }} total={rows.length} view={cols} values={values} {...(rows.length < l.rows.length ? { ids: rows.map((r) => exportRowId('gate', r)) } : {})} />}>
                  <FilterChips label={t('d.p8.filter')} value={f} onChange={(x) => setF(x as Filter)} items={FILTERS.filter((x) => x !== 'added' || n.added > 0).map((x) => ({ id: x, label: t(`d.lay.rec.${x}`), count: n[x] }))} />
                </FilterBar>
              }
              footer={paged.pager}
            >
              {kept && rows.length ? (
                <p className="pd-k pd-pad" data-testid="reception-kept">
                  {t('d.b5.rec.kept', { q: q.trim() })}
                </p>
              ) : null}
              <DataTable
                rows={paged.rows}
                rowKey={(r) => `${r.plate ?? ''}-${r.name}-${r.accessId ?? r.why}`}
                empty={t('d.p8.none')}
                sort={sort}
                onSort={setSort}
                columns={columns}
              />
            </ListCard>
          </div>
            )}
          </Paged>
        );
      }}
    </Show>
  );
}

function Incidents({ carParkId }: { carParkId: string }) {
  const { t, lang } = useI18n();
  const clock = useRoute('GET /api/demo/clock', {});
  const date = clock.state === 'ok' ? clock.data.now.slice(0, 10) : undefined;
  const res = useRoute('GET /api/reception/incidents', { query: { carParkId } });
  const [adding, setAdding] = useState(false);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="reception-incidents">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 15 }}>{t('d.p8.incidents')}</h2>
        <button type="button" className="pd-btn pd-btn-s" style={{ marginLeft: 'auto' }} onClick={() => setAdding((x) => !x)} aria-expanded={adding}>
          {t('d.p8.logIncident')}
        </button>
      </div>
      {adding ? <IncidentForm carParkId={carParkId} onDone={() => setAdding(false)} /> : null}
      <Show res={res}>
        {(all) => {
          const list = gateIncidents(all, date);
          return list.length === 0 ? (
            <span className="pd-k">{t('d.p8.noIncidents')}</span>
          ) : (
            <ul
              style={{
                margin: 0,
                paddingLeft: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {list.map((i) => (
                <li key={i.id}>
                  {i.plate ? <b>{i.plate}</b> : null}
                  {i.plate ? ' · ' : null}
                  {t(`d.p8.kind.${i.kind}`)}
                  {i.space ? ` · ${i.space}` : ''} · <span className="pd-k">{fmtDateTime(i.at, lang)}</span>
                  {i.reportedBy === 'employee' ? <span className="pd-k"> · {t('d.b5.inc.byEmployee')}</span> : null}
                  {i.closedAt ? <span className="pd-k"> · {t('d.b5.inc.closed')}{i.closeReason ? `: ${i.closeReason}` : ''}</span> : <CloseIncident id={i.id} />}
                  <div>{i.text}</div>
                </li>
              ))}
            </ul>
          );
        }}
      </Show>
    </section>
  );
}

/**
 * Cyprien 10 Dec: reception lets a plate in for today (a visitor with no booking, an employee in
 * another car). It joins today's list and the plate lookup, with who added it.
 */
function AddAccess({ carParkId }: { carParkId: string }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy, error } = useAction();
  const [open, setOpen] = useState(false);
  const [plate, setPlate] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  if (!canWrite) return null;
  if (!open)
    return (
      <button type="button" className="pd-btn pd-btn-s dk-ml-auto" onClick={() => setOpen(true)}>
        {t('d.b4.access.add')}
      </button>
    );
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="pd-btn pd-btn-s dk-ml-auto" onClick={() => setOpen(true)}>
        {t('d.b4.access.add')}
      </button>
      <Panel
        title={t('d.b4.access.add')}
        onClose={close}
        footer={
          <FormActions onCancel={close} cancelLabel={t('d.p8.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
            <button type="submit" form="add-access" className="pd-btn pri" disabled={busy || !plate.trim() || !name.trim()}>
              {t('d.b4.access.save')}
            </button>
          </FormActions>
        }
      >
        <form
          id="add-access"
          className="pd-stack"
          aria-label={t('d.b4.access.add')}
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run('POST /api/reception/access', { body: { carParkId, plate, name, ...(note.trim() ? { note } : {}) } });
            if (r) {
              setPlate('');
              setName('');
              setNote('');
              setOpen(false);
            }
          }}
        >
          <label className="dk-field">
            <span className="pd-k">{t('d.p8.plate')}</span>
            <input className="dk-input" required value={plate} placeholder="VD 000 000" onChange={(e) => setPlate(e.target.value)} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.b4.access.name')}</span>
            <input className="dk-input" required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.b4.access.note')}</span>
            <input className="dk-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </form>
      </Panel>
    </>
  );
}

/** Cyprien 14 Dec: tick a visitor in (the host gets a note); a tick made by mistake is taken back. */
function Arrived({ id, at }: { id: string; at?: string }) {
  const { t, lang } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy } = useAction();
  if (at)
    return (
      <span className="pd-row" data-testid="visitor-arrived">
        <span className="pd-k">{t('d.rcp.arrivedAt', { time: fmtTime(at, lang) })}</span>
        {canWrite ? (
          <button type="button" className="pd-linkbtn" disabled={busy} onClick={() => void run('POST /api/reception/visitors/:id/arrived', { params: { id }, body: { undo: true } })}>
            {t('d.rcp.undo')}
          </button>
        ) : null}
      </span>
    );
  if (!canWrite) return null;
  return (
    <button type="button" className="pd-btn pd-btn-s" disabled={busy} onClick={() => void run('POST /api/reception/visitors/:id/arrived', { params: { id }, body: {} })}>
      {t('d.rcp.arrived')}
    </button>
  );
}

function RemoveAccess({ id }: { id: string }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy } = useAction();
  if (!canWrite) return null;
  return (
    <button type="button" className="pd-btn pd-btn-s" disabled={busy} onClick={() => void run('DELETE /api/reception/access/:id', { params: { id } })}>
      {t('d.b4.access.remove')}
    </button>
  );
}

/** B5 (QW1): close an incident (it leaves the dashboard's to-do); sim-world-1: with what was done about it. */
export function CloseIncident({ id }: { id: string }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy } = useAction();
  const ask = useAskReason();
  if (!canWrite) return null;
  const close = async () => {
    const reason = await ask({ title: t('d.b5.inc.closeTitle'), note: t('d.b5.inc.closeNote'), go: t('d.b5.inc.close') });
    if (reason?.trim()) await run('POST /api/desk/incidents/:id/close', { params: { id }, body: { reason: reason.trim() } });
  };
  return (
    <>
      {' '}
      <button type="button" className="pd-btn pd-btn-s" disabled={busy} onClick={() => void close()}>
        {t('d.b5.inc.close')}
      </button>
    </>
  );
}
