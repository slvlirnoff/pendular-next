import { useEffect, useState } from 'react';
import type { CampaignDate, CampaignMessage, CampaignOutcome, Lang, OutboxEmail, Round, RoundCampaign } from '@pareto/parking';
import { remindProblem, type CampaignView } from '@pareto/parking/contract';
import { href, Show, StickyActions, Tabs, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import './parking.css';
import { useAction, useReadOnly, useRoWhy } from '../lib/data.js';
import { fmtDate, fmtDateTime, fmtNum } from '../lib/format.js';

const LANGS: Lang[] = ['fr', 'en', 'de', 'it'];
type MsgKey = 'announce' | 'reminder' | CampaignOutcome;
const MSG_KEYS: MsgKey[] = ['announce', 'reminder', 'granted', 'waitlisted', 'refused'];

/** A3: the round's tabs, "Round" and (yearly rounds) "Campaign". */
export function RoundTabs({ round, tab }: { round: Pick<Round, 'id' | 'kind'>; tab: 'round' | 'campaign' }) {
  const { t } = useI18n();
  if (round.kind !== 'yearly') return null;
  return (
    <nav className="dk-p5-tabs" aria-label={t('d.campaign.tabs')}>
      <a href={href('rounds', round.id)} aria-current={tab === 'round' ? 'page' : undefined}>
        {t('d.campaign.tabRound')}
      </a>
      <a href={href('rounds', round.id, 'campaign')} aria-current={tab === 'campaign' ? 'page' : undefined}>
        {t('d.campaign.tabCampaign')}
      </a>
    </nav>
  );
}

/**
 * P5 (M6): a yearly round's campaign: dated steps with how many each reached, who has not asked
 * (one button to remind them), the messages in four languages with a preview, and the e-mails
 * the campaign wrote. Announce and reminders go out on their day while requests are open; the
 * results go out when the round is published.
 */
export function Campaign({ id }: { id: string }) {
  const round = useRoute('GET /api/rounds/:id', { params: { id } });
  const view = useRoute('GET /api/rounds/:id/campaign', { params: { id } });
  return (
    <Show res={round}>
      {(r) => (
        <>
          <CampaignHead round={r} />
          <RoundTabs round={r} tab="campaign" />
          <Show res={view}>{(v) => <CampaignBody round={r} v={v} />}</Show>
        </>
      )}
    </Show>
  );
}

function CampaignHead({ round }: { round: Round }) {
  const { t, l } = useI18n();
  return (
    <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="pd-k">
        <a href={href('rounds')}>{t('d.rounds.title')}</a> / <a href={href('rounds', round.id)}>{l(round.name)}</a>
      </span>
      <h1>{t('d.campaign.title', { name: l(round.name) })}</h1>
    </header>
  );
}

function CampaignBody({ round, v }: { round: Round; v: CampaignView }) {
  const { t, lang } = useI18n();
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const { run, busy, error } = useAction();
  const [draft, setDraft] = useState<RoundCampaign>(v.campaign);
  const [saved, setSaved] = useState<string | null>(null);
  const [showPeople, setShowPeople] = useState(false);
  useEffect(() => setDraft(v.campaign), [v.campaign]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(v.campaign);
  const published = round.status === 'published';
  const closesOn = round.closesAt.slice(0, 10);
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : closesOn;
  // U8 (Q2): no reminder once requests are closed, and one a day to those who have not asked.
  const blocked = published ? null : remindProblem(round, 'notAsked', today);
  const remindWhy = readOnly ? roWhy : published ? t('d.campaign.publishedNoRemind') : blocked ? t(`d.b4.campaign.why.${blocked.code}`, { date: fmtDate(closesOn, lang) }) : undefined;

  const setDate = (i: number, patch: Partial<CampaignDate>) =>
    setDraft({
      ...draft,
      dates: draft.dates.map((d, j) => (j === i ? { ...d, ...patch } : d)),
    });
  const save = async () => {
    const r = await run('PUT /api/rounds/:id/campaign', {
      params: { id: round.id },
      body: draft,
    });
    if (r) setSaved(t('d.campaign.saved'));
  };
  const remind = async () => {
    const r = await run('POST /api/rounds/:id/campaign/remind', {
      params: { id: round.id },
      body: {},
    });
    if (r) setSaved(t('d.campaign.reminded', { n: r.reminded }));
  };

  return (
    <>
      {saved ? (
        <p role="status" className="pd-card" style={{ borderLeft: '4px solid var(--success)' }}>
          {saved}
        </p>
      ) : null}
      {/* N3: who has not asked (and the one action) first, the dates under it; the messages beside them. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ margin: 0 }}>{t('d.campaign.notAsked')}</h2>
          <span className="pd-k">{t('d.campaign.notAskedSub')}</span>
          <b style={{ fontSize: 26 }}>{t('d.campaign.people', { n: v.notAsked.total })}</b>
          <span className="pd-k">
            {t('d.campaign.holdersEnding', { n: v.notAsked.holdersEnding })} · {t('d.campaign.wereWaitlisted', { n: v.notAsked.waitlisted })}
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="pd-btn" aria-expanded={showPeople} disabled={!v.notAsked.total} onClick={() => setShowPeople(!showPeople)}>
              {showPeople ? t('d.campaign.hideList') : t('d.campaign.seeList')}
            </button>
            <button
              type="button"
              className="pd-btn pri"
              disabled={busy || !!remindWhy || !v.notAsked.total}
              title={remindWhy}
              onClick={() => void remind()}
            >
              {t('d.campaign.remindNow', { n: v.notAsked.total })}
            </button>
          </div>
          {remindWhy && !readOnly ? <span className="pd-k" role="note">{remindWhy}</span> : null}
          {showPeople ? (
            <ul
              style={{
                margin: 0,
                paddingLeft: 18,
                maxHeight: 260,
                overflow: 'auto',
              }}
            >
              {v.notAsked.people.map((p) => (
                <li key={p.employeeId}>
                  <a href={href('people', p.employeeId)}>{p.name}</a> <span className="pd-k">· {t(`d.campaign.why.${p.why}`)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ margin: 0 }}>{t('d.campaign.dates')}</h2>
          <table className="pd-table">
            <tbody>
              {draft.dates.map((d, i) => (
                <tr key={d.id || i}>
                  <td>
                    <b>{t(`d.campaign.step.${d.step}`)}</b>
                    {d.step === 'reminder' ? <div className="pd-k">{t(`d.campaign.audience.${d.audience ?? 'notAsked'}`)}</div> : null}
                  </td>
                  <td>
                    {d.sentAt || readOnly ? (
                      fmtDate(d.on, lang)
                    ) : (
                      <DateField className="dk-input" value={d.on} aria-label={t(`d.campaign.step.${d.step}`)} onChange={(e) => setDate(i, { on: e.target.value })} style={{ width: 150 }} />
                    )}
                    <div style={{ marginTop: 4 }}>
                      <StepState d={d} closesOn={closesOn} published={published} />
                    </div>
                    {d.step === 'close' && !published && !readOnly ? <div className="pd-k" style={{ fontSize: 12 }}>{t('d.b4.campaign.closeMoves')}</div> : null}
                  </td>
                  <td>
                    {!d.sentAt && !readOnly && d.step === 'reminder' ? (
                      <button
                        type="button"
                        className="pd-btn"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            dates: draft.dates.filter((_, j) => j !== i),
                          })
                        }
                      >
                        {t('d.campaign.remove')}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!readOnly && !published ? (
            <button
              type="button"
              className="pd-btn"
              style={{ alignSelf: 'flex-start' }}
              onClick={() =>
                setDraft({
                  ...draft,
                  dates: [
                    ...draft.dates,
                    {
                      id: '',
                      step: 'reminder',
                      on: today,
                      audience: 'notAsked',
                    },
                  ],
                })
              }
            >
              {t('d.campaign.addReminder')}
            </button>
          ) : null}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span>{t('d.campaign.appealDays')}</span>
            <input
              className="dk-input"
              type="number"
              min={0}
              max={365}
              disabled={readOnly}
              value={draft.appealWithinDays ?? ''}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  appealWithinDays: e.target.value === '' ? undefined : Number(e.target.value),
                })
              }
              style={{ width: 80 }}
            />
          </label>
          <span className="pd-k">{t('d.campaign.datesHint')}</span>
        </section>

        </div>
        <Messages draft={draft} setDraft={setDraft} v={v} readOnly={readOnly} />
      </div>
      {error ? <p className="pd-error">{error}</p> : null}
      {dirty && !readOnly ? (
        <StickyActions note={t('d.campaign.unsaved')}>
          <button type="button" className="pd-btn" onClick={() => setDraft(v.campaign)}>
            {t('d.cancel')}
          </button>
          <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void save()}>
            {t('d.campaign.save')}
          </button>
        </StickyActions>
      ) : null}
      {/* N3: the same e-mails as the E-mails screen, folded here. */}
      <details className="pd-card dk-fold">
        <summary>
          <h2>{t('d.campaign.mails')}</h2>
        </summary>
        <Outbox roundId={round.id} bare />
      </details>
    </>
  );
}

function StepState({ d, closesOn, published }: { d: CampaignDate; closesOn: string; published: boolean }) {
  const { t, lang } = useI18n();
  if (d.sentAt)
    return (
      <span className="pd-pill" style={{ background: 'var(--success-tint)', color: 'var(--success)' }}>
        {t('d.campaign.sentTo', {
          n: fmtNum(d.reached ?? 0, lang),
          at: fmtDateTime(d.sentAt, lang),
        })}
      </span>
    );
  if (d.step === 'results') return <span className="pd-pill">{published ? t('d.campaign.resultsSent') : t('d.campaign.onPublish')}</span>;
  if (d.step === 'close' || d.step === 'appealsClose') return <span className="pd-k">{t('d.campaign.dateOnly')}</span>;
  if (published || d.on > closesOn)
    return (
      <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
        {t('d.campaign.afterClose')}
      </span>
    );
  return <span className="pd-pill">{t('d.campaign.planned')}</span>;
}

function Messages({ draft, setDraft, v, readOnly }: { draft: RoundCampaign; setDraft(c: RoundCampaign): void; v: CampaignView; readOnly: boolean }) {
  const { t } = useI18n();
  const [key, setKey] = useState<MsgKey>('waitlisted');
  const [lang, setLang] = useState<Lang>('fr');
  const msg: CampaignMessage | undefined = key === 'announce' ? draft.announce : key === 'reminder' ? draft.reminder : draft.results?.[key];
  const put = (m: CampaignMessage) => setDraft(key === 'announce' ? { ...draft, announce: m } : key === 'reminder' ? { ...draft, reminder: m } : { ...draft, results: { ...draft.results, [key]: m } });
  const preview = v.previews.find((p) => p.outcome === key && p.lang === lang);
  const savedSame = JSON.stringify(msg) === JSON.stringify(key === 'announce' ? v.campaign.announce : key === 'reminder' ? v.campaign.reminder : v.campaign.results?.[key as CampaignOutcome]);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 style={{ margin: 0 }}>{t('d.campaign.messages')}</h2>
      <Tabs size="s" label={t('d.campaign.messages')} value={key} onChange={(k) => setKey(k as MsgKey)} items={MSG_KEYS.map((k) => ({ id: k, label: t(`d.campaign.msg.${k}`) }))} />
      <Tabs size="s" label={t('d.campaign.language')} value={lang} onChange={(x) => setLang(x as Lang)} items={LANGS.map((x) => ({ id: x, label: x.toUpperCase() }))} />
      {msg ? (
        <>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="pd-k">{t('d.campaign.subject')}</span>
            <input
              className="dk-input"
              disabled={readOnly}
              value={msg.subject[lang] ?? ''}
              placeholder={msg.subject.fr}
              onChange={(e) =>
                put({
                  ...msg,
                  subject: { ...msg.subject, [lang]: e.target.value },
                })
              }
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="pd-k">{t('d.campaign.body')}</span>
            <textarea
              className="dk-input"
              rows={5}
              disabled={readOnly}
              value={msg.body[lang] ?? ''}
              placeholder={msg.body.fr}
              onChange={(e) => put({ ...msg, body: { ...msg.body, [lang]: e.target.value } })}
            />
          </label>
          <span className="pd-k">{t('d.campaign.placeholders')}</span>
        </>
      ) : null}
      {preview && savedSame ? (
        <div style={{ background: 'var(--bg-alt)', borderRadius: 8, padding: 10 }}>
          <div className="pd-k">{t('d.campaign.preview', { n: preview.people })}</div>
          <b>{preview.subject}</b>
          <p style={{ margin: '4px 0 0', whiteSpace: 'pre-line' }}>{preview.body}</p>
        </div>
      ) : preview ? (
        <span className="pd-k">{t('d.campaign.previewAfterSave')}</span>
      ) : null}
    </section>
  );
}

/** The e-mails the tool wrote (the demo sends nothing): newest first, one opens to its text. */
export function Outbox({ roundId, employeeId, title, bare, hideNote }: { roundId?: string; employeeId?: string; title?: string; bare?: boolean; hideNote?: boolean }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/desk/outbox', {
    query: {
      ...(roundId ? { roundId } : {}),
      ...(employeeId ? { employeeId } : {}),
    },
  });
  const [limit, setLimit] = useState(20);
  return (
    <section className={bare ? undefined : 'pd-card'} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {bare ? null : <h2 style={{ margin: 0 }}>{title ?? t('d.outbox.title')}</h2>}
      {hideNote ? null : <span className="pd-k">{t('d.outbox.demo')}</span>}
      <Show res={res}>
        {(all: OutboxEmail[]) => {
          // R5 (N-10): digests not sent yet go under "To be sent", never among the sent e-mails.
          const scheduled = all.filter((m) => m.scheduled);
          const mails = all.filter((m) => !m.scheduled);
          const table = (rows: OutboxEmail[]) => (
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('d.outbox.at')}</th>
                  <th>{t('d.outbox.to')}</th>
                  <th>{t('d.campaign.subject')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(m.at, lang)}</td>
                    <td>
                      {m.to}
                      <div className="pd-k">
                        {m.employeeId} · {m.lang.toUpperCase()}
                        {m.digest ? ` · ${t('d.outbox.digest')}` : ''}
                      </div>
                    </td>
                    <td>
                      <details>
                        <summary>{m.subject}</summary>
                        <pre
                          style={{
                            whiteSpace: 'pre-wrap',
                            font: 'inherit',
                            margin: '6px 0 0',
                          }}
                        >
                          {m.body}
                        </pre>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
          return (
            <>
              {scheduled.length ? (
                <div data-testid="outbox-scheduled" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <b>{t('d.r5.toBeSent', { time: fmtDateTime(scheduled[0]!.at, lang) })}</b>
                  {table(scheduled)}
                </div>
              ) : null}
              {mails.length ? (
                <>
                  {scheduled.length ? <b>{t('d.r5.sent')}</b> : null}
                  {table(mails.slice(0, limit))}
                  {mails.length > limit ? (
                    <button type="button" className="pd-btn" style={{ alignSelf: 'flex-start' }} onClick={() => setLimit(limit + 50)}>
                      {t('d.outbox.more', { n: mails.length - limit })}
                    </button>
                  ) : null}
                </>
              ) : scheduled.length ? null : (
                <p className="pd-k">{t('d.outbox.none')}</p>
              )}
            </>
          );
        }}
      </Show>
    </section>
  );
}
