/**
 * Dashboard call-back reminders (Cyprien 11 Dec 2026): a reminder logged with a contact can be marked
 * done, moved to another day or removed, from the row's ⋯ or from this panel. PUT /api/desk/contacts/:id
 * (audited as contact.change).
 */
import { useState } from 'react';
import type { Contact } from '@pareto/parking/types';
import { DateField, FormActions, Panel, RowMenu, useI18n } from '@pareto/parking-ui';
import { useAction } from '../lib/data.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';

export function CallBackMenu({ c, readOnly, onOpen }: { c: Contact; readOnly: boolean; onOpen(): void }) {
  const { t } = useI18n();
  const { run } = useAction();
  if (readOnly) return null;
  return (
    <RowMenu
      label={t('d.lay.more')}
      actions={[
        { label: t('d.cb.done'), onClick: () => void run('PUT /api/desk/contacts/:id', { params: { id: c.id }, body: { done: true } }) },
        { label: t('d.cb.move'), onClick: onOpen },
        { label: t('d.cb.remove'), danger: true, onClick: () => void run('PUT /api/desk/contacts/:id', { params: { id: c.id }, body: { followUpOn: null } }) },
      ]}
    />
  );
}

export function CallBackPanel({ c, name, readOnly, onClose }: { c: Contact; name: string; readOnly: boolean; onClose(): void }) {
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const [on, setOn] = useState(c.followUp?.on ?? '');
  const [note, setNote] = useState('');
  const moved = !!on && on !== c.followUp?.on;
  const save = async (body: { done?: boolean; followUpOn?: string | null }) => {
    if (await run('PUT /api/desk/contacts/:id', { params: { id: c.id }, body: { ...body, ...(note.trim() ? { note: note.trim() } : {}) } })) onClose();
  };
  return (
    <Panel
      title={t('d.cb.title', { name })}
      sub={c.followUp?.on ? t('d.cb.due', { date: fmtDate(c.followUp.on, lang) }) : undefined}
      onClose={onClose}
      testId="call-back"
      footer={
        readOnly ? (
          <FormActions onCancel={onClose} cancelLabel={t('d.p3.close')} />
        ) : (
          <FormActions
            onCancel={onClose}
            cancelLabel={t('d.p2.cancel')}
            note={error ? <span className="pd-error">{error}</span> : null}
            danger={
              <button type="button" className="pd-linkbtn" disabled={busy} onClick={() => void save({ followUpOn: null })}>
                {t('d.cb.remove')}
              </button>
            }
          >
            {moved ? (
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void save({ followUpOn: on })} data-testid="call-back-move">
                {t('d.cb.moveTo', { date: fmtDate(on, lang) })}
              </button>
            ) : (
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void save({ done: true })} data-testid="call-back-done">
                {t('d.cb.done')}
              </button>
            )}
          </FormActions>
        )
      }
    >
      <div className="pd-stack-1 pd-stack">
        <span className="pd-k">{t(`d.m5.channel.${c.channel}`)} · {fmtDateTime(c.at, lang)}</span>
        <p className="pd-m0 dk-prewrap">{c.summary}</p>
      </div>
      {readOnly ? null : (
        <>
          <label className="dk-field">
            <span className="pd-k">{t('d.cb.on')}</span>
            <DateField className="dk-input" value={on} onChange={(e) => setOn(e.target.value)} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.cb.note')}</span>
            <textarea className="dk-input" rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </label>
        </>
      )}
    </Panel>
  );
}
