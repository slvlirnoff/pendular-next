/**
 * P9 (M10, screen E7): "Ask the mobility desk", a general thread for anything that is not a
 * request (T18's messages without a request), and "Something changed?", one entry for life
 * events: moving (T8 address), a new vehicle (K3, the permit's plate follows from tomorrow), a
 * temporary need (the company's desk-reviewed offer), a long leave (a suspension the desk
 * decides) and carpool (K2). The person reads "Mobility desk", never a desk user's name (T14).
 */
import { useEffect, useRef, useState } from 'react';
import type { DeskThreadMessage, LifeEventKind } from '@pareto/parking';
import type { LifeEventOption, ProofInput } from '@pareto/parking/contract';
import { DeskThreadView, Show, useApi, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import { useModules } from '../lib/modules.js';
import { to, useScreenPath } from '../lib/nav.js';
import { Attachments } from '../lib/upload.js';
import { fmtDay, useAct } from '../lib/ui.js';
import { MyHelpLine } from './Report.js';

type Topic = NonNullable<DeskThreadMessage['topic']>;
const TOPICS: Topic[] = ['other', 'payment', 'moving', 'newVehicle', 'temporaryNeed', 'longLeave', 'carpool'];
/** Modules (14 Dec): topics that only make sense with parking (a plate for the gate, a space, a grant to suspend). */
const PARKING_TOPICS = new Set<string>(['newVehicle', 'temporaryNeed', 'longLeave']);

/** Where each life event leads in the app. */
export function lifeEventHref(o: LifeEventOption): string {
  switch (o.goesTo) {
    case 'address': return to.address();
    case 'vehicles': return to.vehicles();
    case 'carpool': return to.carpool();
    case 'offer': return o.offerIds?.length === 1 ? to.offer(o.offerIds[0]!) : to.offers();
    case 'suspension': return to.changed('longLeave');
  }
}

/** E7: the thread and a message box. Opening it marks the desk's messages read. */
export function DeskThreadScreen() {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const res = useRoute('GET /api/me/desk-thread', {});
  const [, sub] = useScreenPath();
  const { busy, error, run } = useAct();
  const mods = useModules();
  const [topic, setTopic] = useState<Topic>(TOPICS.includes(sub as Topic) ? (sub as Topic) : 'other');
  const [text, setText] = useState('');
  const [files, setFiles] = useState<ProofInput[]>([]);
  const [sent, setSent] = useState(false);
  const marked = useRef(-1);
  const thread = res.state === 'ok' ? res.data : null;
  useEffect(() => {
    if (!thread || !thread.unread || marked.current === thread.messages.length) return;
    marked.current = thread.messages.length;
    client.call('POST /api/me/desk-thread/read', {}).then(refresh, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread]);
  const canSend = !busy && (!!text.trim() || files.length > 0);
  return (
    <>
      <header className="me-head">
        <h1>{t('m.me.messages')}</h1>
      </header>
      {res.state === 'error' ? <p className="pd-error">{res.error.message}</p> : null}
      {mods.parking ? <MyHelpLine /> : null}
      <DeskThreadView thread={thread} viewer="employee" authorName={() => t('c.msg.desk')} title={t('m.lay.history')}>
        <form
          className="me-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSend) return;
            void run(
              (c) => c.call('POST /api/me/desk-thread', { body: { body: text.trim(), topic, ...(files.length ? { attachments: files } : {}) } }),
              () => {
                setText('');
                setFiles([]);
                setSent(true);
              },
            );
          }}
        >
          <label>
            <span>{t('m.p9.topic')}</span>
            <select className="pd-select" value={topic} onChange={(e) => setTopic(e.target.value as Topic)}>
              {TOPICS.filter((x) => x === topic || ((x !== 'carpool' || mods.carpool) && (!PARKING_TOPICS.has(x) || mods.parking))).map((x) => (
                <option key={x} value={x}>
                  {t(`c.thread.topic.${x}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('m.msg.write')}</span>
            <textarea rows={3} value={text} placeholder={t('m.p9.ph')} onChange={(e) => (setText(e.target.value), setSent(false))} data-testid="desk-thread-text" />
          </label>
          <Attachments kind="other" value={files} onChange={setFiles} />
          <div className="me-row">
            <button className="pd-btn pri" type="submit" disabled={!canSend}>
              {t('m.msg.send')}
            </button>
            {sent ? (
              <span role="status" className="pd-k">
                {t('m.p9.sent')}
              </span>
            ) : null}
          </div>
          {error ? <span className="pd-error">{error}</span> : null}
        </form>
      </DeskThreadView>
    </>
  );
}

/** #changed and #changed/<kind>: each life event and what happens next; the long leave form. */
export function LifeEventsScreen() {
  const { t } = useI18n();
  const [, sub] = useScreenPath();
  const res = useRoute('GET /api/me/life-events', {});
  const mods = useModules();
  return (
    <>
      <header className="me-head">
        <h1>{t('m.p9.changed')}</h1>
      </header>
      <Show res={res}>
        {(opts) => (
          <div className="me-stack">
            {opts.filter((o) => (o.kind !== 'carpool' || mods.carpool) && (mods.parking || !PARKING_TOPICS.has(o.kind) || (o.kind === 'longLeave' && o.available))).map((o) => (
              <LifeEvent key={o.kind} o={o} open={sub === o.kind} />
            ))}
            <p className="pd-k">
              {t('m.p9.other')} <a href={to.messages()}>{t('m.me.messages')}</a>
            </p>
          </div>
        )}
      </Show>
    </>
  );
}

function LifeEvent({ o, open }: { o: LifeEventOption; open: boolean }) {
  const { t } = useI18n();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'start' });
  }, [open]);
  const kind: LifeEventKind = o.kind;
  // Kept here: once asked, the long leave is no longer offered for that grant, so the form goes away.
  const [sent, setSent] = useState<string | null>(null);
  return (
    <section ref={ref} className="pd-card me-stack" id={`ev-${kind}`} aria-labelledby={`ev-${kind}-t`}>
      <b id={`ev-${kind}-t`}>{t(`m.p9.ev.${kind}`)}</b>
      <span className="pd-k">{t(`m.p9.what.${kind}`)}</span>
      {sent ? (
        <p role="status" className="me-ok" style={{ margin: 0 }}>
          {sent} <a href={to.requests()}>{t('m.ben.requests')}</a>
        </p>
      ) : !o.available ? (
        <span>
          {o.why ? t(`m.p9.${o.why.key}`) : null} <a href={to.messages(kind)}>{t('m.me.messages')}</a>
        </span>
      ) : kind === 'longLeave' ? (
        <LongLeave grantIds={o.grantIds ?? []} onSent={setSent} />
      ) : (
        <a className="pd-btn pri" href={lifeEventHref(o)} style={{ alignSelf: 'flex-start' }}>
          {t(`m.p9.go.${kind}`)}
        </a>
      )}
    </section>
  );
}

/** A long leave: which grant, from, back after, why. The desk decides; nothing is paid while away. */
function LongLeave({ grantIds, onSent }: { grantIds: string[]; onSent(text: string): void }) {
  const { t, l, lang } = useI18n();
  const grants = useRoute('GET /api/me/grants', {});
  const offers = useRoute('GET /api/me/offers', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const { busy, error, run } = useAct();
  const [grantId, setGrant] = useState(grantIds[0] ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const mine = grants.state === 'ok' ? grants.data.filter((g) => grantIds.includes(g.id)) : [];
  const nameOf = (offerId: string) => {
    const o = offers.state === 'ok' ? offers.data.find((x) => x.offer.id === offerId) : undefined;
    return o ? l(o.offer.name) : offerId;
  };
  const ready = !!grantId && !!from && !!to && to >= from && !!reason.trim();
  return (
    <form
      className="me-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void run(
          (c) => c.call('POST /api/me/suspensions', { body: { grantId, from, to, reason: reason.trim() } }),
          () => onSent(t('m.p9.leaveSent', { from: fmtDay(from, lang), to: fmtDay(to, lang) })),
        );
      }}
    >
      {mine.length > 1 ? (
        <label>
          <span>{t('m.p9.which')}</span>
          <select className="pd-select" value={grantId} onChange={(e) => setGrant(e.target.value)}>
            {mine.map((g) => (
              <option key={g.id} value={g.id}>
                {nameOf(g.offerId)}
              </option>
            ))}
          </select>
        </label>
      ) : mine[0] ? (
        <span>{nameOf(mine[0].offerId)}</span>
      ) : null}
      <div className="me-row">
        <label>
          <span>{t('m.p9.from')}</span>
          <DateField value={from} min={today || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span>{t('m.p9.backAfter')}</span>
          <DateField value={to} min={from || today || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <label>
        <span>{t('m.p9.reason')}</span>
        <input value={reason} placeholder={t('m.p9.reasonPh')} onChange={(e) => setReason(e.target.value)} />
      </label>
      <span className="pd-k">{t('m.p9.leaveHelp')}</span>
      <button className="pd-btn pri" type="submit" disabled={busy || !ready}>
        {t('m.p9.leaveSend')}
      </button>
      {error ? <span className="pd-error">{error}</span> : null}
    </form>
  );
}
