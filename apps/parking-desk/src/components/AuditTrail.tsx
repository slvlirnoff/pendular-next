/**
 * A4: an item's audit trail (request, grant…: GET /api/audit/history/:kind/:id, folded at the
 * bottom of its page, for the roles that see the kind) and the person Audit tab (the auditor:
 * changes and refusals about them, then every read of their data).
 */
import { useState } from 'react';
import type { AuditSubjectKind } from '@pareto/parking/contract';
import { Show, useI18n, useRoute } from '@pareto/parking-ui';
import { AuditTable } from './AuditLines.js';
import { useAction } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';
import { useAskReason } from './ReasonPrompt.js';

/**
 * R2 (run 5 A-10): the audit lines of an item, folded inside its History card (one card, the
 * record's story first, the log's lines on demand). A request lists its grants' lines too, a
 * grant its request's. Nothing shows for a role that may not read the item's lines.
 */
export function AuditTrail({ kind, id }: { kind: AuditSubjectKind; id: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <details data-testid="audit-trail" style={{ marginTop: 12 }} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary style={{ cursor: 'pointer' }} className="pd-k">
        {t('d.audit.h.title')}
      </summary>
      {open ? <TrailBody kind={kind} id={id} /> : null}
    </details>
  );
}

function TrailBody({ kind, id }: { kind: AuditSubjectKind; id: string }) {
  const { t } = useI18n();
  const res = useRoute('GET /api/audit/history/:kind/:id', { params: { kind, id } });
  // A role that may not see this kind's history gets a 403: say so in a line, not an error.
  if (res.state === 'error') return <p className="pd-k">{t('d.audit.h.notForRole')}</p>;
  return <Show res={res}>{(h) => <AuditTable rows={h.events.map((e) => ({ ...e }))} compact maxHeight={360} empty={t('d.audit.h.empty')} />}</Show>;
}

export function PersonAudit({ id }: { id: string }) {
  const { t } = useI18n();
  const res = useRoute('GET /api/audit/people/:id', { params: { id } });
  // A5: the auditor erases the person in the log (values out, ids and the chain stay); asks a reason.
  const canErase = useCanWrite('audit');
  const act = useAction();
  const askReason = useAskReason();
  const [erased, setErased] = useState<number | null>(null);
  // R2 (run 5 A-07): erasing cannot be undone: asked plainly first, then why (the reason goes in the body).
  const erase = async () => {
    // Layout round 2 (M1): one desk dialog says it cannot be undone and asks why.
    const reason = await askReason({ title: t('d.audit.erase.why'), note: `${t('d.audit.erase.confirm')} ${t('d.audit.erase.whyNote')}`, go: t('d.audit.erase') });
    if (!reason) return;
    const x = await act.run('POST /api/audit/people/:id/erase', { params: { id }, body: { reason } });
    if (x) setErased(x.lines);
  };
  return (
    <Show res={res}>
      {(v) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="person-audit">
          {canErase ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              {erased !== null ? <span className="pd-k">{t('d.audit.erase.done', { n: erased })}</span> : null}
              {act.error ? <span className="pd-error">{act.error}</span> : null}
              <button type="button" className="pd-btn" disabled={act.busy} onClick={() => void erase()} title={t('d.audit.erase.note')} data-testid="audit-erase">
                {t('d.audit.erase')}
              </button>
            </div>
          ) : null}
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.audit.p.changes')}</h2>
            <AuditTable rows={v.changes} compact maxHeight={420} empty={t('d.audit.none')} />
          </section>
          <section className="pd-card">
            <h2 style={{ marginBottom: 8 }}>{t('d.audit.p.reads')}</h2>
            <AuditTable rows={v.reads} compact maxHeight={420} empty={t('d.audit.none')} />
            <p className="pd-k" style={{ marginTop: 8 }}>
              {t('d.audit.p.kept', { n: v.readsKeptMonths })}
            </p>
          </section>
        </div>
      )}
    </Show>
  );
}
