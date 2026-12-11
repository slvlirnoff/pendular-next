/**
 * AG4/AG5: correct the address on record (not a move): search the address or drag the pin, see
 * what it changes (commute, each request's rules, the place in published yearly rounds), save. The
 * mobility manager and HR (staff records) correct; from an appeal, `appealOf` names the request.
 * Also the "Ask to confirm" dialog (AG3): the employee checks their home on the map.
 */
import { useState } from 'react';
import type { HomeAddress, LatLon } from '@pareto/parking';
import { addressOfLabel, pinLevel, type AddressText, type CorrectionPreview } from '@pareto/parking/contract';
import { useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';
import { fmtDate } from '../lib/format.js';
import { AddressSearch } from './AddressSearch.js';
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

export function CorrectAddress({ employeeId, name, home, appealOf, onClose: close }: { employeeId: string; name: string; home: HomeAddress; appealOf?: string; onClose(): void }) {
  const { t } = useI18n();
  const { refresh } = useApi();
  const company = useCompany();
  const canWrite = useCanWrite('employees');
  const { run, busy, error } = useAction();
  const [picked, setPicked] = useState<AddressText>({ address: home.address, postcode: home.postcode, town: home.town });
  const [pin, setPin] = useState<LatLon | null>(home.location ?? null);
  const [preview, setPreview] = useState<CorrectionPreview | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const onClose = () => {
    if (done) refresh();
    close();
  };
  const at = pin ?? home.location ?? company?.sites[0]?.location ?? { lat: 46.52, lon: 6.63 };
  const body = () => ({ ...picked, ...(pin ? { location: pin } : {}) });
  const look = async () => setPreview(await run('POST /api/desk/people/:id/address/preview', { params: { id: employeeId }, body: body() }, { refresh: false }));
  const save = async () => {
    // Run 5 C-03: the page behind refreshes when the dialog closes, so the confirmation stays in view.
    const a = await run('POST /api/desk/people/:id/address/correct', { params: { id: employeeId }, body: { ...body(), ...(appealOf ? { appealOf } : {}) } }, { refresh: false });
    if (a) setDone(a.status === 'pending' ? t('d.ag.waits', { name }) : a.reviews?.length ? t('d.ag.savedReviews', { name, n: a.reviews.length }) : t('d.ag.saved', { name, address: addressLine(a.requested) }));
  };
  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="ag-correct" onKeyDown={(e) => e.key === 'Escape' && onClose()} style={{ maxWidth: 640 }} data-testid="correct-address">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h2 id="ag-correct" style={{ margin: 0, fontSize: 18 }}>
            {t('d.ag.title', { name })}
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={onClose} aria-label={t('d.p2.close')}>
            ✕
          </button>
        </div>
        <span className="pd-k">
          {t('d.ag.now', { address: addressLine(home) })} <PinPill home={home} />
        </span>
        {done ? (
          <>
            <p role="status">{done}</p>
            <span>
              <button type="button" className="pd-btn pri" onClick={onClose}>
                {t('d.p3.close')}
              </button>
            </span>
          </>
        ) : (
          <>
            <span className="pd-k">{t('d.ag.hint')}</span>
            <AddressSearch
              label={t('d.addr.search')}
              value=""
              autoFocus
              onPick={(h) => {
                setPin({ lat: h.lat, lon: h.lon });
                const a = h.kind === 'address' ? addressOfLabel(h.label) : null;
                if (a) setPicked(a);
                setPreview(null);
              }}
            />
            <b>{addressLine(picked)}</b>
            <PinMap key={`${at.lat},${at.lon}`} at={at} value={pin} onMove={(p) => (setPin(p), setPreview(null))} height={240} />
            {preview ? <CorrectionPreviewNote p={preview} /> : null}
            <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="pd-btn" onClick={onClose}>
                {t('d.p2.cancel')}
              </button>
              <button type="button" className="pd-btn" disabled={busy || !pin} onClick={() => void look()} data-testid="correction-look">
                {t('d.ag.look')}
              </button>
              <button type="button" className="pd-btn pri" disabled={busy || !canWrite || !pin} onClick={() => void save()} data-testid="correction-save">
                {t(appealOf ? 'd.ag.saveAppeal' : 'd.ag.save')}
              </button>
            </span>
            {canWrite ? null : <span className="pd-k">{t('d.ro.employees')}</span>}
            {error ? <p className="pd-error">{error}</p> : null}
          </>
        )}
      </div>
    </div>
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
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="ag-ask" onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="ask-address">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h2 id="ag-ask" style={{ margin: 0, fontSize: 18 }}>
            {label}
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={() => onClose()} aria-label={t('d.p2.close')}>
            ✕
          </button>
        </div>
        {sent ? (
          <>
            <p role="status">{t('d.ag.askSent', { n: sent.n, date: sent.due ? fmtDate(sent.due, lang) : '' })}</p>
            <span>
              <button type="button" className="pd-btn pri" onClick={() => onClose(true)}>
                {t('d.p3.close')}
              </button>
            </span>
          </>
        ) : (
          <>
            <span className="pd-k">{t('d.ag.askHint')}</span>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="pd-k">{t('d.ag.askText')}</span>
              <textarea className="dk-input" rows={3} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
            </label>
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="pd-btn" onClick={() => onClose()}>
                {t('d.p2.cancel')}
              </button>
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void send()} data-testid="ask-send">
                {t('d.ag.askSend', { n: employeeIds.length })}
              </button>
            </span>
            {error ? <p className="pd-error">{error}</p> : null}
          </>
        )}
      </div>
    </div>
  );
}

/** The open ask of a person, if any (for the person page's Home line). */
export function useOpenAsk(employeeId: string) {
  const res = useRoute('GET /api/desk/address-asks', { query: { status: 'open' } });
  return res.state === 'ok' ? res.data.find((a) => a.employeeId === employeeId) ?? null : null;
}
