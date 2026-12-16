/**
 * Business trips › Places (Cyprien 13 Dec): the company's customers, suppliers and other places people
 * travel to. Listed with their trips; Add a place and a row's Change open a side panel (address search,
 * cost centre, contact); Archive takes a place off the search for new trips, past trips keep it.
 * Desk, fleet manager and HR change them; the other roles read.
 */
import { useEffect, useState } from 'react';
import type { DeskPlaceRow, PlaceHit, PlaceSuggestion } from '@pareto/parking/contract';
import type { Place } from '@pareto/parking/types';
import { DataTable, FilterBar, FilterChips, FormActions, ListCard, Panel, SearchBox, Segmented, SortedBy, useApi, useI18n, useListView, useRoute, type Column } from '@pareto/parking-ui';
import { ListExport } from '../../components/ListExport.js';
import { useConfirm } from '../../components/ReasonPrompt.js';
import { useAction } from '../../lib/data.js';
import { fmtDate } from '../../lib/format.js';
import { useCanWrite } from '../../lib/roles.js';

/** The seeded addresses already end with the postcode and town: say it once. */
const addressText = (p: Place) => (p.address.includes(p.town) ? p.address : `${p.address}, ${p.town}`);

const KINDS: Place['kind'][] = ['customer', 'supplier', 'site', 'event', 'other'];

export function Places() {
  const { t, lang } = useI18n();
  const writes = [useCanWrite('fleet'), useCanWrite('config')];
  const canWrite = writes.some(Boolean);
  const confirm = useConfirm();
  const { run, error } = useAction();
  const [show, setShow] = useState<'active' | 'archived'>('active');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Place | 'new' | null>(null);
  const res = useRoute('GET /api/desk/places', { query: { ...(q.trim() ? { q: q.trim() } : {}), ...(show === 'archived' ? { archived: '1' as const } : {}) } }, { keep: true });
  const all: DeskPlaceRow[] = res.state === 'ok' ? res.data : [];
  // Tables review (TB5): the server searches, the browser sorts, filters by kind and pages.
  const view = useListView(all, {
    text: () => [],
    filter: (r) => !kind || r.place.kind === kind,
    resetKey: kind,
    sortValue: (r, k) => (k === 'name' ? r.place.name : k === 'kind' ? t(`d.pl.kind.${r.place.kind}`) : k === 'address' ? r.place.town : k === 'cc' ? r.place.costCentre : k === 'trips' ? r.trips : k === 'last' ? r.lastTripOn : null),
  });
  const rows = view.kept;
  const archive = async (p: Place, archived: boolean) => {
    if (archived && !(await confirm({ title: t('d.pl.archiveQ', { name: p.name }), note: t('d.pl.archiveSub'), go: t('d.pl.archive') }))) return;
    await run('PUT /api/places/:id', { params: { id: p.id }, body: { archived } });
  };
  const contactText = (p: Place) => [p.contact?.name, p.contact?.phone, p.contact?.email].filter(Boolean).join(' · ');
  const columns: Column<DeskPlaceRow>[] = [
    { key: 'name', sort: 'name', head: t('d.pl.col.name'), cell: (r) => <strong>{r.place.name}</strong>, minWidth: 180 },
    { key: 'kind', sort: 'kind', head: t('d.pl.col.kind'), cell: (r) => <span className="pd-pill">{t(`d.pl.kind.${r.place.kind}`)}</span> },
    { key: 'address', sort: 'address', head: t('d.pl.col.address'), cell: (r) => addressText(r.place), minWidth: 220 },
    { key: 'cc', sort: 'cc', head: t('d.pl.col.costCentre'), cell: (r) => r.place.costCentre ?? '–' },
    { key: 'contact', head: t('d.pl.col.contact'), cell: (r) => contactText(r.place) || '–', minWidth: 160 },
    { key: 'trips', sort: 'trips', num: true, head: t('d.pl.col.trips'), cell: (r) => (r.upcoming ? `${r.trips} · ${t('d.pl.upcoming', { n: r.upcoming })}` : String(r.trips)) },
    { key: 'last', sort: 'last', firstDir: 'desc', head: t('d.pl.col.last'), cell: (r) => (r.lastTripOn ? fmtDate(r.lastTripOn, lang) : '–') },
  ];
  const exportCols = [
    { key: 'place.name', label: t('d.pl.col.name') },
    { key: 'place.kind', label: t('d.pl.col.kind') },
    { key: 'place.address', label: t('d.pl.col.address') },
    { key: 'place.town', label: t('d.col.town') },
    { key: 'place.costCentre', label: t('d.pl.col.costCentre') },
    { key: 'place.contact.name', label: t('d.pl.col.contact') },
    { key: 'place.contact.phone', label: t('d.tb.phone') },
    { key: 'place.contact.email', label: t('d.col.email') },
    { key: 'trips', label: t('d.pl.col.trips') },
    { key: 'upcoming', label: t('d.tb.upcoming') },
    { key: 'lastTripOn', label: t('d.pl.col.last') },
  ];
  const values = Object.fromEntries(KINDS.map((k) => [`place.kind.${k}`, t(`d.pl.kind.${k}`)]));
  return (
    <>
      <ListCard
        title={t(show === 'archived' ? 'd.pl.archivedTitle' : 'd.pl.title')}
        count={rows.length}
        busy={res.state === 'loading' || (res.state === 'ok' && !!res.stale)}
        footer={view.pager}
        note={<SortedBy sort={view.sort} columns={columns} />}
        actions={
          canWrite ? (
            <button type="button" className="pd-btn pd-btn-s" onClick={() => setEditing('new')}>
              {t('d.pl.add')}
            </button>
          ) : undefined
        }
        filters={
          <FilterBar
            end={
              <>
                <Segmented label={t('d.pl.title')} size="s" value={show} onChange={(v) => setShow(v as 'active' | 'archived')} items={[{ id: 'active', label: t('d.pl.show.active') }, { id: 'archived', label: t('d.pl.show.archived') }]} />
                <ListExport list="places" file="places" query={{ ...(q.trim() ? { q: q.trim() } : {}), ...(show === 'archived' ? { archived: '1' } : {}) }} total={rows.length} view={exportCols} values={values} {...(rows.length < all.length ? { ids: rows.map((r) => r.place.id) } : {})} />
              </>
            }
          >
            <SearchBox value={q} onChange={setQ} placeholder={t('d.pl.search')} label={t('d.pl.search')} testId="places-search" />
            <FilterChips
              label={t('d.pl.kindFilter')}
              value={kind}
              onChange={(v) => setKind(String(v))}
              items={[{ id: '', label: t('d.pl.all'), count: all.length }, ...KINDS.filter((k) => all.some((r) => r.place.kind === k)).map((k) => ({ id: k, label: t(`d.pl.kind.${k}`), count: all.filter((r) => r.place.kind === k).length }))]}
            />
          </FilterBar>
        }
      >
        {error ? <p className="pd-error pd-pad">{error}</p> : null}
        {res.state === 'error' ? <p className="pd-error pd-pad">{res.error.message}</p> : null}
        <DataTable<DeskPlaceRow>
          rows={view.rows}
          rowKey={(r) => r.place.id}
          empty={t(show === 'archived' ? 'd.pl.noneArchived' : 'd.pl.none')}
          {...(canWrite ? { onRowClick: (r: DeskPlaceRow) => setEditing(r.place) } : {})}
          columns={columns}
          sort={view.sort}
          onSort={view.setSort}
          {...(canWrite
            ? {
                actions: (r: DeskPlaceRow) => [
                  { label: t('d.pl.change'), onClick: () => setEditing(r.place) },
                  r.place.archivedOn ? { label: t('d.pl.restore'), onClick: () => void archive(r.place, false) } : { label: t('d.pl.archive'), danger: true, onClick: () => void archive(r.place, true) },
                ],
              }
            : {})}
        />
      </ListCard>
      {editing ? <PlaceForm place={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}
    </>
  );
}

type Draft = { name: string; kind: Place['kind']; address: string; town: string; location: Place['location'] | null; costCentre: string; contactName: string; contactPhone: string; contactEmail: string };

const draftOf = (p: Place | null): Draft => ({
  name: p?.name ?? '',
  kind: p?.kind ?? 'customer',
  address: p?.address ?? '',
  town: p?.town ?? '',
  location: p?.location ?? null,
  costCentre: p?.costCentre ?? '',
  contactName: p?.contact?.name ?? '',
  contactPhone: p?.contact?.phone ?? '',
  contactEmail: p?.contact?.email ?? '',
});

/** "Rue de Neuchâtel 25, 1400 Yverdon-les-Bains" → street and "1400 Yverdon-les-Bains". */
function splitLabel(s: PlaceSuggestion): { address: string; town: string } {
  const parts = s.label.split(',').map((x) => x.trim());
  const town = s.detail?.trim() || (parts.length > 1 ? parts.slice(1).join(', ') : s.town);
  return { address: parts[0] ?? s.label, town: town || s.town };
}

function PlaceForm({ place, onDone }: { place: Place | null; onDone(): void }) {
  const { t } = useI18n();
  const { client } = useApi();
  const { run, busy, error } = useAction();
  const [d, setD] = useState<Draft>(() => draftOf(place));
  const [find, setFind] = useState('');
  const [hits, setHits] = useState<PlaceSuggestion[]>([]);
  const set = (x: Partial<Draft>) => setD((v) => ({ ...v, ...x }));
  // The same search as the trip planner: Paths, then the geocoder; only addresses are offered here.
  useEffect(() => {
    const text = find.trim();
    if (text.length < 3) return setHits([]);
    let live = true;
    const timer = setTimeout(() => {
      client
        .call('GET /api/places', { query: { q: text } })
        .then((r: PlaceHit[]) => live && setHits(r.flatMap((h) => (h.address ? [h.address] : [])).slice(0, 6)))
        .catch(() => live && setHits([]));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [find, client]);
  const pick = (s: PlaceSuggestion) => {
    set({ ...splitLabel(s), location: s.location });
    setFind('');
    setHits([]);
  };
  const contact = { name: d.contactName.trim(), phone: d.contactPhone.trim(), email: d.contactEmail.trim() };
  const save = async () => {
    const body = {
      name: d.name.trim(),
      kind: d.kind,
      address: d.address.trim(),
      town: d.town.trim(),
      costCentre: d.costCentre.trim(),
      contact,
      // Typing the address clears the point: the API looks the new address up.
      ...(d.location ? { location: d.location } : {}),
    };
    const ok = place ? await run('PUT /api/places/:id', { params: { id: place.id }, body }) : await run('POST /api/places', { body });
    if (ok) onDone();
  };
  const ready = d.name.trim() && d.address.trim() && d.town.trim();
  return (
    <Panel
      title={place ? t('d.pl.change') : t('d.pl.add')}
      {...(place ? { sub: place.name } : {})}
      onClose={onDone}
      testId="place-form"
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
          <button type="submit" form="place-form" className="pd-btn pri" disabled={busy || !ready}>
            {t('d.pl.f.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="place-form"
        className="pd-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void save();
        }}
      >
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.name')}</span>
          <input className="dk-input" required value={d.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.kind')}</span>
          <select className="pd-select" value={d.kind} onChange={(e) => set({ kind: e.target.value as Place['kind'] })}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`d.pl.kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.find')}</span>
          <input className="dk-input" type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-describedby="place-find-hint" />
          <span className="pd-k" id="place-find-hint">
            {t('d.pl.f.findHint')}
          </span>
        </label>
        {hits.length ? (
          <ul className="pd-stack pd-stack-1" aria-label={t('d.pl.f.find')}>
            {hits.map((h) => (
              <li key={`${h.label}-${h.location.lat}-${h.location.lon}`}>
                <button type="button" className="pd-linkbtn" onClick={() => pick(h)}>
                  {h.label}
                  {h.detail ? ` · ${h.detail}` : ''}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.address')}</span>
          <input className="dk-input" required value={d.address} onChange={(e) => set({ address: e.target.value, location: null })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.town')}</span>
          <input className="dk-input" required value={d.town} onChange={(e) => set({ town: e.target.value, location: null })} />
        </label>
        <span className="pd-k">{d.location ? `${t('d.pl.f.located')}: ${d.location.lat.toFixed(4)}, ${d.location.lon.toFixed(4)}` : t('d.pl.f.notLocated')}</span>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.costCentre')}</span>
          <input className="dk-input" value={d.costCentre} onChange={(e) => set({ costCentre: e.target.value })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.contactName')}</span>
          <input className="dk-input" value={d.contactName} onChange={(e) => set({ contactName: e.target.value })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.contactPhone')}</span>
          <input className="dk-input" type="tel" value={d.contactPhone} onChange={(e) => set({ contactPhone: e.target.value })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.pl.f.contactEmail')}</span>
          <input className="dk-input" type="email" value={d.contactEmail} onChange={(e) => set({ contactEmail: e.target.value })} />
        </label>
      </form>
    </Panel>
  );
}
