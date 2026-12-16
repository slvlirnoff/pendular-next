/**
 * T18: the messages on one of my requests (E5): what the mobility desk wrote (never which desk
 * user), a reply with documents when the desk asked for one, and Accept / Decline on a space the
 * desk offered (accepting grants it).
 */
import { useState } from 'react';
import type { DocumentKind } from '@pareto/parking';
import type { MessageThread, MyRequest, ProofInput } from '@pareto/parking/contract';
import { RequestThread, useI18n, useRoute } from '@pareto/parking-ui';
import { Attachments } from '../lib/upload.js';
import { fmtDay, useAct } from '../lib/ui.js';

export function RequestMessages({ r, onDone }: { r: MyRequest; onDone(text: string): void }) {
  const { t, l, lang } = useI18n();
  const company = useRoute('GET /api/company', {});
  const { busy, error, run } = useAct();
  const [thread, setThread] = useState<MessageThread | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<ProofInput[]>([]);
  const [sent, setSent] = useState(false);
  const q = r.request;
  // The document the desk asked for and still waits for: the reply carries it.
  const asked = thread?.messages.find((m) => m.kind === 'askDocument' && !m.answer);
  const docKind: DocumentKind = asked?.document ?? 'other';
  const cpName = (id: string) => (company.state === 'ok' ? company.data.carParks.find((c) => c.id === id)?.name : undefined) ?? id;
  const canSend = !busy && (!!text.trim() || files.length > 0);
  return (
    <RequestThread
      requestId={q.id}
      viewer="employee"
      authorName={() => t('c.msg.desk')}
      carParkName={cpName}
      fmtDay={(d) => fmtDay(d, lang, { day: 'numeric', month: 'short', year: 'numeric' })}
      busy={busy}
      onThread={setThread}
      onAnswer={(m, answer) =>
        void run(
          (c) => c.call('POST /api/requests/:id/messages/:mid/answer', { params: { id: q.id, mid: m.id }, body: { answer } }),
          () => onDone(answer === 'accepted' ? t('m.msg.accepted', { name: l(r.offer.name) }) : t('m.msg.declined')),
        )
      }
    >
      {q.status === 'cancelled' ? null : (
        <form
          className="me-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSend) return;
            void run(
              (c) => c.call('POST /api/requests/:id/messages', { params: { id: q.id }, body: { kind: 'text', body: text.trim(), ...(files.length ? { attachments: files } : {}) } }),
              () => {
                setText('');
                setFiles([]);
                setSent(true);
              },
            );
          }}
        >
          {asked ? <b>{t('m.msg.sendDoc', { document: t(`c.doc.${docKind}`) })}</b> : null}
          <label>
            <span>{t('m.msg.write')}</span>
            <textarea rows={2} value={text} placeholder={t(asked ? 'm.msg.phDoc' : 'm.msg.ph')} onChange={(e) => (setText(e.target.value), setSent(false))} />
          </label>
          <Attachments kind={docKind} value={files} onChange={setFiles} />
          <div className="me-row">
            <button className="pd-btn pri" type="submit" disabled={!canSend}>
              {t('m.msg.send')}
            </button>
            {sent ? (
              <span role="status" className="pd-k">
                {t('m.msg.sent')}
              </span>
            ) : null}
          </div>
          {error ? <span className="pd-error">{error}</span> : null}
        </form>
      )}
    </RequestThread>
  );
}
