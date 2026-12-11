/**
 * A4 (A20): the audit log, for the auditor role. Chain check per stream on top (last line checked,
 * last seal), filters (period, who, person, kind, sensitive), the lines newest first with older
 * pages on demand, a line's detail on click, and an export with a required reason (itself logged).
 * A5: open alerts on top (rules in contract/auditAlerts.ts); the auditor closes each with a note.
 */
import { useEffect, useMemo, useState } from 'react';
import { AUDIT_CATEGORY_LIST, AUDIT_EXPORT_FORMATS, type AuditExportFormat, type AuditAlert, type AuditChainStatus, type AuditEventView, type AuditStream } from '@pareto/parking/contract';
import { DateField, ScreenHead, StatTile, StatTiles, Tabs, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useCompany, useStaff } from '../lib/data.js';
import { auditFile } from '../lib/auditFile.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { AuditTable } from '../components/AuditLines.js';

type StreamTab = 'all' | AuditStream;
const TABS: StreamTab[] = ['all', 'changes', 'access', 'security'];

interface Filters {
  stream: StreamTab;
  from: string;
  to: string;
  actor: string;
  person: string;
  /** R2 (A-02): an item id (request, grant, claim…): the API's `id=`. */
  item: string;
  category: string;
  sensitive: boolean;
}

const queryOf = (f: Filters, before?: string): Record<string, string> => {
  const q: Record<string, string> = { limit: '100' };
  if (f.stream !== 'all') q.stream = f.stream;
  if (f.from) q.from = f.from;
  if (f.to) q.to = f.to;
  if (f.actor) q.actor = f.actor;
  if (f.person) q.person = f.person;
  if (f.item) q.id = f.item;
  if (f.category) q.category = f.category;
  if (f.sensitive) q.sensitive = '1';
  if (before) q.before = before;
  return q;
};

export function AuditScreen() {
  const { t, lang } = useI18n();
  const { client, version } = useApi();
  const staff = useStaff();
  const users = useRoute('GET /api/demo/users', {});
  const [f, setF] = useState<Filters>({ stream: 'all', from: '', to: '', actor: '', person: '', item: '', category: '', sensitive: false });
  const [personText, setPersonText] = useState('');
  const [itemText, setItemText] = useState('');
  // The item filter follows the typing after a pause (each change is a search).
  useEffect(() => {
    const id = itemText.trim().toUpperCase();
    const h = setTimeout(() => setF((x) => (x.item === id ? x : { ...x, item: id })), 350);
    return () => clearTimeout(h);
  }, [itemText]);
  const [lines, setLines] = useState<AuditEventView[] | null>(null);
  const [next, setNext] = useState<string | undefined>();
  const [chain, setChain] = useState<AuditChainStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }));

  // "Anne Sauthier · E-0010", a typed id, or a full name.
  useEffect(() => {
    const s = personText.trim();
    const m = /E-\d+/i.exec(s);
    const id = m ? m[0].toUpperCase() : (Object.entries(staff.names).find(([, n]) => n.toLowerCase() === s.toLowerCase())?.[0] ?? '');
    if (id !== f.person && (id || !s)) set({ person: id });
  }, [personText, staff.names]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setLines(null);
    setError(null);
    client.call('GET /api/audit', { query: queryOf(f) } as never).then(
      (p) => {
        if (!live) return;
        setLines(p.events);
        setNext(p.next);
        setChain(p.chain);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [client, f, version]);

  const more = () => {
    if (!next) return;
    client.call('GET /api/audit', { query: queryOf(f, next) } as never).then(
      (p) => {
        setLines((x) => [...(x ?? []), ...p.events]);
        setNext(p.next);
      },
      (e: Error) => setError(e.message),
    );
  };
  const verify = () => client.call('POST /api/audit/verify', { body: {} } as never).then(setChain, (e: Error) => setError(e.message));

  // R2 (A-02): the demo history is said once, above the table, not as a chip on each line.
  const subOf = (ls: AuditEventView[]) => {
    const demo = ls.filter((l) => l.ctx?.session === 'demo-history').map((l) => l.appAt ?? l.at).sort().at(-1);
    return demo ? t('d.audit.sub2', { n: ls.length, when: fmtDateTime(demo, lang) }) : t('d.audit.sub', { n: ls.length });
  };
  const people = useMemo(() => Object.entries(staff.names).sort((a, b) => a[1].localeCompare(b[1])), [staff.names]);
  const desk = users.state === 'ok' ? users.data.desk : [];

  return (
    <>
      <ScreenHead
        id="A20"
        title={t('d.audit.title')}
        {...(lines ? { sub: subOf(lines) } : {})}
        actions={
          <>
            <button type="button" className="pd-btn" onClick={verify} data-testid="audit-verify">
              {t('d.audit.verify')}
            </button>
            <button type="button" className="pd-btn pri" onClick={() => setExporting(true)} data-testid="audit-export">
              {t('d.audit.export')}
            </button>
          </>
        }
      />
      <AlertsCard
        names={Object.fromEntries(desk.map((u) => [u.id, u.name]))}
        onShow={(a) => {
          const day = a.at.slice(0, 10);
          const stream = a.lines[0]?.split(':')[0] as AuditStream | undefined;
          set({ from: day, to: day, actor: a.actorId && desk.some((u) => u.id === a.actorId) ? a.actorId : '', ...(stream ? { stream } : {}) });
        }}
      />
      {chain ? <ChainTiles chain={chain} onPick={(s) => set({ stream: s })} active={f.stream} /> : null}
      <Tabs label={t('d.audit.tabs')} value={f.stream} onChange={(id) => set({ stream: id as StreamTab })} items={TABS.map((s) => ({ id: s, label: t(`d.audit.stream.${s}`) }))} />
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end', margin: '12px 0' }} data-testid="audit-filters">
        <label className="dk-field">
          <span className="pd-k">{t('d.audit.from')}</span>
          <DateField value={f.from} onChange={(e) => set({ from: e.target.value })} {...(f.to ? { max: f.to } : {})} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.audit.to')}</span>
          <DateField value={f.to} onChange={(e) => set({ to: e.target.value })} {...(f.from ? { min: f.from } : {})} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.audit.actor')}</span>
          <select className="pd-select" value={f.actor} onChange={(e) => set({ actor: e.target.value })}>
            <option value="">{t('d.audit.anyone')}</option>
            {desk.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · {t(`d.role.${u.role}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field" style={{ minWidth: 240 }}>
          <span className="pd-k">{t('d.audit.person')}</span>
          <input className="dk-input" type="search" list="a4-people" value={personText} placeholder={t('d.audit.personPh')} onChange={(e) => setPersonText(e.target.value)} data-testid="audit-person" />
          <datalist id="a4-people">
            {people.map(([id, n]) => (
              <option key={id} value={`${n} · ${id}`} />
            ))}
          </datalist>
        </label>
        <label className="dk-field" style={{ minWidth: 180 }}>
          <span className="pd-k">{t('d.audit.item')}</span>
          <input className="dk-input" type="search" value={itemText} placeholder={t('d.audit.itemPh')} onChange={(e) => setItemText(e.target.value)} data-testid="audit-item" />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.audit.category')}</span>
          <select className="pd-select" value={f.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">{t('d.audit.anyCategory')}</option>
            {AUDIT_CATEGORY_LIST.map((c) => (
              <option key={c} value={c}>
                {t(`d.audit.cat.${c}`)}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', paddingBottom: 8 }}>
          <input type="checkbox" checked={f.sensitive} onChange={(e) => set({ sensitive: e.target.checked })} />
          {t('d.audit.sensitiveOnly')}
        </label>
      </div>
      {error ? <p className="pd-error">{error}</p> : null}
      {lines ? (
        <div className="pd-card" data-testid="audit-lines">
          <AuditTable rows={lines} maxHeight={640} />
          {next ? (
            <button type="button" className="pd-btn" style={{ marginTop: 12 }} onClick={more}>
              {t('d.audit.more')}
            </button>
          ) : null}
        </div>
      ) : !error ? (
        <p className="pd-k">…</p>
      ) : null}
      {exporting ? <ExportDialog f={f} onClose={() => setExporting(false)} /> : null}
    </>
  );
}

function AlertsCard({ names, onShow }: { names: Record<string, string>; onShow(a: AuditAlert): void }) {
  const { t, lang } = useI18n();
  const { client, version } = useApi();
  const [alerts, setAlerts] = useState<AuditAlert[] | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [closing, setClosing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    client.call('GET /api/audit/alerts', { query: {} } as never).then(
      (x) => live && setAlerts(x),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [client, version, tick]);
  if (!alerts) return error ? <p className="pd-error">{error}</p> : null;
  const open = alerts.filter((a) => a.state === 'open');
  const shown = showClosed ? alerts : open;
  const close = (id: string) => {
    setError(null);
    client.call('POST /api/audit/alerts/:id/close', { params: { id }, body: note.trim() ? { note: note.trim() } : {} } as never).then(
      () => {
        setClosing(null);
        setNote('');
        setTick((n) => n + 1);
      },
      (e: Error) => setError(e.message),
    );
  };
  const text = (a: AuditAlert) => {
    const s = t(a.text.key, a.text.params);
    return s === a.text.key ? (a.text.fallback ?? a.rule) : s;
  };
  return (
    <section className="pd-card" style={{ marginBottom: 12 }} data-testid="audit-alerts" aria-labelledby="a5-alerts">
      <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h2 id="a5-alerts" style={{ margin: 0, fontSize: 16 }}>
          {t('d.audit.alerts')} <span className="pd-k">· {t('d.audit.alerts.open', { n: open.length })}</span>
        </h2>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
          {t('d.audit.alerts.showClosed')}
        </label>
      </div>
      {error ? <p className="pd-error">{error}</p> : null}
      {shown.length === 0 ? (
        <p className="pd-k" style={{ margin: '8px 0 0' }}>
          {t('d.audit.alerts.none')}
        </p>
      ) : (
        <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 8 }}>
          {shown.map((a) => (
            <li key={a.id} data-testid="audit-alert" data-state={a.state} style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span className="pd-pill" style={a.state === 'open' ? { background: 'var(--signal-tint)', color: 'var(--signal)' } : {}}>
                  {fmtDateTime(a.at, lang)}
                </span>
                <span style={{ flex: 1, minWidth: 240 }}>{text(a)}</span>
                <button type="button" className="pd-btn" onClick={() => onShow(a)}>
                  {t('d.audit.alert.lines')}
                </button>
                {a.state === 'open' && closing !== a.id ? (
                  <button type="button" className="pd-btn" onClick={() => setClosing(a.id)} data-testid="audit-alert-close">
                    {t('d.audit.alert.close')}
                  </button>
                ) : null}
              </div>
              {a.state === 'closed' ? (
                <p className="pd-k" style={{ margin: '4px 0 0' }}>
                  {t('d.audit.alert.closed', { when: a.closedAt ? fmtDateTime(a.closedAt, lang) : '', by: (a.closedBy && names[a.closedBy]) ?? a.closedBy ?? '' })}
                  {a.note ? ` · ${a.note}` : ''}
                </p>
              ) : null}
              {closing === a.id ? (
                <div style={{ display: 'flex', gap: 8, alignItems: 'end', marginTop: 8, flexWrap: 'wrap' }}>
                  <label className="dk-field" style={{ flex: 1, minWidth: 260 }}>
                    <span className="pd-k">{t('d.audit.alert.note')}</span>
                    <input className="dk-input" value={note} placeholder={t('d.audit.alert.notePh')} onChange={(e) => setNote(e.target.value)} data-testid="audit-alert-note" />
                  </label>
                  <button type="button" className="pd-btn" onClick={() => setClosing(null)}>
                    {t('d.audit.alert.cancel')}
                  </button>
                  <button type="button" className="pd-btn pri" onClick={() => close(a.id)} data-testid="audit-alert-go">
                    {t('d.audit.alert.go')}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ChainTiles({ chain, onPick, active }: { chain: AuditChainStatus; onPick(s: AuditStream): void; active: StreamTab }) {
  const { t, lang } = useI18n();
  return (
    <StatTiles label={t('d.audit.chain')}>
      {chain.streams.map((s) => (
        <StatTile
          key={s.stream}
          label={t(`d.audit.stream.${s.stream}`)}
          value={s.problem ? t('d.audit.chain.problem', { seq: s.problem.seq }) : s.verifiedSeq ? t('d.audit.chain.ok', { seq: s.verifiedSeq }) : t('d.audit.chain.empty')}
          // R2 (A-06): the seal's day on the tool's clock (the demo never shows a day after its own today).
          sub={[s.lastSeal ? t('d.audit.chain.sealed', { day: fmtDate(s.lastSeal.toolDay ?? s.lastSeal.day, lang) }) : t('d.audit.chain.notSealed'), !s.problem && s.verifiedSeq ? t('d.audit.chain.okNote') : null].filter(Boolean).join(' · ')}
          tone={s.problem ? 'warn' : 'ok'}
          active={active === s.stream}
          onClick={() => onPick(s.stream)}
        />
      ))}
    </StatTiles>
  );
}

function ExportDialog({ f, onClose }: { f: Filters; onClose(): void }) {
  const { t } = useI18n();
  const { client, demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const [from, setFrom] = useState(f.from || `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(f.to || today);
  const [reason, setReason] = useState('');
  const [format, setFormat] = useState<AuditExportFormat>('xlsx');
  const company = useCompany();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    setBusy(true);
    setError(null);
    client
      .call('POST /api/audit/export', {
        body: { from, to, reason: reason.trim(), format, ...(f.item ? { subject: { id: f.item } } : {}), ...(f.stream !== 'all' ? { streams: [f.stream] } : {}), ...(f.person ? { employeeId: f.person } : {}), ...(f.actor ? { actorId: f.actor } : {}) },
      } as never)
      .then(
        (x) => {
          // R2 (A-05): CSV and XLSX in words for a reader, JSONL with every field for tools.
          const file = auditFile(t, x, format, { company: company?.company.name ?? '', from, to, reason: reason.trim(), made: demoNow ?? new Date().toISOString() });
          const url = URL.createObjectURL(new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.type }));
          const a = document.createElement('a');
          a.href = url;
          a.download = x.fileName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setDone(t('d.audit.x.done', { n: x.lines.length, file: x.fileName }));
          setBusy(false);
        },
        (e: Error) => {
          setError(e.message);
          setBusy(false);
        },
      );
  };
  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="a4-export" onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="audit-export-dialog">
        <h2 id="a4-export" style={{ margin: 0, fontSize: 18 }}>
          {t('d.audit.x.title')}
        </h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '12px 0' }}>
          <label className="dk-field">
            <span className="pd-k">{t('d.audit.from')}</span>
            <DateField value={from} onChange={(e) => setFrom(e.target.value)} max={to} required />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.audit.to')}</span>
            <DateField value={to} onChange={(e) => setTo(e.target.value)} min={from} required />
          </label>
        </div>
        <fieldset className="dk-plain" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
          <legend className="pd-k">{t('d.audit.x.format')}</legend>
          {AUDIT_EXPORT_FORMATS.map((x) => (
            <label key={x} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="radio" name="audit-format" checked={format === x} onChange={() => setFormat(x)} data-testid={`audit-format-${x}`} />
              {t(`d.audit.x.fmt.${x}`)}
            </label>
          ))}
        </fieldset>
        <label className="dk-field">
          <span className="pd-k">{t('d.audit.x.reason')}</span>
          <input className="dk-input" value={reason} placeholder={t('d.audit.x.reasonPh')} onChange={(e) => setReason(e.target.value)} required data-testid="audit-export-reason" />
        </label>
        <p className="pd-k">{t('d.audit.x.note')}</p>
        {error ? <p className="pd-error">{error}</p> : null}
        {done ? <p>{done}</p> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="pd-btn" onClick={onClose}>
            {t('d.audit.x.cancel')}
          </button>
          <button type="button" className="pd-btn pri" disabled={busy || reason.trim().length < 3 || !from || !to} onClick={go}>
            {t('d.audit.x.go')}
          </button>
        </div>
      </div>
    </div>
  );
}
