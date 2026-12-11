/**
 * A1: address changes asked by employees (T8). Each row says where the person lives now, where they
 * ask to move and when, and how many open requests or permits may change. Review opens the new
 * home on a map (search or drag to correct it), then Approve (the commute is computed again, any
 * request or permit whose rules no longer pass comes to the inbox) or Refuse with a reason.
 */
import { PersonName } from './InboxM5.js';
import { useEffect, useState } from 'react';
import type { AddressChangeRequest, HomeAddress, LatLon } from '@pareto/parking';
import { addressOfLabel, distanceM, type AddressText, type CorrectionPreview } from '@pareto/parking/contract';
import { FormActions, Panel, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany, useNames, useReadOnly, useRoWhy } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';
import { AddressSearch } from './AddressSearch.js';
import { PinMap } from './DeskMap.js';
import { CorrectionPreviewNote } from './CorrectAddress.js';

export const addressLine = (h: Pick<HomeAddress, 'address' | 'postcode' | 'town'>): string => [h.address, `${h.postcode} ${h.town}`.trim()].filter(Boolean).join(', ');

/** Run 5 C-03: a distance a reader takes in at once ("17.8 km", "350 m"). */
export const fmtDistance = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

/** Run 5 C-01: what the row of a pending change says: a correction is not a move, and what the person holds now. */
export function changeWhat(a: AddressChangeRequest, t: (k: string, p?: Record<string, string | number>) => string, lang: Parameters<typeof fmtDate>[1]): string {
  return a.kind === 'correction' ? t('d.dash.addrFix', { to: addressLine(a.requested) }) : t('d.dash.addrChange', { to: addressLine(a.requested), date: fmtDate(a.effectiveOn, lang) });
}
export function changeHolds(a: AddressChangeRequest, t: (k: string, p?: Record<string, string | number>) => string): string {
  return a.holds ? t('d.r3.ac.holds', { g: a.holds.grants, r: a.holds.requests }) : t('d.ac.affects', { n: a.affects?.requestIds.length ?? 0 });
}

export function AddressChanges() {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/desk/address-changes', { query: { status: 'pending' } });
  const names = useNames();
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  if (res.state !== 'ok' || (!res.data.length && !saved)) return null;
  const nameOf = (id: string) => names[id] ?? id;
  return (
    <section className="pd-card" style={{ padding: 0, overflow: 'hidden' }} aria-labelledby="ac">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 16px 8px' }}>
        <h2 id="ac">
          {t('d.ac.title')} <span className="pd-k">{res.data.length}</span>
        </h2>
        <span className="pd-k" style={{ maxWidth: 640 }}>{t('d.ac.hint')}</span>
      </div>
      {saved ? (
        <div className="dk-note" role="status" style={{ margin: '0 16px 8px' }}>
          {saved.map((x, k) => (
            <div key={k}>{x}</div>
          ))}
        </div>
      ) : null}
      {res.data.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="pd-table">
            <thead>
              <tr>
                <th>{t('d.col.employee')}</th>
                <th>{t('d.ac.now')}</th>
                <th>{t('d.ac.asked')}</th>
                <th>{t('d.col.why')}</th>
                <th>
                  <span className="dk-sr">{t('d.rounds.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {res.data.map((a) => (
                <Row
                  key={a.id}
                  a={a}
                  name={nameOf(a.employeeId)}
                  open={open === a.id}
                  onOpen={() => setOpen(open === a.id ? null : a.id)}
                  onDone={(lines) => {
                    setOpen(null);
                    setSaved(lines);
                  }}
                  lang={lang}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function Row({ a, name, open, onOpen, onDone, lang }: { a: AddressChangeRequest; name: string; open: boolean; onOpen(): void; onDone(lines: string[]): void; lang: Parameters<typeof fmtDate>[1] }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  return (
    <>
      <tr>
        <td>
          <div className="dk-nowrap">
            <PersonName id={a.employeeId} name={name} />
          </div>
          <div className="pd-k">{t('d.ac.sent', { date: fmtDate(a.createdAt, lang) })}</div>
        </td>
        <td>{addressLine(a.current)}</td>
        <td>
          <div style={{ fontWeight: 600 }}>{addressLine(a.requested)}</div>
          {a.kind === 'correction' ? (
            <div className="pd-k">
              <span className="pd-pill">{t('d.ag.kind.correction')}</span> {a.needsDesk?.length ? a.needsDesk.map((c) => t(`d.ag.check.${c}`)).join(' · ') : null}
            </div>
          ) : (
            <div className="pd-k">{t('d.ac.from', { date: fmtDate(a.effectiveOn, lang) })}</div>
          )}
          {a.note ? <div className="pd-k">“{a.note}”</div> : null}
        </td>
        <td className="pd-k">{changeHolds(a, t)}</td>
        <td style={{ textAlign: 'right' }}>
          <button type="button" className="pd-btn pd-btn-s" aria-expanded={open} onClick={onOpen}>
            {t('d.ac.review')}
          </button>
        </td>
      </tr>
      {open ? <AddressChangeReview a={a} name={name} readOnly={readOnly} onDone={onDone} onClose={onOpen} /> : null}
    </>
  );
}

export function AddressChangeReview({ a, name, readOnly, onDone, onClose }: { a: AddressChangeRequest; name: string; readOnly: boolean; onDone(lines: string[]): void; onClose(): void }) {
  const { t, lang } = useI18n();
  const roWhy = useRoWhy();
  const company = useCompany();
  const { run, busy, error } = useAction();
  const fallback = a.requested.location ?? company?.sites[0]?.location ?? { lat: 46.52, lon: 6.63 };
  const [pin, setPin] = useState<LatLon | null>(a.requested.location ?? null);
  const [moved, setMoved] = useState(false);
  const [text, setText] = useState<AddressText | null>(null);
  const [reason, setReason] = useState('');
  const shown = text ?? a.requested;
  // Run 5 C-01: as HR's "See what changes": commute, each rule, the round's tier and rank, from the new pin.
  const [preview, setPreview] = useState<CorrectionPreview | null>(null);
  const look = async (p: LatLon | null = pin, addr: AddressText = shown) => {
    if (!p) return;
    const r = await run('POST /api/desk/people/:id/address/preview', { params: { id: a.employeeId }, body: { address: addr.address, postcode: addr.postcode, town: addr.town, location: p } }, { refresh: false });
    setPreview(r);
  };
  useEffect(() => {
    void look();
    // Once on open; a moved pin asks again with the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const was = a.current.location ?? null;
  const dist = was && pin ? distanceM(was, pin) : null;
  const decide = async (approve: boolean) => {
    const r = await run('POST /api/desk/address-changes/:id/decide', {
      params: { id: a.id },
      body: { approve, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(approve && pin && (moved || !a.requested.location) ? { location: pin } : {}), ...(approve && text ? { address: text } : {}) },
    });
    if (!r) return;
    if (!approve) return onDone([t('d.ac.refused', { name })]);
    if (a.kind === 'correction') return onDone([r.reviews?.length ? t('d.ag.savedReviews', { name, n: r.reviews.length }) : t('d.ag.saved', { name, address: addressLine(shown) })]);
    const flagged = r.affects?.requestIds.length ?? 0;
    if (r.status === 'approved' && !r.appliedOn && r.approvedHome) return onDone([t('d.ac.approvedFrom', { name, address: addressLine(shown), date: fmtDate(r.effectiveOn, lang) })]);
    onDone([t('d.ac.approved', { name, address: addressLine(shown) }), t('d.ac.flagged', { n: flagged })]);
  };
  return (
    <Panel
      kind="wide"
      title={`${name} · ${addressLine(a.requested)}`}
      sub={
        <>
          {t('d.ag.now', { address: addressLine(a.current) })}
          {dist !== null ? ` · ${t('d.ag.moved', { dist: fmtDistance(dist) })}` : ''}
        </>
      }
      onClose={onClose}
      testId="address-change-review"
      footer={
        <FormActions
          onCancel={onClose}
          note={error ? <span className="pd-error">{error}</span> : t('d.addr.source')}
          danger={
            <button type="button" className="pd-btn" disabled={busy || readOnly || !reason.trim()} title={roWhy ?? (!reason.trim() ? t('d.request.needReason') : undefined)} onClick={() => void decide(false)}>
              {t('d.ac.refuse')}
            </button>
          }
        >
          <button type="button" className="pd-btn pri" disabled={busy || readOnly || !pin} title={roWhy} onClick={() => void decide(true)}>
            {t(a.kind === 'correction' ? 'd.ag.approveCorrection' : 'd.ac.approve')}
          </button>
        </FormActions>
      }
    >
      <div className="pd-panel-map">
        <PinMap
          at={fallback}
          was={was}
          value={pin}
          onMove={(p) => {
            setPin(p);
            setMoved(true);
            setPreview(null);
          }}
        />
      </div>
      <div className="pd-panel-aside">
        {!a.requested.location && !moved ? <span className="pd-error">{t('d.ac.notFound')}</span> : <span className="pd-k">{t('d.ac.pin')}</span>}
        <AddressSearch
          label={t('d.addr.search')}
          value={addressLine(a.requested)}
          onPick={(h) => {
            setPin({ lat: h.lat, lon: h.lon });
            setMoved(true);
            const picked = h.kind === 'address' ? addressOfLabel(h.label) : null;
            if (picked) setText(picked);
            setPreview(null);
          }}
        />
        {preview ? (
          <CorrectionPreviewNote p={preview} />
        ) : (
          <span>
            <button type="button" className="pd-btn" disabled={busy || !pin} onClick={() => void look()} data-testid="change-look">
              {t('d.r3.ac.look')}
            </button>
          </span>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.ac.reason')}</span>
          <textarea className="dk-input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} disabled={readOnly} placeholder={roWhy} />
        </label>
      </div>
    </Panel>
  );
}
