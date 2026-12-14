/**
 * The desk's proof viewer (T11): every document of a request (and of its appeal) with a preview
 * of the file, a button to open it in a new tab, and, for invoices and receipts, what the desk
 * reads on it (amount, date, item, period) with the amount to pay, capped by the offer.
 *
 * T1 mounts it on the A2 task card; until then RequestDetail shows it in the declared section.
 * Files are fetched with the demo user's header (the API serves them to the desk and the owner
 * only), then shown from a blob: URL. In mock mode a file is already a data: URL.
 */
import { useEffect, useState } from 'react';
import type { DocumentKind, Offer, ParkingRequest, Proof, ProofItem } from '@pareto/parking';
import { AUDIT_REASON_HEADER, DEMO_COMPANY_HEADER, DEMO_USER_HEADER, type ProofFactsBody } from '@pareto/parking/contract';
import { HAS_AMOUNT, payableFor, ptPassCheck, type Payable } from '@pareto/parking/proofs';

/** Documents the desk reads facts from: amounts and dates, and (B6, Y3) the dates a medical certificate covers. */
const HAS_FACTS: DocumentKind[] = [...HAS_AMOUNT, 'medicalCertificate'];
import { formatChf, rememberedCompany, useApi, useI18n, DateField } from '@pareto/parking-ui';
import type { Lang } from '@pareto/parking';
import { useAction } from '../lib/data.js';
import { useAskReason } from './ReasonPrompt.js';
import { fmtDate } from '../lib/format.js';

/** Items the desk can pick, per document kind. */
export const ITEMS_FOR: Partial<Record<Proof['kind'], ProofItem[]>> = { bikeInvoice: ['bike', 'ebike', 'cargoBike', 'other'], ptReceipt: ['ptPass', 'other'] };

/** Request proofs then the appeal's, each once (an appeal's proofs are also on the request). */
export function proofsOf(r: Pick<ParkingRequest, 'proofs' | 'appeal'>): { proof: Proof; fromAppeal: boolean }[] {
  const appealIds = new Set(r.appeal?.proofs.map((p) => p.id) ?? []);
  const seen = new Set<string>();
  const out: { proof: Proof; fromAppeal: boolean }[] = [];
  for (const p of [...r.proofs, ...(r.appeal?.proofs ?? [])]) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ proof: p, fromAppeal: appealIds.has(p.id) });
  }
  return out;
}

/** What the desk is typing, as strings (inputs), and the body to send for it. */
export interface FactsDraft {
  amount: string;
  date: string;
  item: string;
  from: string;
  to: string;
}
export const draftOf = (p: Proof): FactsDraft => ({ amount: p.amountChf !== undefined ? String(p.amountChf) : '', date: p.documentDate ?? '', item: p.item ?? '', from: p.coversPeriod?.from ?? '', to: p.coversPeriod?.to ?? '' });

/** "1'290.50", "1290,50" → 1290.5; null when empty or not a number. */
export function parseChf(s: string): number | null {
  const t = s.replace(/[\s'’]/g, '').replace(/^CHF/i, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export function factsBody(d: FactsDraft, kind: Proof['kind']): ProofFactsBody {
  const body: ProofFactsBody = { amountChf: parseChf(d.amount), documentDate: d.date || null, item: (d.item || null) as ProofItem | null };
  // B6 (Y3): a medical certificate's dates, checked against the stay asked.
  if (kind === 'ptReceipt' || kind === 'medicalCertificate') body.coversPeriod = d.from && d.to ? { from: d.from, to: d.to } : null;
  return body;
}

/** "CHF 600 to pay: 50% of CHF 1,460 = CHF 730, capped at CHF 600." */
export function payLine(p: Payable, amount: number, lang: Lang, t: (k: string, v?: Record<string, string | number>) => string): string {
  const chf = (n: number) => formatChf(n, lang, { decimals: Number.isInteger(n) ? 0 : 2 });
  const parts = [t('d.proof.toPay', { chf: chf(p.chf) })];
  if (p.pct !== undefined) parts.push(t('d.proof.share', { pct: p.pct, amount: chf(amount), share: chf(p.beforeCapChf) }));
  if (p.capped && p.capChf !== undefined) parts.push(t('d.proof.capped', { cap: chf(p.capChf) }));
  else if (p.capChf !== undefined) parts.push(t('d.proof.underCap', { cap: chf(p.capChf) }));
  return parts.join(' · ');
}

type Loaded = { state: 'none' } | { state: 'loading' } | { state: 'ok'; url: string; type: string } | { state: 'error'; message: string } | { state: 'reason'; give(reason: string): void };

/**
 * The file as a blob: URL the page may show and open; fetched with the demo user's header.
 * A5 (Q11): a proof of a person with no open request needs a reason (asked, then sent with it).
 */
export function useFile(fileUrl: string | undefined, context?: string): Loaded {
  const { user } = useApi();
  const [res, setRes] = useState<Loaded>({ state: fileUrl ? 'loading' : 'none' });
  // R5 (N-10): opened from a request's page, the request is the reason (no failed read in the background).
  const [reason, setReason] = useState<string | null>(context ?? null);
  useEffect(() => {
    if (!fileUrl) return setRes({ state: 'none' });
    let live = true;
    let made: string | null = null;
    setRes({ state: 'loading' });
    (async () => {
      const company = rememberedCompany();
      const headers: Record<string, string> = { [DEMO_USER_HEADER]: user, ...(company ? { [DEMO_COMPANY_HEADER]: company } : {}), ...(reason ? { [AUDIT_REASON_HEADER]: encodeURIComponent(reason) } : {}) };
      const r = await fetch(fileUrl, fileUrl.startsWith('data:') ? {} : { headers });
      if (r.status === 400 && ((await r.clone().json().catch(() => null)) as { error?: string } | null)?.error === 'reasonRequired') {
        if (live) setRes({ state: 'reason', give: setReason });
        return;
      }
      if (!r.ok) throw new Error(`${r.status}`);
      const blob = await r.blob();
      made = URL.createObjectURL(blob);
      if (live) setRes({ state: 'ok', url: made, type: blob.type });
    })().catch((e: Error) => live && setRes({ state: 'error', message: e.message }));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [fileUrl, user, reason]);
  return res;
}

/**
 * `factsApart`: the request page's task card shows the document content beside the decision
 * (Cyprien 10 Dec: the fields sat under the document, out of view of "Proof valid"), so the card
 * here shows the file only.
 */
export function ProofViewer({ request, offer, readOnly, factsApart, fareChf }: { request: Pick<ParkingRequest, 'id' | 'proofs' | 'appeal'>; offer: Pick<Offer, 'type' | 'subsidy'>; readOnly?: boolean; factsApart?: boolean; fareChf?: number | null }) {
  const { t } = useI18n();
  const list = proofsOf(request);
  if (!list.length) return <p className="pd-k">{t('d.proof.none')}</p>;
  return (
    <div className="dk-proofs">
      {list.map(({ proof, fromAppeal }) => (
        <ProofCard key={proof.id} requestId={request.id} proof={proof} fromAppeal={fromAppeal} offer={offer} readOnly={!!readOnly} factsApart={!!factsApart} fareChf={fareChf} />
      ))}
    </div>
  );
}

function ProofCard({ requestId, proof: p, fromAppeal, offer, readOnly, factsApart, fareChf }: { requestId: string; proof: Proof; fromAppeal: boolean; offer: Pick<Offer, 'type' | 'subsidy'>; readOnly: boolean; factsApart: boolean; fareChf?: number | null }) {
  const { t, lang } = useI18n();
  const file = useFile(p.fileUrl, `Request ${requestId}`);
  const ask = useAskReason();
  const [open, setOpen] = useState(true);
  return (
    <article className="dk-proof">
      <header className="dk-proof-head">
        <span>
          <b>{t(`d.doc.${p.kind}`)}</b> · {p.fileName}
          <span className="pd-k">
            {' '}
            · {fromAppeal ? t('d.proof.withAppeal') : t('d.proof.sent')} {fmtDate(p.uploadedAt, lang, 0)}
          </span>
        </span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          {p.checkedAt ? (
            <span className="pd-pill" style={{ background: p.ok ? 'var(--success-tint)' : 'var(--signal-tint)', color: p.ok ? 'var(--success)' : 'var(--signal)' }}>
              {p.ok ? t('d.request.proofOk') : t('d.request.proofBad')}
            </span>
          ) : (
            <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
              {t('d.request.proofToCheck')}
            </span>
          )}
          {file.state === 'ok' ? (
            <>
              <a className="pd-btn" href={file.url} target="_blank" rel="noopener">
                {t('d.proof.open')}
              </a>
              <a className="pd-btn" href={file.url} download={p.fileName}>
                {t('d.proof.download')}
              </a>
              <button type="button" className="pd-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
                {open ? t('d.proof.hide') : t('d.proof.show')}
              </button>
            </>
          ) : file.state === 'reason' ? (
            <button type="button" className="pd-btn" onClick={() => void ask().then((r) => r && file.give(r))} data-testid="proof-open-reason">
              {t('d.proof.openReason')}
            </button>
          ) : null}
        </span>
      </header>
      {p.checkNote ? <p className="pd-k">{t('d.proof.note', { note: p.checkNote })}</p> : null}
      <div className="dk-proof-body">
        {open ? <Preview file={file} name={p.fileName} /> : null}
        {HAS_FACTS.includes(p.kind) && !factsApart ? <Facts requestId={requestId} proof={p} offer={offer} readOnly={readOnly} fareChf={fareChf} /> : null}
      </div>
    </article>
  );
}

function Preview({ file, name }: { file: Loaded; name: string }) {
  const { t } = useI18n();
  if (file.state === 'none') return <p className="dk-proof-empty">{t('d.proof.nameOnly')}</p>;
  if (file.state === 'loading') return <p className="dk-proof-empty">{t('c.loading')}</p>;
  if (file.state === 'reason') return <p className="dk-proof-empty">{t('d.proof.reasonNeeded')}</p>;
  if (file.state === 'error') return <p className="dk-proof-empty pd-error">{t('d.proof.failed', { status: file.message })}</p>;
  if (file.type.startsWith('image/')) return <img className="dk-proof-frame" src={file.url} alt={name} />;
  return <iframe className="dk-proof-frame" src={file.url} title={name} />;
}

/** Amount, date, item and period, typed from the document; the amount to pay as the desk types. */
/** The proofs whose content the desk types (amount, date, item, period). */
export const factsProofs = (r: Pick<ParkingRequest, 'proofs' | 'appeal'>): Proof[] => proofsOf(r).map((x) => x.proof).filter((p) => HAS_FACTS.includes(p.kind));

/**
 * `bind` (task card): the card saves unsaved content with the decision, so this form has no Save of
 * its own; it hands up a save function while there is something to save, null when not.
 */
export function Facts({ requestId, proof: p, offer, readOnly, bind, fareChf }: { requestId: string; proof: Proof; offer: Pick<Offer, 'type' | 'subsidy'>; readOnly: boolean; bind?: (save: (() => Promise<boolean>) | null) => void; /** The yearly pass the route planner prices for the commute (PT subsidy spot check). */ fareChf?: number | null }) {
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const [d, setD] = useState<FactsDraft>(() => draftOf(p));
  const [saved, setSaved] = useState(false);
  useEffect(() => setD(draftOf(p)), [p]);
  const set = (x: Partial<FactsDraft>) => {
    setD({ ...d, ...x });
    setSaved(false);
  };
  const amount = parseChf(d.amount);
  const pay = amount !== null ? payableFor(offer, { amountChf: amount, ...(d.item ? { item: d.item as ProofItem } : {}) }) : null;
  // A PT subsidy is a share of the commute's pass, not of the receipt: the receipt only has to cost at least that.
  const pt = p.kind === 'ptReceipt' ? ptPassCheck(offer, amount, fareChf) : null;
  const chfText = (n: number) => formatChf(n, lang, { decimals: Number.isInteger(n) ? 0 : 2 });
  const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(p));
  const bad = d.amount.trim() !== '' && amount === null;
  const items = ITEMS_FOR[p.kind] ?? [];
  const save = async (): Promise<boolean> => {
    const res = await run('PUT /api/requests/:id/proofs/:proofId', { params: { id: requestId, proofId: p.id }, body: factsBody(d, p.kind) }, { refresh: !bind });
    if (res) setSaved(true);
    return !!res;
  };
  useEffect(() => {
    if (!bind) return;
    bind(dirty && !bad ? save : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bind, dirty, bad, JSON.stringify(d)]);
  // Gone from the card (another proof, the task closed): nothing left for the decision to save.
  useEffect(() => (bind ? () => bind(null) : undefined), [bind]);
  return (
    <form
      className="dk-proof-facts"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad && dirty) void save();
      }}
    >
      {bind ? null : <b>{t('d.proof.reads')}</b>}
      {p.kind === 'medicalCertificate' ? null : (
        <label>
          <span className="pd-k">{t('d.proof.amount')}</span>
          <input className="dk-input" inputMode="decimal" value={d.amount} placeholder="0.00" disabled={readOnly} onChange={(e) => set({ amount: e.target.value })} aria-invalid={bad} />
        </label>
      )}
      <label>
        <span className="pd-k">{t('d.proof.date')}</span>
        <DateField className="dk-input" value={d.date} disabled={readOnly} onChange={(e) => set({ date: e.target.value })} />
      </label>
      {items.length ? (
        <label>
          <span className="pd-k">{t('d.proof.item')}</span>
          <select className="pd-select" value={d.item} disabled={readOnly} onChange={(e) => set({ item: e.target.value })}>
            <option value="">{t('d.proof.pick')}</option>
            {items.map((i) => (
              <option key={i} value={i}>
                {t(`d.proof.item.${i}`)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {p.kind === 'ptReceipt' || p.kind === 'medicalCertificate' ? (
        <fieldset>
          <legend className="pd-k">{t(p.kind === 'medicalCertificate' ? 'd.b6.certCovers' : 'd.proof.period')}</legend>
          <DateField className="dk-input" value={d.from} disabled={readOnly} onChange={(e) => set({ from: e.target.value })} aria-label={t('d.proof.from')} />
          <DateField className="dk-input" value={d.to} min={d.from || undefined} disabled={readOnly} onChange={(e) => set({ to: e.target.value })} aria-label={t('d.proof.to')} />
        </fieldset>
      ) : null}
      {p.kind === 'medicalCertificate' ? null : (
        <p className="dk-proof-pay" aria-live="polite">
          {bad ? (
            <span className="pd-error">{t('d.proof.badAmount')}</span>
          ) : pt ? (
            <>
              {t('d.proof.ptBasis', { fare: chfText(pt.fareChf), sub: chfText(pt.subsidyChf) })}
              <br />
              {pt.covers === null ? t('d.proof.ptType') : pt.covers ? t('d.proof.ptCovers') : <span className="pd-error">{t('d.proof.ptBelow')}</span>}
            </>
          ) : pay && amount !== null ? (
            payLine(pay, amount, lang, t)
          ) : (
            t('d.proof.typeAmount')
          )}
        </p>
      )}
      {readOnly || bind ? null : (
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="submit" className="pd-btn" disabled={busy || bad || !dirty}>
            {t('d.proof.save')}
          </button>
          {saved && !dirty ? <span className="pd-k">{t('d.proof.saved')}</span> : null}
        </span>
      )}
      {error ? <p className="pd-error">{error}</p> : null}
    </form>
  );
}
