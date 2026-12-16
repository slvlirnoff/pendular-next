/**
 * T18: the messages of a request on A2, with the desk's composer: a message, a question, a
 * document to send (the employee answers with it), or a space to offer (car park, space, a period
 * or days; the employee accepts or declines, accepting grants it).
 */
import { useState } from 'react';
import type { DocumentKind, RequestMessage } from '@pareto/parking';
import { otherSiteOfferable } from '@pareto/parking/contract';
import type { MessageBody, RequestDetail as Detail } from '@pareto/parking/contract';
import { RequestThread, Segmented, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import { useAction, useCompany, useNames, useReadOnly, useRoWhy } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';
import { DocSelect } from '../screens/Inbox.js';

type Kind = RequestMessage['kind'];
// Sim run 3 (Claire, R-01027): a plain message first and by default; a question, a document asked or a
// space offered make the request wait for the person, and the Sent line says so.
const KINDS: Kind[] = ['text', 'clarify', 'askDocument', 'offerSpace'];

/** Days typed as "2026-12-14, 2026-12-15": the valid ones, sorted. */
export function parseDays(s: string): string[] {
  return [...new Set(s.split(/[\s,;]+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
}

/** The body the composer sends. */
export function messageBody(kind: Kind, text: string, doc: DocumentKind, offer: { carParkId: string; spaceId: string; from: string; to: string; days: string }): MessageBody {
  const body = text.trim();
  if (kind === 'askDocument') return { kind, body, document: doc };
  if (kind === 'offerSpace') {
    const days = parseDays(offer.days);
    return {
      kind,
      body,
      proposal: {
        carParkId: offer.carParkId,
        ...(offer.spaceId.trim() ? { spaceId: offer.spaceId.trim() } : {}),
        ...(days.length ? { dates: days } : offer.from && offer.to ? { period: { from: offer.from, to: offer.to } } : {}),
      },
    };
  }
  return { kind, body };
}

export function DeskMessages({ d }: { d: Detail }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const names = useNames();
  const me = useRoute('GET /api/me', {});
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const { run, busy, error } = useAction();
  const r = d.request;
  const first = d.employee.firstName;
  const users = useRoute('GET /api/demo/users', {});
  const deskNames: Record<string, string> = users.state === 'ok' ? Object.fromEntries(users.data.desk.map((u) => [u.id, u.name])) : {};
  const myId = me.state === 'ok' && me.data.kind === 'desk' ? me.data.user.id : '';
  // R5 review, M2: on a days request, and on a medical or yearly request not granted yet, any company
  // car park, the person's own site first (another site's say so); a granted permit stays at the
  // person's site, as the API checks.
  const own = (c: { siteId: string }) => !d.employee.siteId || c.siteId === d.employee.siteId;
  const anySite = otherSiteOfferable(d.offer, r);
  const carParks = (company?.carParks ?? []).filter((c) => anySite || own(c)).sort((a, b) => Number(own(b)) - Number(own(a)));
  const siteName = (id: string) => company?.sites?.find((s) => s.id === id)?.name ?? id;
  const [kind, setKind] = useState<Kind>('text');
  const [text, setText] = useState('');
  const [doc, setDoc] = useState<DocumentKind>(d.offer.documents[0] ?? 'other');
  const [offer, setOffer] = useState({ carParkId: r.carParkId ?? d.offer.carParkIds[0] ?? carParks[0]?.id ?? '', spaceId: '', from: r.period?.from ?? '', to: r.period?.to ?? '', days: r.dates?.join(', ') ?? '' });
  const [sent, setSent] = useState<Kind | null>(null);
  const [pick, setPick] = useState('');
  const picked = parseDays(offer.days);
  const setDays = (days: string[]) => setOffer({ ...offer, days: [...new Set(days)].sort().join(', ') });
  const needsText = kind === 'text' || kind === 'clarify';
  const canSend = !busy && !readOnly && (!needsText || !!text.trim()) && (kind !== 'offerSpace' || !!offer.carParkId);
  const cpName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;

  const send = async () => {
    const res = await run('POST /api/requests/:id/messages', { params: { id: r.id }, body: messageBody(kind, text, doc, offer) });
    if (res) {
      setText('');
      setSent(kind);
    }
  };

  return (
    <div id="messages">
      <RequestThread
        requestId={r.id}
        viewer="desk"
        authorName={(by) => (by === myId ? t('c.msg.you') : deskNames[by] ?? names[by] ?? (by === d.employee.id ? `${d.employee.firstName} ${d.employee.lastName}` : by))}
        carParkName={cpName}
        fmtDay={(x) => fmtDate(x, lang)}
        canMark={!readOnly}
      >
        {readOnly ? null : (
        <form
          className="dk-msg-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) void send();
          }}
        >
          <span style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <b>{t('d.msg.write', { name: first })}</b>
            <span className="pd-k" data-testid="msg-about">{t('d.b3.msg.about', { what: `${l(d.offer.name)} · ${r.id}` })}</span>
          </span>
          <Segmented size="s" label={t('d.msg.kind')} value={kind} onChange={(k) => (setKind(k as typeof kind), setSent(null))} items={KINDS.map((k) => ({ id: k, label: t(`d.msg.kind.${k}`), disabled: readOnly }))} />
          {kind === 'askDocument' ? (
            <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <DocSelect value={doc} onChange={setDoc} disabled={readOnly} />
              <span className="pd-k">{t('d.msg.askHint', { name: first })}</span>
            </span>
          ) : null}
          {kind === 'offerSpace' ? (
            <div className="dk-msg-offer">
              <label>
                <span className="pd-k">{t('d.msg.carPark')}</span>
                <select className="pd-select" value={offer.carParkId} onChange={(e) => setOffer({ ...offer, carParkId: e.target.value })} disabled={readOnly}>
                  {carParks.map((c) => (
                    <option key={c.id} value={c.id}>
                      {own(c) ? c.name : t('d.msg.otherSiteOption', { carPark: c.name, site: siteName(c.siteId) })}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="pd-k">{t('d.msg.from')}</span>
                <DateField className="dk-input" value={offer.from} onChange={(e) => setOffer({ ...offer, from: e.target.value })} disabled={readOnly} />
              </label>
              <label>
                <span className="pd-k">{t('d.msg.to')}</span>
                <DateField className="dk-input" value={offer.to} onChange={(e) => setOffer({ ...offer, to: e.target.value })} disabled={readOnly} />
              </label>
              <div style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="offer-days">
                <span className="pd-k">{t('d.msg.days')}</span>
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {picked.map((x) => (
                    <span key={x} className="dk-chip" aria-pressed="true">
                      {fmtDate(x, lang)}{' '}
                      <button type="button" className="pd-btn ghost" aria-label={t('d.msg.dayRemove', { day: fmtDate(x, lang) })} onClick={() => setDays(picked.filter((y) => y !== x))} disabled={readOnly}>
                        ×
                      </button>
                    </span>
                  ))}
                  <DateField className="dk-input" value={pick} aria-label={t('d.msg.dayPick')} onChange={(e) => setPick(e.target.value)} disabled={readOnly} />
                  <button type="button" className="pd-btn" disabled={readOnly || !/^\d{4}-\d{2}-\d{2}$/.test(pick)} onClick={() => (setDays([...picked, pick]), setPick(''))}>
                    {t('d.msg.dayAdd')}
                  </button>
                </span>
              </div>
              <span className="pd-k" style={{ flexBasis: '100%' }}>
                {t('d.msg.offerHint', { name: first })}
              </span>
            </div>
          ) : null}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="pd-k">{t('d.msg.body', { name: first })}</span>
            <textarea className="dk-input" rows={2} value={text} placeholder={roWhy ?? t(`d.msg.bodyPh.${kind}`)} title={roWhy} onChange={(e) => (setText(e.target.value), setSent(null))} disabled={readOnly} />
          </label>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button type="submit" className="pd-btn pri" disabled={!canSend} title={roWhy}>
              {t('d.msg.send')}
            </button>
            {sent && !busy ? (
              <span role="status" className="pd-k" data-testid="msg-sent">
                {t(sent === 'text' ? 'd.s3.msgSentText' : 'd.s3.msgSentAsk', { name: first })}
              </span>
            ) : null}
          </span>
          {error ? <p className="pd-error">{error}</p> : null}
        </form>
        )}
      </RequestThread>
    </div>
  );
}
