/**
 * Insights review (Cyprien 14 Dec): the findings of the year, ranked (people turned away, spaces,
 * CO2, commutes to look after). A finding is a sentence with its figure; picked, its people show
 * on the map and in a table, with the screen where the desk acts on it.
 */
import type { Finding, FindingId, IdleSpaceRow, InsightsView } from '@pareto/parking/contract';
import type { CarPark, SpacePool } from '@pareto/parking';
import { DataTable, href, ListCard, type Column } from '@pareto/parking-ui';
import { useRt } from './i18n.js';

/** "308 days", "11 spaces", "102.7 t CO₂", "39 people". */
export function findingFigure(t: ReturnType<typeof useRt>['t'], f: Finding, lang: string): string {
  return t(`r.fd.unit.${f.unit}`, { n: f.figure, v: fmtN(f.figure, lang) });
}

const fmtN = (x: number, lang: string) => x.toLocaleString(`${lang}-CH`);

/** The finding's facts with numbers written for the page's language (1'332, 11.7). */
function factsOf(f: Finding, lang: string): Record<string, string | number> {
  return Object.fromEntries(Object.entries(f.facts).map(([k, x]) => [k, typeof x === 'number' ? fmtN(x, lang) : x]));
}

export function FindingList({ v, selected, onPick }: { v: InsightsView; selected: FindingId | null; onPick(id: FindingId | null): void }) {
  const { t, lang } = useRt();
  const list = v.findings ?? [];
  return (
    <section className="pd-card rp-finders" aria-label={t('r.fd.title')}>
      <h2>{t('r.fd.title')}</h2>
      {list.length === 0 ? <p className="pd-k rp-empty">{t('r.fd.none')}</p> : null}
      {list.map((f) => (
        <button key={f.id} type="button" className="rp-finder rp-finding" aria-pressed={selected === f.id} onClick={() => onPick(selected === f.id ? null : f.id)}>
          <span className="rp-finder-top">
            <span>
              <span className={`rp-kind rp-kind-${f.kind}`}>{t(`r.fd.kind.${f.kind}`)}</span> {t(`r.fd.${f.id}.title`)}
            </span>
            <b className="pd-nw">{findingFigure(t, f, lang)}</b>
          </span>
          <span className="pd-k">{t(sentenceKey(f), factsOf(f, lang))}</span>
        </button>
      ))}
    </section>
  );
}

type Row = Finding['rows'][number];

/** The finding's people (or idle spaces) and where to act on it. */
export function FindingDetail({ f, carParks, pools }: { f: Finding; carParks: CarPark[]; pools: SpacePool[] }) {
  const { t, lang } = useRt();
  const action = f.action ? <a className="pd-btn pd-btn-s" href={`#${f.action.route}`}>{t(`r.fd.act.${f.action.key}`)}</a> : null;
  if (f.id === 'idleSpaces') return <IdleSpaces f={f} carParks={carParks} pools={pools} action={action} />;
  const num = (x: unknown) => (typeof x === 'number' ? x.toLocaleString(lang === 'en' ? 'en-CH' : `${lang}-CH`) : x === null || x === undefined ? '–' : String(x));
  const cell = (key: string, r: Row) => {
    const x = r.cells[key];
    if (key === 'role') return t(`r.fd.role.${String(x)}`);
    if (key === 'reason') return t(`r.fd.reason.${String(x)}`);
    if (key === 'need') return t(`r.fd.need.${String(x)}`);
    if (key === 'why') return t(`r.fd.why.${String(x)}`);
    if (key === 'ptHome' && x === 'none') return t('r.fd.ptHome.none');
    if (key === 'shift') return t(Number(x) < 0 ? 'r.fd.shift.earlier' : 'r.fd.shift.later');
    return num(x);
  };
  const NUMERIC = new Set(['refused', 'waitlisted', 'parked', 'walk', 'overQuota', 'car', 'pt', 'changes', 'co2', 'drive', 'parkRail', 'km', 'ebike', 'climb', 'crew', 'detour', 'gap', 'ptShifted', 'pt0800']);
  const columns: Column<Row>[] = [
    { key: 'id', head: t('r.fd.col.id'), nowrap: true, cell: (r) => <a href={href('people', r.employeeId)}>{r.employeeId}</a> },
    { key: 'name', head: t('r.fd.col.name'), cell: (r) => r.name },
    ...f.columns.map((k): Column<Row> => ({ key: k, head: t(`r.fd.col.${k}`), num: NUMERIC.has(k), cell: (r) => cell(k, r) })),
  ];
  return (
    <ListCard title={t(`r.fd.${f.id}.title`)} count={t('r.people', { n: f.people })} actions={action}>
      <p className="pd-k rp-fd-note">{t(`r.fd.${f.id}.note`, factsOf(f, lang))}</p>
      {f.source ? <p className="pd-k rp-fd-note" data-testid="finding-source">{t(`r.fd.source.${f.source}`)}</p> : null}
      {f.basis ? <p className="pd-k rp-fd-note" data-testid="finding-basis">{t(`r.fd.basis.${f.basis.from}.${f.basis.mode}`, { n: fmtN(f.basis.users, lang) })}</p> : null}
      <DataTable rows={f.rows} columns={columns} rowKey={(r) => `${r.employeeId}-${String(r.cells.crew ?? '')}`} maxHeight={420} />
    </ListCard>
  );
}

function IdleSpaces({ f, carParks, pools, action }: { f: Finding; carParks: CarPark[]; pools: SpacePool[]; action: React.ReactNode }) {
  const { t, lang } = useRt();
  const cp = (id: string) => carParks.find((c) => c.id === id)?.name ?? id;
  const pool = (id?: string) => {
    const p = pools.find((x) => x.id === id);
    return p ? t(`r.fd.pool.${p.purpose ?? p.category}`) : t('r.fd.pool.releases');
  };
  const columns: Column<IdleSpaceRow>[] = [
    { key: 'carPark', head: t('r.fd.col.carPark'), cell: (r) => cp(r.carParkId) },
    { key: 'pool', head: t('r.fd.col.pool'), cell: (r) => pool(r.poolId) },
    { key: 'idle', head: t('r.fd.col.idle'), num: true, cell: (r) => (r.kind === 'pool' ? r.spaces : '–') },
    { key: 'used', head: t('r.fd.col.used'), num: true, cell: (r) => r.used },
    { key: 'rebooked', head: t('r.fd.col.rebooked'), num: true, cell: (r) => (r.kind === 'releases' ? (r.rebooked ?? 0) : '–') },
    { key: 'open', head: t('r.fd.col.open'), cell: (r) => t(r.openToDaily ? 'r.fd.yes' : 'r.fd.no') },
  ];
  return (
    <ListCard title={t('r.fd.idleSpaces.title')} count={t('r.fd.unit.spaces', { n: f.figure, v: fmtN(f.figure, lang) })} actions={action}>
      <p className="pd-k rp-fd-note">{t('r.fd.idleSpaces.note', factsOf(f, lang))}</p>
      <DataTable rows={f.idle ?? []} columns={columns} rowKey={(r) => `${r.carParkId}-${r.poolId ?? r.kind}`} />
    </ListCard>
  );
}

/** A limit learned as 0 min ("at most 0 min slower") reads as "no slower than the car". */
const SAME_SPEED = new Set(['ptInReach', 'bike']);
export function sentenceKey(f: Finding): string {
  return SAME_SPEED.has(f.id) && f.facts?.extra === 0 ? `r.fd.${f.id}.sentenceSame` : `r.fd.${f.id}.sentence`;
}
