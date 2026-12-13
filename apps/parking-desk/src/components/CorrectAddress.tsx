/**
 * AG4/AG5: correct the address on record (not a move): search the address or drag the pin, see
 * what it changes (commute, each request's rules, the place in published yearly rounds), save. The
 * mobility manager and HR (staff records) correct; from an appeal, `appealOf` names the request.
 * Also the "Ask to confirm" dialog (AG3): the employee checks their home on the map.
 */
import { useEffect, useState } from 'react';
import type { HomeAddress, LatLon } from '@pareto/parking';
import { addressOfLabel, pinLevel, type AddressText, type CorrectionPreview } from '@pareto/parking/contract';
import { FormActions, Notice, Panel, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';
import { fmtDate } from '../lib/format.js';
import { AddressSearch } from './AddressSearch.js';
import { searchAddress, type AddressHit } from '../lib/geosearch.js';
import { addressLine, fmtDistance } from './AddressChanges.js';
import { PinMap } from './DeskMap.js';

const SIGNAL = { background: 'var(--signal-tint)', color: 'var(--signal)' };

/** How sure the pin is, as a pill (confirmed, house, street, town, not found, doubtful). */
export function PinPill({ home }: { home: HomeAddress }) {
  const { t } = useI18n();
  const level = pinLevel(home);
  return (
    <span className="pd-pill" style={level === 'house' || level === 'confirmed' ? undefined : SIGNAL} title={home.doubts?.length ? home.doubts.map((d) => t(`d.ag.doubt.${d}`)).join(' · ') : undefined}>
      {t(`d.ag.level.${level}`)}
    </span>
  );
}

const fig = (f: CorrectionPreview['before'], t: (k: string) => string) => (f ? [f.ptMin !== null ? `${t('d.mode.pt')} ${f.ptMin} min` : null, f.carMin !== null ? `${t('d.mode.car')} ${f.carMin} min` : null].filter(Boolean).join(' · ') || '–' : '–');

/** The figures a correction changes (HR's dialog and the mobility manager's review of a pending change). */
export function CorrectionPreviewNote({ p }: { p: CorrectionPreview }) {
  const { t, l } = useI18n();
  const changed = p.rules.filter((r) => r.before !== r.after);
  return (
    <div className="dk-note" role="status" data-testid="correction-preview" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span>
        <b>{t('d.ag.commute')}</b> {fig(p.before, t)} → {fig(p.after, t)}
        {p.movedM !== null ? <span className="pd-k"> · {t('d.ag.moved', { dist: fmtDistance(p.movedM) })}</span> : null}
      </span>
      {changed.length ? (
        changed.map((r) => (
          <span key={r.requestId}>
            {l(r.offerName)}: {t(`d.ag.rule.${r.before}`)} → <b>{t(`d.ag.rule.${r.after}`)}</b>
          </span>
        ))
      ) : (
        <span className="pd-k">{t('d.ag.rulesSame', { n: p.rules.length })}</span>
      )}
      {p.rounds.map((r) => (
        <span key={r.roundId}>
          {t('d.ag.round')}: {t(r.before.granted ? 'd.ag.granted' : 'd.ag.notGranted', { tier: r.before.tier ?? '–', rank: r.before.rank ?? '–' })} → <b>{t(r.after.granted ? 'd.ag.granted' : 'd.ag.notGranted', { tier: r.after.tier ?? '–', rank: r.after.rank ?? '–' })}</b>
        </span>
      ))}
      {p.rounds.some((r) => r.after.granted && !r.before.granted) ? <span className="pd-k">{t('d.ag.reviewNote')}</span> : null}
    </div>
  );
}

/** Register entries (swisstopo building addresses) for a text: the desk picks one, or places the pin. */
function RegisterHits({ text, onUse }: { text: string; onUse(h: AddressHit): void }) {
  const { t } = useI18n();
  const [hits, setHits] = useState<AddressHit[] | null>(null);
  useEffect(() => {
    if (text.trim().length < 4) return setHits([]);
    const ctl = new AbortController();
    searchAddress(text, ctl.signal)
      .then((r) => setHits(r.filter((h) => h.kind === 'address').slice(0, 4)))
      .catch(() => setHits([]));
    return () => ctl.abort();
  }, [text]);
  if (hits === null) return null;
  return (
    <div className="pd-stack" data-testid="register-hits">
      <span className="pd-k">{t('d.ac2.register')}</span>
      {hits.length ? (
        hits.map((h) => (
          <div key={h.label} className="pd-row">
            <span>{h.label}</span>
            <button type="button" className="pd-btn pd-btn-s" onClick={() => onUse(h)}>
              {t('d.ac2.use')}
            </button>
          </div>
        ))
      ) : (
        <span className="pd-k">{t('d.ac2.noHit')}</span>
      )}
    </div>
  );
}

/**
 * The one desk address panel (Cyprien 11 Dec): what the employee wrote (a "Report a wrong address",
 * an appeal's address, an answer to an ask), the address on record, the register's entries, the map;
 * then Set address, Ask the employee, Ask HR, or Keep as is. Opened from the dashboard task, the
 * request page, the person page and Employees > Addresses to check. Every save is a correction
 * record; a statement waiting for the desk is approved or refused, never left behind.
 */
export function CorrectAddress({ employeeId, name, home, appealOf, onClose: close }: { employeeId: string; name: string; home: HomeAddress; appealOf?: string; onClose(): void }) {
  const { t, lang } = useI18n();
  const { refresh } = useApi();
  const company = useCompany();
  const canWrite = useCanWrite('employees');
  const me = useRoute('GET /api/me', {});
  const isHr = me.state === 'ok' && me.data.kind === 'desk' && me.data.user.role === 'hr';
  const { run, busy, error } = useAction();
  const pendingRes = useRoute('GET /api/desk/address-changes', { query: { status: 'pending' } });
  const stated = pendingRes.state === 'ok' ? pendingRes.data.find((a) => a.employeeId === employeeId && a.kind === 'correction') : undefined;
  const asksRes = useRoute('GET /api/desk/address-asks', {});
  const hrAsk = asksRes.state === 'ok' ? asksRes.data.filter((a) => a.employeeId === employeeId && a.to === 'hr' && a.status !== 'cancelled').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : undefined;
  const [picked, setPicked] = useState<AddressText>({ address: home.address, postcode: home.postcode, town: home.town });
  const [pin, setPin] = useState<LatLon | null>(home.location ?? null);
  const [seeded, setSeeded] = useState(false);
  // A statement waiting: start from what the employee wrote (and its geocoded point, if any).
  useEffect(() => {
    if (seeded || !stated) return;
    setSeeded(true);
    setPicked({ address: stated.requested.address, postcode: stated.requested.postcode, town: stated.requested.town });
    if (stated.requested.location) setPin(stated.requested.location);
  }, [stated, seeded]);
  const [preview, setPreview] = useState<CorrectionPreview | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [mode, setMode] = useState<null | 'keep' | 'hr' | 'hrAnswer' | 'ask'>(null);
  const [text, setText] = useState('');
  const onClose = () => {
    if (done) refresh();
    close();
  };
  const at = pin ?? home.location ?? company?.sites[0]?.location ?? { lat: 46.52, lon: 6.63 };
  const body = () => ({ ...picked, ...(pin ? { location: pin } : {}) });
  const look = async () => setPreview(await run('POST /api/desk/people/:id/address/preview', { params: { id: employeeId }, body: body() }, { refresh: false }));
  const save = async () => {
    // Run 5 C-03: the page behind refreshes when the panel closes, so the confirmation stays in view.
    if (stated) {
      // The employee's statement is what the desk approves (its record keeps who asked and why).
      const a = await run('POST /api/desk/address-changes/:id/decide', { params: { id: stated.id }, body: { approve: true, ...(pin ? { location: pin } : {}), address: picked } }, { refresh: false });
      if (a) setDone(a.reviews?.length ? t('d.ag.savedReviews', { name, n: a.reviews.length }) : t('d.ag.saved', { name, address: addressLine(a.requested) }));
      return;
    }
    const a = await run('POST /api/desk/people/:id/address/correct', { params: { id: employeeId }, body: { ...body(), ...(appealOf ? { appealOf } : {}) } }, { refresh: false });
    if (a) setDone(a.status === 'pending' ? t('d.ag.waits', { name }) : a.reviews?.length ? t('d.ag.savedReviews', { name, n: a.reviews.length }) : t('d.ag.saved', { name, address: addressLine(a.requested) }));
  };
  const keep = async () => {
    if (!stated || !text.trim()) return;
    const a = await run('POST /api/desk/address-changes/:id/decide', { params: { id: stated.id }, body: { approve: false, reason: text.trim() } }, { refresh: false });
    if (a) setDone(t('d.ac2.kept', { name }));
  };
  const askHr = async () => {
    const a = await run('POST /api/desk/people/:id/address/ask-hr', { params: { id: employeeId }, body: text.trim() ? { text: text.trim() } : {} }, { refresh: false });
    if (a) (setMode(null), setText(''), asksRes.state === 'ok' && refresh());
  };
  const answerHr = async () => {
    if (!hrAsk || !text.trim()) return;
    const a = await run('POST /api/desk/address-asks/:id/answer', { params: { id: hrAsk.id }, body: { text: text.trim() } }, { refresh: false });
    if (a) (setMode(null), setText(''), refresh());
  };
  const appealId = stated?.appealOf ?? appealOf;
  return (
    <>
      <Panel
        kind="wide"
        title={t('d.ac2.title', { name })}
        sub={
          <>
            {t('d.ag.now', { address: addressLine(home) })} <PinPill home={home} />
          </>
        }
        onClose={onClose}
        testId="correct-address"
        footer={
          done ? (
            <FormActions>
              <button type="button" className="pd-btn pri" onClick={onClose}>
                {t('d.p3.close')}
              </button>
            </FormActions>
          ) : mode === 'keep' ? (
            <FormActions onCancel={() => setMode(null)} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
              <button type="button" className="pd-btn pri" disabled={busy || !canWrite || !text.trim()} onClick={() => void keep()} data-testid="address-keep">
                {t('d.ac2.keep')}
              </button>
            </FormActions>
          ) : (
            <FormActions
              onCancel={onClose}
              cancelLabel={t('d.p2.cancel')}
              note={error ? <span className="pd-error">{error}</span> : busy ? <span role="status" data-testid="correction-saving">{t('d.s3.addrSaving')}</span> : canWrite ? null : t('d.ro.employees')}
              danger={
                stated ? (
                  <button type="button" className="pd-btn" disabled={busy || !canWrite} onClick={() => (setMode('keep'), setText(''))} data-testid="address-keep-open">
                    {t('d.ac2.keep')}
                  </button>
                ) : undefined
              }
            >
              <button type="button" className="pd-btn" disabled={busy || !pin} onClick={() => void look()} data-testid="correction-look">
                {t('d.ag.look')}
              </button>
              <button type="button" className="pd-btn pri" disabled={busy || !canWrite || !pin || !picked.address.trim() || !picked.town.trim()} onClick={() => void save()} data-testid="correction-save">
                {t(appealId ? 'd.ag.saveAppeal' : 'd.ac2.set')}
              </button>
            </FormActions>
          )
        }
      >
        <div className="pd-panel-map">
          <PinMap key={employeeId} at={at} {...(home.location ? { was: home.location } : {})} value={pin} onMove={(p) => (setPin(p), setPreview(null))} />
        </div>
        <div className="pd-panel-aside">
          {done ? (
            <Notice>{done}</Notice>
          ) : (
            <>
              {stated ? (
                <Notice>
                  <b>{t('d.ac2.stated')}</b>: {addressLine(stated.requested)}
                  {stated.note ? ` · “${stated.note}”` : ''}
                  {stated.appealOf ? <span className="pd-k"> · {t('d.ac2.fromAppeal', { id: stated.appealOf })}</span> : null}
                </Notice>
              ) : null}
              {hrAsk ? (
                <span className="pd-k" data-testid="hr-ask">
                  {t('d.ac2.hrAsked', { date: fmtDate(hrAsk.createdAt.slice(0, 10), lang) })}
                  {hrAsk.text ? ` · “${hrAsk.text}”` : ''}
                  {hrAsk.answerText ? (
                    <>
                      {' · '}
                      <b>{t('d.ac2.hrSays', { text: hrAsk.answerText })}</b>
                    </>
                  ) : null}
                </span>
              ) : null}
              {mode === 'keep' ? (
                <label className="dk-field">
                  <span className="pd-k">{t('d.ac2.keepReason')}</span>
                  <textarea className="dk-input" rows={3} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
                </label>
              ) : (
                <>
                  <RegisterHits
                    text={addressLine(stated?.requested ?? home)}
                    onUse={(h) => {
                      setPin({ lat: h.lat, lon: h.lon });
                      const a = addressOfLabel(h.label);
                      if (a) setPicked(a);
                      setPreview(null);
                    }}
                  />
                  <span className="pd-k">{t('d.ac2.hint', { name })}</span>
                  <AddressSearch
                    label={t('d.addr.search')}
                    value=""
                    onPick={(h) => {
                      setPin({ lat: h.lat, lon: h.lon });
                      const a = h.kind === 'address' ? addressOfLabel(h.label) : null;
                      if (a) setPicked(a);
                      setPreview(null);
                    }}
                  />
                  {/* Sim run 3 (Gratta-Paille 23): a house the register lacks is typed here, the pin placed by hand. */}
                  <span className="pd-k">{t('d.s3.manualHint')}</span>
                  <div className="pd-row dk-addr-text" data-testid="address-text">
                    <label className="dk-field dk-addr-street">
                      <span className="pd-k">{t('d.s3.street')}</span>
                      <input className="dk-input" value={picked.address} maxLength={200} onChange={(e) => (setPicked({ ...picked, address: e.target.value }), setPreview(null))} data-testid="address-street" />
                    </label>
                    <label className="dk-field dk-addr-postcode">
                      <span className="pd-k">{t('d.s3.postcode')}</span>
                      <input className="dk-input" value={picked.postcode} maxLength={4} inputMode="numeric" onChange={(e) => (setPicked({ ...picked, postcode: e.target.value }), setPreview(null))} />
                    </label>
                    <label className="dk-field dk-addr-town">
                      <span className="pd-k">{t('d.s3.town')}</span>
                      <input className="dk-input" value={picked.town} maxLength={100} onChange={(e) => (setPicked({ ...picked, town: e.target.value }), setPreview(null))} />
                    </label>
                  </div>
                  {preview ? <CorrectionPreviewNote p={preview} /> : null}
                  {isHr ? <span className="pd-k">{t('d.ac2.hrRecordOnly')}</span> : null}
                  {mode === 'hr' || mode === 'hrAnswer' ? (
                    <label className="dk-field">
                      <span className="pd-k">{t(mode === 'hr' ? 'd.ac2.hrText' : 'd.ac2.hrAnswerText')}</span>
                      <textarea className="dk-input" rows={2} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
                      <span className="pd-row">
                        <button type="button" className="pd-btn pd-btn-s pri" disabled={busy || !canWrite || (mode === 'hrAnswer' && !text.trim())} onClick={() => void (mode === 'hr' ? askHr() : answerHr())} data-testid="hr-send">
                          {t(mode === 'hr' ? 'd.ac2.hrSend' : 'd.ac2.hrAnswer')}
                        </button>
                        <button type="button" className="pd-linkbtn" onClick={() => (setMode(null), setText(''))}>
                          {t('d.p2.cancel')}
                        </button>
                      </span>
                    </label>
                  ) : (
                    <span className="pd-row">
                      <button type="button" className="pd-linkbtn" disabled={!canWrite} onClick={() => setMode('ask')} data-testid="address-ask-employee">
                        {t('d.ac2.askEmp', { name })}
                      </button>
                      {hrAsk?.status === 'open' && isHr ? (
                        <button type="button" className="pd-linkbtn" onClick={() => (setMode('hrAnswer'), setText(''))} data-testid="hr-answer">
                          {t('d.ac2.hrAnswer')}
                        </button>
                      ) : hrAsk?.status !== 'open' && !isHr ? (
                        <button type="button" className="pd-linkbtn" disabled={!canWrite} onClick={() => (setMode('hr'), setText(''))} data-testid="address-ask-hr">
                          {t('d.ac2.askHr')}
                        </button>
                      ) : null}
                    </span>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </Panel>
      {mode === 'ask' ? <AskAddress employeeIds={[employeeId]} label={t('d.ag.askTitle', { name })} onClose={() => setMode(null)} /> : null}
    </>
  );
}

/** AG3: ask one or more people to check their home on the map, with an optional message. */
export function AskAddress({ employeeIds, label, onClose }: { employeeIds: string[]; label: string; onClose(done?: boolean): void }) {
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const [text, setText] = useState('');
  const [sent, setSent] = useState<{ n: number; due: string } | null>(null);
  const send = async () => {
    const r = await run('POST /api/desk/address-asks', { body: { employeeIds, ...(text.trim() ? { text: text.trim() } : {}) } });
    if (r) setSent({ n: r.length, due: r[0]?.dueOn ?? '' });
  };
  return (
    <Panel
      title={label}
      onClose={() => onClose()}
      testId="ask-address"
      footer={
        sent ? (
          <FormActions>
            <button type="button" className="pd-btn pri" onClick={() => onClose(true)}>
              {t('d.p3.close')}
            </button>
          </FormActions>
        ) : (
          <FormActions onCancel={() => onClose()} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void send()} data-testid="ask-send">
              {t('d.ag.askSend', { n: employeeIds.length })}
            </button>
          </FormActions>
        )
      }
    >
      {sent ? (
        <Notice>{t('d.ag.askSent', { n: sent.n, date: sent.due ? fmtDate(sent.due, lang) : '' })}</Notice>
      ) : (
        <>
          <span className="pd-k">{t('d.ag.askHint')}</span>
          <label className="dk-field">
            <span className="pd-k">{t('d.ag.askText')}</span>
            <textarea className="dk-input" rows={3} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
          </label>
        </>
      )}
    </Panel>
  );
}

/** The open ask of a person, if any (for the person page's Home line). */
export function useOpenAsk(employeeId: string) {
  const res = useRoute('GET /api/desk/address-asks', { query: { status: 'open' } });
  return res.state === 'ok' ? res.data.find((a) => a.employeeId === employeeId && a.to !== 'hr') ?? null : null;
}
