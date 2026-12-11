/**
 * Desk note (Cyprien 10 Dec 2026): the desk's internal working note on a person, a request or a
 * grant. One note, edited in place; earlier texts fold under it. Never shown to the employee (the
 * API keeps notes out of every /api/me route). Read by every desk role that sees the page; written
 * by those who may change it.
 */
import { useState } from 'react';
import type { DeskNoteKind } from '@pareto/parking/types';
import { FormActions, Panel, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useReadOnly, useRoWhy } from '../lib/data.js';
import { fmtDateTime } from '../lib/format.js';

export function DeskNote({ kind, id, name, compact }: { kind: DeskNoteKind; id: string; name: string; compact?: boolean }) {
  const { t, lang } = useI18n();
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const res = useRoute('GET /api/desk/notes/:kind/:id', { params: { kind, id } });
  const users = useRoute('GET /api/demo/users', {});
  const { run, busy, error } = useAction();
  const [draft, setDraft] = useState<string | null>(null);
  const note = res.state === 'ok' ? res.data.note : null;
  const who = (by: string) => (users.state === 'ok' ? users.data.desk.find((u) => u.id === by)?.name : undefined) ?? by;
  const save = async () => {
    if (draft === null) return;
    if (await run('PUT /api/desk/notes/:kind/:id', { params: { kind, id }, body: { text: draft } })) setDraft(null);
  };
  const Tag = compact ? 'div' : 'section';
  return (
    <Tag className={compact ? 'dk-note-inline' : 'pd-card'} data-testid={`desk-note-${kind}`}>
      <h2 style={{ marginBottom: 8, fontSize: compact ? 14 : undefined, display: 'flex', gap: 6, alignItems: 'center' }}>
        {t('d.note.title')} <span className="pd-pill">{t('d.note.internal')}</span>
      </h2>
      {draft !== null ? (
        <Panel
          title={t('d.note.title')}
          sub={name}
          onClose={() => setDraft(null)}
          testId={`desk-note-form-${kind}`}
          footer={
            <FormActions onCancel={() => setDraft(null)} cancelLabel={t('d.note.cancel')} note={error ? <span className="pd-error">{error}</span> : t('d.note.empty', { name })}>
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void save()}>
                {t('d.note.save')}
              </button>
            </FormActions>
          }
        >
          <textarea className="dk-input" rows={8} value={draft} maxLength={4000} placeholder={t('d.note.ph')} aria-label={t('d.note.title')} onChange={(e) => setDraft(e.target.value)} />
        </Panel>
      ) : null}
      {note?.text ? (
        <>
          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{note.text}</p>
          <span className="pd-k" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            {t('d.note.by', { by: who(note.by), when: fmtDateTime(note.at, lang) })}
            {readOnly ? null : (
              <button type="button" className="pd-btn dk-link" onClick={() => setDraft(note.text)}>
                {t('d.note.edit')}
              </button>
            )}
          </span>
        </>
      ) : (
        <span className="pd-k" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
          {t('d.note.empty', { name })}
          {readOnly ? null : (
            <button type="button" className="pd-btn dk-link" title={roWhy} onClick={() => setDraft('')}>
              {t('d.note.add')}
            </button>
          )}
        </span>
      )}
      {note?.versions.length ? (
        <details style={{ marginTop: 6 }}>
          <summary className="pd-k" style={{ cursor: 'pointer' }}>
            {note.versions.length === 1 ? t('d.note.version1') : t('d.note.versions', { n: note.versions.length })}
          </summary>
          <ul className="dk-person-list" style={{ marginTop: 4 }}>
            {note.versions.map((v, i) => (
              <li key={i} style={{ display: 'block' }}>
                <span style={{ whiteSpace: 'pre-wrap' }}>{v.text || t('d.note.cleared')}</span>
                <span className="pd-k" style={{ display: 'block' }}>
                  {t('d.note.by', { by: who(v.by), when: fmtDateTime(v.at, lang) })}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Tag>
  );
}
