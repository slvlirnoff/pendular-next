/**
 * A4: audit lines as the desk shows them: one table (A20, the person Audit tab, an item's audit
 * trail) and the detail of one line (who, for whom, the fields changed, the reason, the file,
 * the chain). Names come with the line (looked up now by the API); actions read as words.
 */
import { useState, type ReactNode } from 'react';
import type { AuditEventView } from '@pareto/parking/contract';
import { DataTable, useI18n, type Column } from '@pareto/parking-ui';
import { fmtDateTime } from '../lib/format.js';
import { useDeskNames } from '../lib/data.js';

type T = ReturnType<typeof useI18n>['t'];

/** A key that has words, or null (the translator gives the key back when it has none). */
const has = (t: T, key: string, params?: Record<string, string | number>): string | null => {
  const s = t(key, params);
  return s === key ? null : s;
};

const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const lower = (s: string): string => (s && !/^[A-Z]{2}/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

/** The words of a key or, failing that, of a shorter one: "desk.people.app" → "desk.people" → "desk". */
const longest = (t: T, prefix: string, parts: string[]): string | null => {
  for (let n = parts.length; n > 0; n--) {
    const w = has(t, `${prefix}${parts.slice(0, n).join('.')}`);
    if (w) return w;
  }
  return null;
};

/**
 * R2 (run 5 A-02): one plain label per action, never the raw name. "request.decide" → "Request
 * decided", "booking.cancel" → "Booking cancelled", "read.desk.people" → "Person page read",
 * "system.settleGrants" → "Grants brought up to date". An action with its own words keeps them.
 */
export function actionWords(t: T, l: Pick<AuditEventView, 'action' | 'category' | 'file'>): string {
  const own = has(t, `d.audit.a.${l.action}`);
  if (own) return own;
  const parts = l.action.split('.');
  const [head, ...rest] = parts;
  if (head === 'read') return cap(t('d.audit.a.read', { what: longest(t, 'd.audit.w.', rest) ?? t('d.audit.w.page') }));
  if (head === 'export') return t('d.audit.a.export', { what: l.file?.name ?? rest.at(-1) ?? '' });
  // The object: the longest known name ("round.override" before "round"), then what was done to it.
  const objParts = parts.slice(0, -1);
  const what = longest(t, 'd.audit.o.', objParts.length ? objParts : parts) ?? has(t, `d.audit.o.${head}`);
  const done = has(t, `d.audit.v.${parts.at(-1)}`);
  if (what && done && parts.length > 1) return cap(t('d.audit.a.objVerb', { what: lower(what), done }));
  if (what) return what;
  return t(`d.audit.cat.${l.category}`);
}

export function actorWords(t: T, l: AuditEventView): string {
  if (l.actor.kind === 'system') return t('d.audit.system');
  if (l.actor.kind === 'anonymous') return t('d.audit.anonymous');
  return l.actorName ?? l.actor.id;
}

/** The people and items a line is about, short: "Anne Sauthier", or "Round · 120 items". */
export function aboutWords(t: T, l: AuditEventView, desk: Record<string, string> = {}): string {
  const people = Object.entries(l.names ?? {}).filter(([id]) => !(l.actor.kind === 'employee' && l.actor.id === id));
  const items = l.subjects.filter((s) => s.kind !== 'person');
  if (people.length === 1) return people[0]![1];
  if (people.length > 1) return t('d.audit.people', { n: people.length });
  // R2: a desk user by name ("Martin Steiner", not "desk-hr").
  if (items.length === 1 && items[0]!.kind === 'deskUser') return desk[items[0]!.id] ?? items[0]!.id;
  if (items.length === 1) return `${has(t, `d.audit.o.${items[0]!.kind}`) ?? ''} ${items[0]!.id}`.trim();
  if (items.length > 1) return t('d.audit.items', { n: items.length });
  return '';
}

const when = (l: AuditEventView) => l.appAt ?? l.at;
export const lineKey = (l: Pick<AuditEventView, 'stream' | 'seq'>) => `${l.stream}:${l.seq}`;

/** Sensitivity and redaction chips, apart from the label (R2 A-03: never "Proof openedhealth"). Demo history only in the line's detail. */
export function Flags({ l, detail }: { l: AuditEventView; detail?: boolean }) {
  const { t } = useI18n();
  const any = !!l.sensitive?.length || !!l.redacted || (detail && l.ctx?.session === 'demo-history');
  if (!any) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', marginLeft: 8, verticalAlign: 'middle' }}>
      <span className="pd-sr"> · </span>
      {(l.sensitive ?? []).map((s) => (
        <span key={s} className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
          {t(`d.audit.sens.${s}`)}
        </span>
      ))}
      {l.redacted ? (
        <span className="pd-pill">
          {t(`d.audit.red.${l.redacted.why}`)}
        </span>
      ) : null}
      {detail && l.ctx?.session === 'demo-history' ? (
        <span className="pd-pill" title={l.source.app === 'import' ? t('d.audit.import') : undefined}>
          {t('d.audit.demoHistory')}
        </span>
      ) : null}
    </span>
  );
}

export function AuditTable({ rows, empty, maxHeight, compact }: { rows: AuditEventView[]; empty?: ReactNode; maxHeight?: number; compact?: boolean }) {
  const { t, lang } = useI18n();
  const deskNames = useDeskNames();
  const [open, setOpen] = useState<AuditEventView | null>(null);
  const columns: Column<AuditEventView>[] = [
    { key: 'when', head: t('d.audit.col.when'), cell: (l) => fmtDateTime(when(l), lang), nowrap: true },
    { key: 'who', head: t('d.audit.col.who'), cell: (l) => actorWords(t, l), minWidth: 120 },
    {
      key: 'action',
      head: t('d.audit.col.action'),
      cell: (l) => (
        <>
          {actionWords(t, l)}
          <Flags l={l} />
        </>
      ),
      minWidth: 200,
    },
    ...(compact ? [] : [{ key: 'about', head: t('d.audit.col.about'), cell: (l: AuditEventView) => aboutWords(t, l, deskNames), minWidth: 120 }]),
    { key: 'outcome', head: t('d.audit.col.outcome'), cell: (l) => (l.outcome === 'ok' ? t('d.audit.out.ok') : <strong style={{ color: 'var(--signal)' }}>{t(`d.audit.out.${l.outcome}`)}</strong>), nowrap: true },
  ];
  return (
    <>
      <DataTable<AuditEventView> rows={rows} columns={columns} rowKey={lineKey} onRowClick={(r) => setOpen(r)} {...(open ? { selected: lineKey(open) } : {})} empty={empty ?? t('d.audit.empty')} {...(maxHeight ? { maxHeight } : {})} />
      {open ? <AuditLineDetail l={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

const show = (v: unknown): string => (v === undefined ? '' : v === null ? '–' : typeof v === 'string' ? v : JSON.stringify(v));

export function AuditLineDetail({ l, onClose }: { l: AuditEventView; onClose(): void }) {
  const { t, lang } = useI18n();
  const name = (id: string) => l.names?.[id] ? `${l.names[id]} · ${id}` : id;
  const row = (k: string, v: ReactNode) =>
    v === undefined || v === null || v === '' ? null : (
      <div key={k} style={{ display: 'grid', gridTemplateColumns: '170px 1fr', gap: 8, padding: '3px 0' }}>
        <span className="pd-k">{t(`d.audit.d.${k}`)}</span>
        <span style={{ overflowWrap: 'anywhere' }}>{v}</span>
      </div>
    );
  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="a4-line" onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="audit-line" style={{ maxWidth: 760 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h2 id="a4-line" style={{ margin: 0, fontSize: 18 }}>
            {actionWords(t, l)} <Flags l={l} detail />
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={onClose} aria-label={t('d.audit.d.close')}>
            ✕
          </button>
        </div>
        <p className="pd-k" style={{ marginTop: 4 }}>
          {t('d.audit.d.title', { id: l.id })} · {t(`d.audit.cat.${l.category}`)} · {l.outcome === 'ok' ? t('d.audit.out.ok') : t(`d.audit.out.${l.outcome}`)}
        </p>
        {row('appAt', l.appAt ? fmtDateTime(l.appAt, lang) : undefined)}
        {row('at', l.at.replace('T', ' ').replace(/\.\d+Z$/, ' UTC'))}
        {row('actor', l.actor.kind === 'system' ? actorWords(t, l) : `${actorWords(t, l)} · ${l.actor.id}`)}
        {row('role', l.actor.role ? t(`d.role.${l.actor.role}`) : undefined)}
        {row('onBehalfOf', l.onBehalfOf ? name(l.onBehalfOf) : undefined)}
        {row('viewAs', l.viewAs ? name(l.viewAs) : undefined)}
        {row('via', l.via?.contactId)}
        {row('source', [l.source.app === 'import' ? t('d.audit.import') : l.source.app, l.source.route].filter(Boolean).join(' · '))}
        {row('status', l.source.status ? String(l.source.status) : undefined)}
        {row('why', l.why?.reason)}
        {row('redacted', l.redacted ? t(`d.audit.d.red.${l.redacted.why}`, { when: fmtDateTime(l.redacted.at, lang), fields: l.redacted.fields.map((f) => t(`d.audit.d.redf.${f}`)).join(', ') }) : undefined)}
        {row('count', l.count !== undefined ? String(l.count) : undefined)}
        {row('subjects', l.subjects.length ? l.subjects.map((s) => (s.kind === 'person' ? name(s.id) : `${t(`d.audit.o.${s.kind}`) === `d.audit.o.${s.kind}` ? s.kind : t(`d.audit.o.${s.kind}`)} ${s.id}`)).join(', ') : undefined)}
        {row(
          'file',
          l.file ? [l.file.name, l.file.rows !== undefined ? t('d.audit.d.rows', { n: l.file.rows }) : '', l.file.people !== undefined ? t('d.audit.people', { n: l.file.people }) : '', l.file.filters ? Object.entries(l.file.filters).map(([k, v]) => `${k}=${v}`).join(' ') : '', l.file.sha256 ? `sha256 ${l.file.sha256.slice(0, 16)}…` : ''].filter(Boolean).join(' · ') : undefined,
        )}
        {row('cause', l.cause !== undefined ? `AUD-C-${l.cause}` : undefined)}
        {l.changes?.length ? (
          <>
            <h3 style={{ fontSize: 15, margin: '12px 0 4px' }}>{t('d.audit.d.changes')}</h3>
            <table className="pd-table" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th scope="col">{t('d.audit.d.field')}</th>
                  <th scope="col">{t('d.audit.d.before')}</th>
                  <th scope="col">{t('d.audit.d.after')}</th>
                </tr>
              </thead>
              <tbody>
                {l.changes.slice(0, 60).flatMap((c) =>
                  c.diff?.length
                    ? c.diff.map((d, i) => (
                        <tr key={`${c.coll}/${c.id}${d.path}${i}`}>
                          <td className="pd-nw">
                            {c.coll} {c.id} {d.path}
                          </td>
                          <td>{d.added ? '' : show(d.from)}</td>
                          <td>{d.added ? `${t('d.audit.d.added')}: ${show(d.added)}` : show(d.to)}</td>
                        </tr>
                      ))
                    : [
                        <tr key={`${c.coll}/${c.id}`}>
                          <td className="pd-nw">
                            {c.coll} {c.id}
                          </td>
                          <td colSpan={2}>{c.op === 'create' ? t('d.audit.d.created') : c.op === 'delete' ? t('d.audit.d.deleted') : ''}</td>
                        </tr>,
                      ],
                )}
              </tbody>
            </table>
          </>
        ) : null}
        <div style={{ marginTop: 12, fontFamily: 'var(--mono, monospace)', fontSize: 12 }}>
          {row('hash', l.hash)}
          {row('prev', l.prev)}
        </div>
      </div>
    </div>
  );
}
