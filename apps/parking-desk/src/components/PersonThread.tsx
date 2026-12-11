/**
 * P9 (M10, A13): the person's general thread with the desk ("Ask the desk" on their side), on the
 * person page. The desk reads and answers; opening it marks the person's messages read (HR and
 * finance only look). "Write" in the Do-for menu focuses the box.
 */
import { useEffect, useRef, useState } from 'react';
import { DeskThreadView, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useReadOnly, useRoWhy } from '../lib/data.js';

export function PersonThread({ employeeId, name, who }: { employeeId: string; name: string; who(by: string): string }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const res = useRoute('GET /api/desk/people/:id/thread', { params: { id: employeeId } });
  const { run, busy, error } = useAction();
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const marked = useRef(-1);
  const thread = res.state === 'ok' ? res.data : null;
  useEffect(() => {
    if (!thread || readOnly || !thread.unread || marked.current === thread.messages.length) return;
    marked.current = thread.messages.length;
    client.call('POST /api/desk/people/:id/thread/read', { params: { id: employeeId } }).then(refresh, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, readOnly]);
  const send = async () => {
    if (!text.trim()) return;
    const m = await run('POST /api/desk/people/:id/thread', { params: { id: employeeId }, body: { body: text.trim() } });
    if (m) {
      setText('');
      setSent(true);
    }
  };
  return (
    <div id="person-thread">
      <DeskThreadView thread={thread} viewer="desk" authorName={who}>
        {readOnly ? null : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="person-thread-text" className="pd-k">
            {t('d.p9.writeTo', { name })}
          </label>
          <textarea id="person-thread-text" className="dk-input" rows={3} value={text} disabled={readOnly} title={roWhy} placeholder={t('d.p9.ph')} onChange={(e) => (setText(e.target.value), setSent(false))} />
          <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="pd-btn pri" disabled={busy || readOnly || !text.trim()} title={roWhy} onClick={() => void send()}>
              {t('d.p9.send')}
            </button>
            <span className="pd-k">{sent ? t('d.p9.sent', { name }) : t('d.p9.emailed')}</span>
          </span>
          {error ? <p className="pd-error">{error}</p> : null}
        </div>
        )}
      </DeskThreadView>
    </div>
  );
}

/** Scrolls to the thread and puts the cursor in its box ("Write" in the Do-for menu). */
export function focusPersonThread(): void {
  document.getElementById('person-thread')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('person-thread-text')?.focus({ preventScroll: true });
}
