import { useEffect, useRef, useState } from 'react';
import type { GeocodeQuality, Segment } from '@pareto/parking';
import { DOUBT_ORDER, type EmployeeList, type EmployeeRow, type FixQueueItem, type LeaveResult, type UploadColumn, type UploadResult } from '@pareto/parking/contract';
import { ClearFilters, DataAge, DataTable, FilterBar, FilterChips, FilterMenu, PAGE_SIZE, Pager, SearchBox, href, ScreenHead, Show, Tabs, useI18n, useRoute, DateField, formatChf, FileInput, type Column } from '@pareto/parking-ui';
import { parseSort, RATIO_BANDS, sortParam, type RatioBand } from '@pareto/parking/contract';
import { ListExport } from '../components/ListExport.js';
import { AskAddress, CorrectAddress } from '../components/CorrectAddress.js';
import { FileButton } from '../reports/parts.js';
import { useAction, useCompany, useStaff } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';
import { useModules } from '../lib/modules.js';
import { PersonName } from '../components/InboxM5.js';
import { fmtDate, fmtNum } from '../lib/format.js';
import { columnFromHr, guessColumn, guessMapping, NEEDED_COLUMNS, uploadLines } from '../lib/upload.js';
import { mappingProblems } from '@pareto/parking/contract';
import { companyConfigOf, fmtRatio } from '@pareto/parking';

const QUALITIES: GeocodeQuality[] = ['exact', 'street', 'locality', 'failed'];
const QUALITY_COLOUR: Record<GeocodeQuality, string> = { exact: 'var(--accent)', street: 'var(--seq-2, #7CA3D6)', locality: 'var(--signal)', failed: '#C98A62' };
const SEGMENTS: Segment[] = ['goodPt', 'cycling', 'noAlternative'];
const COLUMNS: UploadColumn[] = ['id', 'firstName', 'lastName', 'email', 'language', 'site', 'department', 'costCentre', 'address', 'postcode', 'town', 'contractPct', 'grade', 'hiredOn', 'leavesOn', 'shift', 'workdays', 'start', 'end', 'onCall', 'shiftWork', 'companyCar', 'reducedMobility', 'plate', 'ignore'];
const PAGE = PAGE_SIZE;

/** A6: the staff list, with tabs Staff / Addresses to check / Upload (N5). A name opens the person page. */
export function Employees({ tab }: { tab?: string }) {
  const { t, lang } = useI18n();
  const all = useRoute('GET /api/employees', { query: { pageSize: 1 } });
  const queue = useRoute('GET /api/geocode/queue', {});
  const readOnly = !useCanWrite('employees');
  const view = tab === 'addresses' || tab === 'upload' ? tab : 'staff';
  return (
    <>
      <ScreenHead
        id="A6"
        title={t('d.employees.title')}
        sub={all.state === 'ok' ? t('d.employees.sub', { n: fmtNum(all.data.total, lang) }) : '\u00a0'}
        actions={readOnly ? <span className="pd-k">{t('d.ro.employees')}</span> : null}
      />
      <Tabs
        label={t('d.employees.title')}
        value={view}
        items={[
          { id: 'staff', label: t('d.employees.staff'), href: href('employees') },
          { id: 'addresses', label: t('d.b3.emp.addresses'), href: href('employees', 'addresses'), ...(queue.state === 'ok' ? { count: queue.data.length } : {}) },
          ...(readOnly ? [] : [{ id: 'upload', label: t('d.b3.emp.upload'), href: href('employees', 'upload') }]),
        ]}
      />
      {view === 'upload' ? (
        <>
          <section className="pd-card dk-steps" aria-label={t('d.employees.steps')}>
            {[1, 2, 3, 4].map((n) => (
              <div key={n}>
                <span className="dk-num-badge">{n}</span>
                <span>
                  <b>{t(`d.employees.step${n}`)}</b> <span className="pd-k">{t(`d.employees.step${n}d`)}</span>
                </span>
              </div>
            ))}
          </section>
          <Upload onClose={() => (location.hash = href('employees').slice(1))} />
        </>
      ) : null}
      {view === 'addresses' ? (
        <div className="dk-split">
          <Show res={all}>{(l) => <Quality l={l} />}</Show>
          <Show res={queue}>{(q) => <FixQueue q={q} readOnly={readOnly} />}</Show>
        </div>
      ) : null}
      {view === 'staff' ? <StaffTable /> : null}
    </>
  );
}

function Quality({ l }: { l: EmployeeList }) {
  const { t, lang } = useI18n();
  const total = Math.max(1, QUALITIES.reduce((a, q) => a + l.byQuality[q], 0));
  return (
    <section className="pd-card" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2>{t('d.employees.quality')}</h2>
      <div className="pd-bar" style={{ height: 14 }} aria-hidden="true">
        {QUALITIES.map((q) => (
          <span key={q} style={{ width: `${(l.byQuality[q] / total) * 100}%`, background: QUALITY_COLOUR[q] }} />
        ))}
      </div>
      <div className="dk-dl">
        {QUALITIES.map((q) => (
          <Pair key={q} k={<><span className="dk-swatch" style={{ background: QUALITY_COLOUR[q] }} /> {t(`d.qualityLong.${q}`)}</>} v={<b>{fmtNum(l.byQuality[q], lang)}</b>} />
        ))}
        {l.farFromTown ? <Pair k={<span className="pd-error">{t('d.b2.emp.far')}</span>} v={<b>{fmtNum(l.farFromTown, lang)}</b>} /> : null}
      </div>
    </section>
  );
}

function Pair({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <>
      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{k}</span>
      <span style={{ textAlign: 'right' }}>{v}</span>
    </>
  );
}

function FixQueue({ q, readOnly }: { q: FixQueueItem[]; readOnly: boolean }) {
  const { t } = useI18n();
  const company = useCompany();
  const canWrite = useCanWrite('employees');
  // AQ2: "Check" opens the one desk address panel (no inline map).
  const [open, setOpen] = useState<FixQueueItem | null>(null);
  // AG4: people picked to ask (AG3), and the filter.
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [filter, setFilter] = useState<'all' | 'open' | 'asked' | 'answered'>('all');
  // Run 5 C-02: asked and answered are their own group, not "Not asked".
  const shown = q.filter((f) => (filter === 'asked' ? !!f.ask : filter === 'answered' ? !f.ask && !!f.answered : filter === 'open' ? !f.ask && !f.answered : true));
  const toggle = (id: string) => setSel((x) => {
    const n = new Set(x);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const askable = shown.filter((f) => !f.ask);
  const parkingOn = useModules().parking;
  return (
    <section className="pd-card" style={{ flex: '2 1 480px', minWidth: 0, padding: 0, overflow: 'hidden' }} aria-labelledby="fix" data-testid="addresses-to-check">
      {open ? <CheckAddress employeeId={open.employeeId} name={open.name ?? open.employeeId} onClose={() => setOpen(null)} /> : null}
      {asking ? <AskAddress employeeIds={[...sel]} label={t('d.ag.askMany', { n: sel.size })} onClose={(done) => (setAsking(false), done && setSel(new Set()))} /> : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', padding: '14px 16px 8px' }}>
        <h2 id="fix">
          {t('d.employees.fix')} <span className="pd-k">{q.length}</span>
        </h2>
        <span className="pd-k">{t(parkingOn ? 'd.employees.fixHint' : 'd.mo.employees.fixHint')}</span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '0 16px 8px' }}>
        <select className="pd-select" aria-label={t('d.ag.filter')} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">{t('d.ag.filter.all', { n: q.length })}</option>
          <option value="open">{t('d.ag.filter.open', { n: q.filter((f) => !f.ask && !f.answered).length })}</option>
          <option value="asked">{t('d.ag.filter.asked', { n: q.filter((f) => !!f.ask).length })}</option>
          <option value="answered">{t('d.r3.ag.filter.answered', { n: q.filter((f) => !f.ask && !!f.answered).length })}</option>
        </select>
        {canWrite && !readOnly ? (
          <>
            <button type="button" className="pd-btn" disabled={!askable.length} onClick={() => setSel(new Set(askable.map((f) => f.employeeId)))}>
              {t('d.ag.pickAll', { n: askable.length })}
            </button>
            <button type="button" className="pd-btn pri" disabled={!sel.size} onClick={() => setAsking(true)} data-testid="ask-selected">
              {t('d.ag.askMany', { n: sel.size })}
            </button>
          </>
        ) : null}
        <FileButton route="GET /api/exports/address-corrections.xlsx" args={{ query: {} }} file="address-corrections.xlsx" title={t('d.ag.exportHint')}>
          {t('d.ag.export')}
        </FileButton>
      </div>
      <div style={{ overflowX: 'auto', maxHeight: 520 }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>
                <span className="dk-sr">{t('d.ag.pick')}</span>
              </th>
              <th>{t('d.ag.person')}</th>
              <th>{t('d.employees.inFile')}</th>
              <th>{t('d.ag.reason')}</th>
              <th>{t('d.ag.status')}</th>
              <th>
                <span className="dk-sr">{t('d.rounds.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((f) => (
              <FixRow
                key={f.employeeId}
                f={f}
                picked={sel.has(f.employeeId)}
                onPick={() => toggle(f.employeeId)}
                readOnly={readOnly || !canWrite}
                onOpen={() => setOpen(f)}
              />
            ))}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={6} className="pd-k">
                  {t('d.employees.noFix')}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Why a home is on the list, in words: the doubts first, else how far the match went. */
function reasonOf(f: FixQueueItem, t: (k: string, p?: Record<string, string | number>) => string): string {
  const far = f.farFromTownKm ? t('d.b2.emp.farKm', { km: f.farFromTownKm, town: f.matched ?? '' }) : null;
  const doubts = [...DOUBT_ORDER].filter((d) => f.doubts?.includes(d) && !(far && d === 'farFromTown')).map((d) => t(`d.ag.doubt.${d}`));
  if (far || doubts.length) return [...(far ? [far] : []), ...doubts].join(' · ');
  return t(`d.qualityLong.${f.quality}`);
}

function FixRow({ f, picked, onPick, readOnly, onOpen }: { f: FixQueueItem; picked: boolean; onPick(): void; readOnly: boolean; onOpen(): void }) {
  const { t, lang } = useI18n();
  return (
    <>
      <tr>
        <td>{readOnly || f.ask ? null : <input type="checkbox" checked={picked} onChange={onPick} aria-label={t('d.ag.pickOne', { name: f.name ?? f.employeeId })} />}</td>
        <td style={{ whiteSpace: 'nowrap' }}>
          <a href={`#people/${f.employeeId}`}>{f.name ?? f.employeeId}</a>
          {f.inOpenRound ? <span className="pd-k" style={{ display: 'block' }}>{t('d.ag.inRound')}</span> : null}
        </td>
        <td>{f.address}</td>
        <td>
          <span className="pd-pill" style={f.quality === 'street' && !f.doubts?.length ? { background: 'var(--accent-tint)', color: 'var(--accent-dark)' } : { background: 'var(--signal-tint)', color: 'var(--signal)' }}>
            {reasonOf(f, t)}
          </span>
        </td>
        <td className="pd-k" style={{ whiteSpace: 'nowrap' }}>
          {f.ask
            ? t(f.ask.remindedAt ? 'd.ag.askedReminded' : 'd.ag.askedOn', { date: fmtDate(f.ask.createdAt.slice(0, 10), lang), due: fmtDate(f.ask.dueOn, lang) })
            : f.answered
              ? t(`d.r3.ag.answered.${f.answered.answer ?? 'confirmed'}`, { date: fmtDate((f.answered.answeredAt ?? f.answered.createdAt).slice(0, 10), lang) })
              : t('d.ag.notAsked')}
        </td>
        <td style={{ textAlign: 'right' }}>
          {readOnly ? null : (
            <button type="button" className="pd-btn" style={{ whiteSpace: 'nowrap' }} onClick={onOpen} data-testid="fix-check">
              {t('d.ac2.check')}
            </button>
          )}
        </td>
      </tr>
    </>
  );
}

/** AQ2: the person's full home on record, then the desk address panel. */
function CheckAddress({ employeeId, name, onClose }: { employeeId: string; name: string; onClose(): void }) {
  const r = useRoute('GET /api/employees/:id', { params: { id: employeeId } });
  if (r.state !== 'ok') return null;
  return <CorrectAddress employeeId={employeeId} name={name} home={r.data.employee.home} onClose={onClose} />;
}

/** Upload: paste or pick a CSV, map its columns (guessed, then the desk's), check, then send. */
/** The staff upload (A6); the onboarding wizard (T16) shows it too. Columns start from the company's HR mapping. */
export function Upload({ onClose }: { onClose(): void }) {
  const { t, lang } = useI18n();
  const [csv, setCsv] = useState('');
  const [mapping, setMapping] = useState<Record<string, UploadColumn>>({});
  const [result, setResult] = useState<{ r: UploadResult; dryRun: boolean } | null>(null);
  // T13: a whole staff list makes the people missing from it leave on a day the desk picks.
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const [fullList, setFullList] = useState(false);
  const [leaveOn, setLeaveOn] = useState('');
  const { run, busy, error } = useAction();
  const { names } = useStaff();
  const company = useCompany();
  const hrFields = company ? companyConfigOf(company.company).hrFields : {};
  const head = (csv.split(/\r?\n/)[0] ?? '').split(/[;,]/).map((h) => h.trim()).filter(Boolean);
  const sample = (csv.split(/\r?\n/)[1] ?? '').split(/[;,]/).map((x) => x.trim());
  const read = (text: string) => {
    setCsv(text);
    const h = (text.split(/\r?\n/)[0] ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    setMapping(guessMapping(h, (x) => columnFromHr(x, hrFields) ?? guessColumn(x)));
    setResult(null);
  };
  const send = async (dryRun: boolean) => {
    setResult(null);
    const r = await run('POST /api/employees/upload', { body: { csv, mapping, dryRun, ...(fullList ? { fullList, missingLeaveOn: leaveOn || today } : {}) } }, { refresh: !dryRun });
    if (r) setResult({ r, dryRun });
  };
  // A company with one site needs no site column (the API's rule since 10 Dec).
  const missing = NEEDED_COLUMNS.filter((c) => !(c === 'site' && company?.sites.length === 1) && !Object.values(mapping).includes(c));
  // B2 (Y16): one field per column.
  const twice = mappingProblems(mapping);
  const lines = result ? uploadLines(csv, result.r.mapping, result.r.errors, (id) => id in names, result.r.lines) : [];
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-label={t('d.employees.upload')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <h2>{t('d.employees.upload')}</h2>
        <button type="button" className="pd-linkbtn" onClick={onClose}>
          {t('d.close')}
        </button>
      </div>
      <div className="dk-field">
        <span className="pd-k">{t('d.employees.pickFile')}</span>
        <FileInput
          accept=".csv,text/csv"
          onFiles={async (f) => {
            const file = f[0];
            if (file) read(await file.text());
          }}
        />
      </div>
      <label className="dk-field">
        <span className="pd-k">{t('d.employees.paste')}</span>
        <textarea className="dk-input" rows={4} value={csv} placeholder="id;prénom;nom;site;département;adresse;npa;localité;taux" onChange={(e) => read(e.target.value)} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }} />
      </label>
      {head.length ? (
        <fieldset className="dk-fieldset">
          <legend className="pd-k">{t('d.employees.mapping')}</legend>
          {/* Run 5 C-05: one line per file column (its first value, then the field it fills), not a grid of selects. */}
          <table className="pd-table dk-mapping" data-testid="upload-mapping">
            <thead>
              <tr>
                <th>{t('d.r3.up.fileColumn')}</th>
                <th>{t('d.r3.up.example')}</th>
                <th>{t('d.r3.up.field')}</th>
              </tr>
            </thead>
            <tbody>
              {head.map((h, i) => (
                <tr key={h}>
                  <td>
                    <code>{h}</code>
                  </td>
                  <td className="pd-k">{sample[i] || '–'}</td>
                  <td>
                    <select className="pd-select" aria-label={t('d.r3.up.fieldOf', { col: h })} value={mapping[h] ?? 'ignore'} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value as UploadColumn })}>
                      {COLUMNS.map((c) => (
                        <option key={c} value={c} disabled={c !== 'ignore' && c !== mapping[h] && Object.entries(mapping).some(([k, v]) => k !== h && v === c)}>
                          {t(`d.col.${c}`)}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <span className="pd-k">{t('d.r3.up.keep')}</span>
          {missing.length ? <span className="pd-error">{t('d.employees.missing', { cols: missing.map((c) => t(`d.col.${c}`)).join(', ') })}</span> : null}
          {twice.map((d) => (
            <span key={d.column} className="pd-error" style={{ display: 'block' }}>
              {t('d.b2.up.twice', { headers: d.headers.join(', '), col: t(`d.col.${d.column}`) })}
            </span>
          ))}
        </fieldset>
      ) : null}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={fullList}
            onChange={(e) => {
              setFullList(e.target.checked);
              setResult(null);
            }}
          />
          {t('d.up.fullList')}
        </label>
        {fullList ? (
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className="pd-k">{t('d.up.leaveOn')}</span>
            <DateField
              className="dk-input"
              value={leaveOn || today}
              onChange={(e) => {
                setLeaveOn(e.target.value);
                setResult(null);
              }}
            />
          </label>
        ) : null}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="pd-btn" disabled={busy || !csv.trim()} onClick={() => send(true)}>
          {t('d.employees.check')}
        </button>
        <button type="button" className="pd-btn pri" disabled={busy || !csv.trim() || missing.length > 0 || twice.length > 0} onClick={() => send(false)}>
          {(result?.dryRun ? (result.r.diff?.leaving.length ?? 0) : 0) ? t('d.up.confirmLeave', { n: (result?.dryRun ? (result.r.diff?.leaving.length ?? 0) : 0) }) : t('d.employees.send')}
        </button>
      </div>
      {error ? <p className="pd-error">{error}</p> : null}
      {result ? (
        <div className="dk-note" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>{t(result.dryRun ? 'd.up.checked' : 'd.up.sent')}</b>
          <span>
            {t(result.dryRun ? 'd.up.wouldResult' : 'd.employees.result', { rows: fmtNum(result.r.rows, lang), added: result.r.added, updated: result.r.updated, errors: result.r.errors.length })}
          </span>
          <div className="pd-k">{[...(result.r.toLocate ? [t('d.b4.up.toLocate', { n: fmtNum(result.r.toLocate, lang) })] : []), ...QUALITIES.filter((q) => result.r.geocoded[q] > 0).map((q) => `${t(`d.qualityLong.${q}`)} ${result.r.geocoded[q]}`)].join(' · ')}</div>
          {result.r.diff ? <UploadDiff diff={result.r.diff} fullList={fullList} /> : null}
          {result.r.warnings?.length ? (
            <details open={result.r.warnings.length <= 10}>
              <summary style={{ fontWeight: 600 }}>{t('d.b2.up.warnings', { n: new Set(result.r.warnings.map((w) => w.line)).size })}</summary>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18, maxHeight: 220, overflowY: 'auto' }} data-testid="upload-warnings">
                {result.r.warnings.map((w, i) => (
                  <li key={i}>
                    <span className="pd-k">{t('d.up.line')} {w.line}: </span>
                    {t(`d.b2.up.w.${w.kind}`, w.params)}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {result.r.addressesMoved ? <span className="pd-k">{t('d.ag.up.moved', { n: result.r.addressesMoved })}</span> : null}
          {result.r.addressesKept?.length ? (
            <details open={result.r.addressesKept.length <= 10}>
              <summary style={{ fontWeight: 600 }}>{t('d.ag.up.kept', { n: result.r.addressesKept.length })}</summary>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18, maxHeight: 220, overflowY: 'auto' }} data-testid="upload-addresses-kept">
                {result.r.addressesKept.map((k) => (
                  <li key={k.line}>
                    <span className="pd-k">{t('d.up.line')} {k.line}: </span>
                    {t(`d.ag.up.why.${k.why}`, { file: k.file, record: k.record })}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {result.r.hrFieldsMapped?.length ? <span className="pd-k">{t('d.b2.up.hrMapped', { fields: result.r.hrFieldsMapped.map((k) => t(`d.onb.hr.${k}`)).join(', ') })}</span> : null}
          {result.r.errors.filter((x) => x.line <= 1).map((x, i) => (
            <span key={i} className="pd-error">
              {x.message}
            </span>
          ))}
          {lines.length ? (
            <div style={{ overflowX: 'auto', maxHeight: 320 }}>
              <table className="pd-table" aria-label={t('d.up.lines')}>
                <thead>
                  <tr>
                    <th className="num">{t('d.up.line')}</th>
                    <th>Id</th>
                    <th>{t('d.col.employee')}</th>
                    <th>{t('d.up.outcome')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((x) => (
                    <tr key={x.line}>
                      <td className="num">{x.line}</td>
                      <td>{x.id || '–'}</td>
                      <td>{x.name || '–'}</td>
                      <td className={x.outcome === 'error' ? 'pd-error' : undefined}>
                        {x.outcome === 'error' ? x.message : t(`d.up.${x.outcome}${result.dryRun ? 'Would' : ''}`)}
                        {/* W2 (run 5 O-02): a line with a warning (same e-mail, odd plate) says so in the table too. */}
                        {(result.r.warnings ?? [])
                          .filter((w) => w.line === x.line)
                          .map((w, i) => (
                            <div key={i} className="pd-k" style={{ color: 'var(--signal)' }}>
                              {t(`d.b2.up.w.${w.kind}`, w.params)}
                            </div>
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** T13: who joins and who leaves with the file ("3 join, 3 leave"), before it is applied. */
function UploadDiff({ diff, fullList }: { diff: NonNullable<UploadResult['diff']>; fullList: boolean }) {
  const { t, lang } = useI18n();
  const { names } = useStaff();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <b>{t('d.up.diff', { join: diff.joining.length, leave: diff.leaving.length })}</b>
      {diff.joining.length ? (
        <span>
          <span className="pd-k">{t('d.up.joinList')}: </span>
          {diff.joining.map((p) => `${p.name || p.employeeId}${p.on ? ` (${t('d.up.firstDay', { day: fmtDate(p.on, lang) })})` : ''}`).join(', ')}
        </span>
      ) : null}
      {diff.leaving.length ? (
        <span>
          <span className="pd-k">{t('d.up.leaveList')}: </span>
          {diff.leaving
            .map((p) => `${names[p.employeeId] ?? p.name} (${[p.on ? t('d.up.lastDay', { day: fmtDate(p.on, lang) }) : '', p.missing ? t('d.up.notInFile') : '', (p.holds ?? []).map((h) => t(`d.grant.${h}`)).join(', ')].filter(Boolean).join(' · ')})`)
            .join(', ')}
        </span>
      ) : null}
      {!fullList && diff.notInList > 0 ? <span className="pd-k">{t('d.up.notInList', { n: diff.notInList })}</span> : null}
    </div>
  );
}

/** T13: a joiner's first day or a leaver's last day, next to the name. */
function EmploymentPill({ e, today }: { e: EmployeeRow['employment']; today: string }) {
  const { t, lang } = useI18n();
  if (!e) return null;
  const pill = (text: string, tone: 'join' | 'leave') => (
    <span className="pd-pill" style={tone === 'join' ? { background: 'var(--accent-tint)', color: 'var(--accent-dark)' } : { background: 'var(--signal-tint)', color: 'var(--signal)' }}>
      {text}
    </span>
  );
  if (e.to) return pill(t(e.to < today ? 'd.emp.left' : 'd.emp.leaves', { day: fmtDate(e.to, lang) }), 'leave');
  if (e.from && e.from > today) return pill(t('d.emp.starts', { day: fmtDate(e.from, lang) }), 'join');
  return null;
}

/** T13: the desk sets the last working day HR gave, after seeing what it changes. */
export function LeavePanel({ id, current }: { id: string; current?: string }) {
  const { t, l, lang } = useI18n();
  // B5 (Q2): HR sets last days (staff records).
  const readOnly = !useCanWrite('employees');
  const roWhy = readOnly ? t('d.ro.employees') : undefined;
  const company = useCompany();
  const [day, setDay] = useState(current ?? '');
  const [res, setRes] = useState<LeaveResult | null>(null);
  const { run, busy, error } = useAction();
  const cp = (x: string) => company?.carParks.find((c) => c.id === x)?.name ?? x;
  const go = async (dryRun: boolean) => {
    const r = await run('POST /api/employees/:id/leave', { params: { id }, body: { lastDay: day, dryRun } }, { refresh: !dryRun });
    if (r) setRes(r);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
      <b>{t('d.leave.title')}</b>
      <span className="pd-k">{t('d.leave.hint')}</span>
      <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <DateField className="dk-input" aria-label={t('d.leave.title')} value={day} onChange={(e) => (setDay(e.target.value), setRes(null))} />
        <button type="button" className="pd-btn" disabled={busy || !day} onClick={() => go(true)}>
          {t('d.leave.check')}
        </button>
        {res?.dryRun ? (
          <button type="button" className="pd-btn pri" disabled={busy || readOnly} title={roWhy} onClick={() => go(false)}>
            {t('d.leave.apply')}
          </button>
        ) : null}
      </span>
      {error ? <p className="pd-error">{error}</p> : null}
      {res ? (
        <div className="dk-note" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <b>{res.dryRun ? t('d.leave.would') : t('d.leave.done', { day: fmtDate(res.lastDay, lang) })}</b>
          {res.notWorkingDay ? (
            <span className="pd-error" data-testid="leave-not-working">
              {t(`d.b6.notWorking.${res.notWorkingDay.why}`, { day: dayLong(res.lastDay, lang), before: dayLong(res.notWorkingDay.workingDayBefore, lang) })}
            </span>
          ) : null}
          <span>
            {t('d.leave.grants', { n: res.grantsEnded.length })} · {t('d.leave.closed', { n: res.requestsClosed.length })} · {t('d.leave.shortened', { n: res.requestsShortened.length })} · {t('d.leave.bookings', { n: res.bookingsCancelled })}
          </span>
          {/* B6 (Y8): each grant and request the last day touches, by name, with what a subsidy still pays. */}
          {res.named?.length ? (
            <ul style={{ margin: 0, paddingLeft: 18 }} data-testid="leave-named">
              {res.named.map((x) => (
                <li key={`${x.kind}-${x.id}`}>
                  {t('d.b6.named', { offer: l(x.offerName), from: x.from ? dayLong(x.from, lang) : '', to: x.to ? dayLong(x.to, lang) : '' })}: {t(`d.b6.change.${x.change}`, { day: x.on ? dayLong(x.on, lang) : '' })}
                  {x.pay ? ` · ${t(`d.b6.pays.${x.pay.per}`, { chf: formatChf(x.pay.heldChf, lang, Number.isInteger(x.pay.heldChf) ? {} : { decimals: 2 }), rate: formatChf(x.pay.rateChf, lang) })}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          {res.freed.map((f, i) => (
            <span key={i}>{f.from ? t('d.leave.freedFrom', { cp: cp(f.carParkId), day: fmtDate(f.from, lang) }) : t('d.leave.freedDay', { cp: cp(f.carParkId), day: fmtDate(f.date, lang) })}</span>
          ))}
          {res.promoted.map((p) => (
            <span key={p.requestId}>
              <a href={href('requests', p.requestId)}>{t('d.leave.promoted', { name: p.name, day: fmtDate(p.from ?? p.date, lang) })}</a>
            </span>
          ))}
          {!res.dryRun && res.freed.some((f) => f.from) && !res.promoted.some((p) => p.from) ? <span className="pd-k">{t('d.leave.nobody')}</span> : null}
          {res.dryRun ? <span style={{ fontWeight: 600 }}>{t('d.leave.noUndo')}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Everyone, filtered by site, segment, address, PT/car ratio or a search; sorted by any column head;
 * exported whole (tables review, Cyprien 15 Dec 2026: one search box, sort and filter, export).
 */
function StaffTable() {
  // Modules (14 Dec): grants are permits and subsidies; without parking the column goes (unless someone still holds one).
  const parkingOn = useModules().parking;
  const { t, lang } = useI18n();
  const roWhy = useCanWrite('employees') ? undefined : t('d.ro.employees');
  const company = useCompany();
  // F8: "#/employees?ids=E-0013,E-0016": a list from the fleet report.
  const idsInHash = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('ids') ?? undefined;
  type F = { siteId?: string; segment?: Segment; quality?: GeocodeQuality; ratio?: RatioBand; q?: string; employment?: 'joining' | 'leaving'; ids?: string; sort?: string; page: number };
  const [f, setF] = useState<F>(() => ({ page: 1, ...(idsInHash() ? { ids: idsInHash() } : {}) }));
  // The list follows the address: a new "?ids=" (or none) replaces the filter.
  useEffect(() => {
    const on = () => setF((x) => (x.ids === idsInHash() ? x : { ...x, ids: idsInHash(), page: 1 }));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  const clearIds = () => {
    history.replaceState(null, '', location.hash.split('?')[0] || '#/employees');
    setF({ ...f, ids: undefined, page: 1 });
  };
  const set = (patch: Partial<F>) => setF({ ...f, ...patch, page: 1 });
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const res = useRoute('GET /api/employees', { query: { ...f, pageSize: PAGE } }, { keep: true });
  // Opened from a report's list: show the list, not the top of the page.
  const listRef = useRef<HTMLElement>(null);
  const fromList = useRef(!!f.ids);
  useEffect(() => {
    if (fromList.current && res.state === 'ok') {
      fromList.current = false;
      listRef.current?.scrollIntoView({ block: 'start' });
    }
  }, [res.state]);
  const site = (id: string) => company?.sites.find((s) => s.id === id)?.name ?? id;
  const sort = parseSort(f.sort, STAFF_SORTS);
  const filtered = !!(f.siteId || f.segment || f.quality || f.ratio || f.q || f.employment || f.ids);
  const grantsCol = parkingOn || (res.state === 'ok' && res.data.rows.some((r) => r.holds.length > 0));
  const columns: Column<EmployeeRow>[] = [
    { key: 'id', head: t('d.lay.id'), nowrap: true, sort: 'id', cell: (r) => <a className="pd-idlink" href={href('people', r.id)}>{r.id}</a> },
    { key: 'name', head: t('d.col.employee'), sort: 'name', minWidth: 170, cell: (r) => <><PersonName id={r.id} name={r.name} /> <EmploymentPill e={r.employment} today={today} /></> },
    ...((company?.sites.length ?? 0) > 1 ? [{ key: 'site', head: t('d.col.site'), sort: 'site', cell: (r: EmployeeRow) => site(r.siteId) }] : []),
    { key: 'department', head: t('d.col.department'), sort: 'department', cell: (r) => r.department },
    {
      key: 'town',
      head: t('d.col.town'),
      sort: 'town',
      cell: (r) => (
        <>
          {r.town}{' '}
          {r.quality === 'exact' ? null : <span className="pd-pill pd-pill-warn">{t(`d.quality.${r.quality}`)}</span>}
        </>
      ),
    },
    { key: 'ptMin', head: t('d.mode.pt'), num: true, sort: 'ptMin', cell: (r) => r.ptMin ?? '–' },
    { key: 'carMin', head: t('d.mode.car'), num: true, sort: 'carMin', cell: (r) => r.carMin ?? '–' },
    { key: 'ratio', head: t('d.employees.ratio'), num: true, sort: 'ratio', cell: (r) => fmtRatio(r.ptCarRatio, lang, 2) },
    { key: 'segment', head: t('d.request.segment'), sort: 'segment', cell: (r) => (r.segment ? <span className={`dk-seg dk-seg-${r.segment}`}>{t(`d.segment.${r.segment}`)}</span> : '–') },
    ...(grantsCol ? [{ key: 'holds', head: t('d.employees.holds'), cell: (r: EmployeeRow) => r.holds.map((h) => t(`d.grant.${h}`)).join(', ') || '–' }] : []),
  ];
  // Export: the columns shown (the town column is town; its address check is its own column), or every field.
  const col = (key: string, label: string) => ({ key, label });
  const viewCols = [col('id', t('d.lay.id')), col('name', t('d.col.employee')), ...((company?.sites.length ?? 0) > 1 ? [col('site', t('d.col.site'))] : []), col('department', t('d.col.department')), col('town', t('d.col.town')), col('quality', t('d.tb.address')), col('ptMin', t('d.mode.pt')), col('carMin', t('d.mode.car')), col('ratio', t('d.employees.ratio')), col('segment', t('d.request.segment')), ...(grantsCol ? [col('holds', t('d.employees.holds'))] : [])];
  const allCols = [...viewCols.filter((c) => c.key !== 'site'), col('site', t('d.col.site')), col('email', t('d.col.email')), col('phone', t('d.tb.phone')), col('firstDay', t('d.tb.firstDay')), col('lastDay', t('d.tb.lastDay'))];
  const values = Object.fromEntries([
    ...SEGMENTS.map((x) => [`segment.${x}`, t(`d.segment.${x}`)]),
    ...QUALITIES.map((x) => [`quality.${x}`, t(`d.qualityLong.${x}`)]),
    ...(['permit', 'subsidy', 'budget', 'carpoolPermit', 'days', 'visitor', 'quota'] as const).map((x) => [`holds.${x}`, t(`d.grant.${x}`)]),
  ]);
  const { page: _page, ...exportQuery } = f;
  return (
    <section ref={listRef} className="pd-card pd-listcard" aria-labelledby="staff" aria-busy={res.state !== 'ok' || !!res.stale || undefined}>
      <div className="pd-cardhead">
        <h2 id="staff">
          {t('d.employees.staff')}
          {res.state === 'ok' ? <span className="pd-cardhead-n">{fmtNum(res.data.total, lang)}</span> : null}
        </h2>
        {sort ? <span className="pd-cardhead-sort">{t('c.l.sortedBy', { col: String(columns.find((c) => c.sort === sort.key)?.head ?? sort.key), dir: t(sort.dir === 'asc' ? 'c.l.asc' : 'c.l.desc') })}</span> : null}
      </div>
      <div className="pd-listcard-filters pd-stack pd-stack-2">
        <FilterBar end={<ListExport list="employees" file="staff" query={exportQuery} total={res.state === 'ok' ? res.data.total : 0} view={viewCols} all={allCols} values={values} />}>
          <SearchBox value={f.q ?? ''} onChange={(q) => set({ q: q || undefined })} placeholder={t('d.employees.search')} testId="staff-search" />
          {(company?.sites.length ?? 0) > 1 ? <FilterMenu label={t('d.col.site')} value={f.siteId ?? ''} onChange={(x) => set({ siteId: (x as string) || undefined })} options={(company?.sites ?? []).map((s) => ({ id: s.id, label: s.name }))} testId="staff-site" /> : null}
          <FilterMenu label={t('d.tb.address')} value={f.quality ?? ''} onChange={(x) => set({ quality: ((x as string) || undefined) as GeocodeQuality | undefined })} options={QUALITIES.map((q) => ({ id: q, label: t(`d.qualityLong.${q}`), ...(res.state === 'ok' ? { count: res.data.byQuality[q] } : {}) }))} testId="staff-quality" />
          <FilterMenu label={t('d.employees.ratio')} value={f.ratio ?? ''} onChange={(x) => set({ ratio: ((x as string) || undefined) as RatioBand | undefined })} options={RATIO_BANDS.map((b) => ({ id: b, label: t(`d.tb.ratio.${b}`), ...(res.state === 'ok' && res.data.byRatio ? { count: res.data.byRatio[b] } : {}) }))} testId="staff-ratio" />
          <ClearFilters show={filtered} onClear={() => (f.ids ? (history.replaceState(null, '', location.hash.split('?')[0] || '#/employees'), setF({ page: 1, ...(f.sort ? { sort: f.sort } : {}) })) : setF({ page: 1, ...(f.sort ? { sort: f.sort } : {}) }))} />
        </FilterBar>
        <span className="pd-row">
          <FilterChips
            label={t('d.employees.segments')}
            value={f.segment ?? 'all'}
            onChange={(x) => set({ segment: x === 'all' ? undefined : (x as Segment) })}
            items={[{ id: 'all', label: t('d.filter.all') }, ...SEGMENTS.map((s) => ({ id: s, label: t(`d.segment.${s}`), ...(res.state === 'ok' ? { count: res.data.bySegment[s] } : {}) }))]}
          />
          <FilterChips
            label={t('d.employees.segments')}
            multi
            value={[...(f.employment ? [f.employment] : []), ...(f.ids ? ['ids'] : [])]}
            onChange={(next) => {
              const list = next as string[];
              if (f.ids && !list.includes('ids')) return clearIds();
              const emp = list.filter((x): x is 'joining' | 'leaving' => x === 'joining' || x === 'leaving');
              set({ employment: emp.find((x) => x !== f.employment) ?? (emp.includes(f.employment as never) ? f.employment : undefined) });
            }}
            items={[
              ...(f.ids ? [{ id: 'ids', label: `${t('d.employees.fromReport', { n: f.ids.split(',').length })} ×` }] : []),
              { id: 'joining', label: t('d.employees.joining') },
              { id: 'leaving', label: t('d.employees.leaving') },
            ]}
          />
        </span>
      </div>
      <Show res={res}>
        {(l) => (
          <>
            {l.rows.length ? <DataAge employeeIds={l.rows.map((r) => r.id)} names={Object.fromEntries(l.rows.map((r) => [r.id, r.name]))} disabledWhy={roWhy} what={['commute', 'pareto']} data={undefined} label={t('c.data.list', { n: l.rows.length })} style={{ padding: '0 16px 10px' }} /> : null}
            <div className="pd-listcard-body">
              <DataTable rows={l.rows} columns={columns} rowKey={(r) => r.id} sort={sort} onSort={(s) => setF({ ...f, sort: sortParam(s), page: 1 })} />
            </div>
            <Pager total={l.total} offset={(l.page - 1) * l.pageSize} shown={l.rows.length} pageSize={l.pageSize} onPage={(p) => setF({ ...f, page: p })} />
          </>
        )}
      </Show>
    </section>
  );
}

/** The staff list's sortable columns (the API's EMPLOYEE_SORT_KEYS). */
const STAFF_SORTS = ['id', 'name', 'site', 'department', 'town', 'quality', 'segment', 'ptMin', 'carMin', 'ratio'] as const;

/** B6: "Sun 31 Jan 2027": the last day with its weekday, so a weekend shows. */
const dayLong = (d: string, lang: string): string =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(`${lang}-CH`, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(/,/g, '');
