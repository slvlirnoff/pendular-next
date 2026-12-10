/**
 * F7 (E10): claims. Trips left to claim come with the Paths price filled in (what the pass covers
 * left out); a claim within the tolerance is approved on sending and paid with the salary. Earlier
 * claims, the pass on file, and a form for parking or another trip cost.
 */
import { useState } from 'react';
import { claimTitle, type ClaimPrompt, type ClaimResult, type MyClaims, type PtPassBody } from '@pareto/parking/contract';
import type { ClaimKind, PricedLeg, PtPass, TextRef } from '@pareto/parking';
import { formatChf, Show, useApi, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import { fmtDay, fmtMonth, useAct } from '../lib/ui.js';
import { to } from '../lib/nav.js';
import { usePanes } from '../lib/layout.js';
import { PROOF_ACCEPT, useUpload } from '../lib/upload.js';

/** A text of the API: ours by key, else its English sentence; months as words. */
export function useTr() {
  const { t, lang } = useI18n();
  return (r: TextRef | undefined): string => {
    if (!r) return '';
    const params = Object.fromEntries(Object.entries(r.params ?? {}).map(([k, v]) => [k, typeof v === 'string' && /^\d{4}-\d{2}$/.test(v) ? fmtMonth(v, lang) : v]));
    const s = t(r.key, params);
    return s === r.key ? (r.fallback ?? r.key) : s;
  };
}

const chfOf = (lang: Parameters<typeof formatChf>[1], x: number) => formatChf(x, lang, { decimals: 2 });

export function Claims({ addFor }: { addFor?: string | undefined } = {}) {
  const { t } = useI18n();
  const tr = useTr();
  const res = useRoute('GET /api/me/claims', {});
  const panes = usePanes();
  const prompts = (m: MyClaims) =>
    m.toClaim.some((p) => !p.beforeTrip) ? (
      m.toClaim.filter((p) => !p.beforeTrip).map((p) => <Prompt key={p.trip.id} p={p} m={m} onSent={setDone} />)
    ) : (
      <p className="pd-k">{t('m.cl.nothing')}</p>
    );
  const [done, setDone] = useState<ClaimResult | null>(null);
  // "Add a cost for this trip" on an earlier claim opens the other-cost form on that trip.
  const [otherFor, setOtherFor] = useState<{ tripId: string; n: number } | null>(addFor ? { tripId: addFor, n: 0 } : null);
  return (
    <>
      <Show res={res}>
        {(m) => (
          <>
            <p className="pd-k">{tr(m.policyText)}</p>
            {done ? (
              <div className="pd-banner" role="status" data-testid="claim-done">
                {tr(done.done)}
              </div>
            ) : null}
            {panes ? (
              // A computer: what to claim on the left, the claims sent and the pass on the right.
              <div className="me-panes even">
                <div className="me-pane">
                  {prompts(m)}
                  <Ahead prompts={m.toClaim.filter((p) => p.beforeTrip)} m={m} onSent={setDone} />
                  <OtherCost key={otherFor?.n ?? 0} onSent={setDone} tripId={otherFor?.tripId} />
                </div>
                <div className="me-pane">
                  <Earlier m={m} onAddCost={(tripId) => setOtherFor((x) => ({ tripId, n: (x?.n ?? 0) + 1 }))} />
                  <Pass pass={m.pass} />
                </div>
              </div>
            ) : (
              <>
                {prompts(m)}
                <Ahead prompts={m.toClaim.filter((p) => p.beforeTrip)} m={m} onSent={setDone} />
                <OtherCost key={otherFor?.n ?? 0} onSent={setDone} tripId={otherFor?.tripId} />
                <Earlier m={m} onAddCost={(tripId) => setOtherFor((x) => ({ tripId, n: (x?.n ?? 0) + 1 }))} />
                <Pass pass={m.pass} />
              </>
            )}
          </>
        )}
      </Show>
    </>
  );
}

/** The tolerance the policy text carries ("within 5 %"). */
const tolerance = (m: MyClaims) => Number(m.policyText.params?.pct ?? 5);

function Legs({ legs }: { legs: PricedLeg[] }) {
  const { t, lang } = useI18n();
  return (
    <ul className="me-cl-legs">
      {legs.map((l, i) => (
        <li key={i}>
          {l.line ? <span className="pd-pill me-cl-line">{l.line}</span> : null}
          <span>
            {l.from} → {l.to}
          </span>
          <b className={l.covered ? 'me-cl-covered' : ''}>{l.covered ? t('m.cl.coveredBy', { by: l.coveredBy ?? '' }) : chfOf(lang, l.chf)}</b>
        </li>
      ))}
    </ul>
  );
}

function Receipt({ value, onChange }: { value: { fileId: string; fileName: string } | null; onChange(v: { fileId: string; fileName: string } | null): void }) {
  const { t } = useI18n();
  const upload = useUpload();
  const [state, setState] = useState<'idle' | 'busy' | string>('idle');
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setState('busy');
    try {
      const f = await upload(file);
      onChange({ fileId: f.fileId, fileName: f.fileName });
      setState('idle');
    } catch (e) {
      onChange(null);
      setState((e as Error).message);
    }
  };
  return (
    <label className="me-stack" style={{ gap: 4 }}>
      <span className="pd-k">{t('m.cl.receipt')}</span>
      <input type="file" accept={PROOF_ACCEPT} capture="environment" onChange={(e) => void pick(e.target.files?.[0])} disabled={state === 'busy'} />
      {state === 'busy' ? <small className="pd-k">{t('m.cl.uploading')}</small> : null}
      {state !== 'idle' && state !== 'busy' ? <small className="pd-error" role="alert">{t(state)}</small> : null}
      {value ? <small className="me-up-ok">✓ {value.fileName}</small> : null}
    </label>
  );
}

function Prompt({ p, m, onSent }: { p: ClaimPrompt; m: MyClaims; onSent(r: ClaimResult): void }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const act = useAct();
  const [paid, setPaid] = useState(p.referenceChf ? p.referenceChf.toFixed(2) : '');
  const [cls, setCls] = useState<'1' | '2'>((p.reference?.fareClass as '1' | '2') ?? '2');
  const [receipt, setReceipt] = useState<{ fileId: string; fileName: string } | null>(null);
  const [km, setKm] = useState('');
  const amount = Number(paid.replace(',', '.'));
  const valid = Number.isFinite(amount) && amount > 0;
  const within = !!p.reference && valid && amount <= p.referenceChf * (1 + tolerance(m) / 100) + 0.005 && !(cls === '1' && p.reference.fareClass === '2');
  const to = p.toLabel;
  const day = fmtDay(p.trip.date, lang, { weekday: 'short', day: 'numeric', month: 'short' });
  const send = (body: Parameters<typeof act.run>[0]) => act.run(body);
  const ptWays = p.reference?.ways ?? [];
  return (
    <section className="pd-card me-stack" aria-label={t('m.cl.yourTrip', { day })} data-testid="claim-prompt">
      <span className="pd-k">{t('m.cl.yourTrip', { day })}</span>
      <b>{p.kind === 'kmAllowance' ? t('m.cl.ownCarTo', { to }) : p.trip.returnAt ? t('m.cl.trainToBack', { to }) : t('m.cl.trainTo', { to })}</b>
      {ptWays.map((w) => (
        <div key={w.label}>
          <small className="pd-k">{t(w.label === 'out' ? 'm.cl.out' : 'm.cl.back')}</small>
          <Legs legs={w.legs} />
        </div>
      ))}
      {p.coveredByPass ? (
        <>
          <p>{tr(p.line)}</p>
          <button type="button" className="pd-btn pri" disabled={act.busy} onClick={() => void send(async (c) => onSent(await c.call('POST /api/me/claims', { body: { tripId: p.trip.id, kind: 'ptTicket', claimedChf: 0, coveredByPass: true } })))}>
            {t('m.cl.confirmCovered')}
          </button>
        </>
      ) : p.kind === 'kmAllowance' ? (
        p.km ? (
          <>
            <div className="me-opt-head">
              <span>{tr(p.line)}</span>
              <b>{chfOf(lang, p.referenceChf)}</b>
            </div>
            <span className="pd-k">{t('m.cl.kmHint')}</span>
            <button type="button" className="pd-btn pri" disabled={act.busy || !p.referenceChf} onClick={() => void send(async (c) => onSent(await c.call('POST /api/me/claims', { body: { tripId: p.trip.id, kind: 'kmAllowance', claimedChf: p.referenceChf, km: p.km } })))}>
              {t('m.cl.send')}
            </button>
          </>
        ) : (
          // No km kept with the trip (older trips): the person types them; the desk checks it (no reference).
          <>
            <label className="me-stack" style={{ gap: 4 }}>
              <span className="pd-k">{t('m.cl.kmBoth')}</span>
              <input inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} />
            </label>
            <label className="me-stack" style={{ gap: 4 }}>
              <span className="pd-k">{t('m.cl.paid')}</span>
              <input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} />
            </label>
            <button type="button" className="pd-btn pri" disabled={act.busy || !valid || !(Number(km) > 0)} onClick={() => void send(async (c) => onSent(await c.call('POST /api/me/claims', { body: { tripId: p.trip.id, kind: 'kmAllowance', claimedChf: amount, km: Number(km) } })))}>
              {t('m.cl.send')}
            </button>
          </>
        )
      ) : (
        <>
          {p.reference ? (
            <>
              <div className="me-opt-head">
                <span>{t('m.cl.upTo')}</span>
                <b style={{ fontSize: 18 }}>{chfOf(lang, p.referenceChf)}</b>
              </div>
              <span className="pd-k">{t('m.cl.basis', { day, basis: tr(p.reference.basisText) })}</span>
            </>
          ) : (
            <span className="pd-k">{tr(p.line)}</span>
          )}
          <label className="me-stack" style={{ gap: 4 }}>
            <span className="pd-k">{t('m.cl.paid')}</span>
            <input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} aria-label={t('m.cl.paid')} />
          </label>
          <div role="group" aria-label={t('m.cl.class')} style={{ display: 'flex', gap: 6 }}>
            {(['2', '1'] as const).map((c) => (
              <button key={c} type="button" className={`pd-btn${cls === c ? ' pri' : ''}`} aria-pressed={cls === c} onClick={() => setCls(c)}>
                {t(c === '1' ? 'm.cl.first' : 'm.cl.second')}
              </button>
            ))}
          </div>
          <Receipt value={receipt} onChange={setReceipt} />
          {valid ? <small className={within ? 'me-up-ok' : 'pd-k'}>{t(within ? 'm.cl.within' : 'm.cl.toDesk')}</small> : null}
          <button
            type="button"
            className="pd-btn pri"
            disabled={act.busy || !valid || !receipt}
            onClick={() => void send(async (c) => onSent(await c.call('POST /api/me/claims', { body: { tripId: p.trip.id, kind: 'ptTicket', claimedChf: amount, receipt: receipt!.fileId, receiptClass: cls } })))}
          >
            {t('m.cl.send')}
          </button>
          {!receipt ? <small className="pd-k">{t('m.cl.receiptNeeded')}</small> : null}
        </>
      )}
      {act.error ? <small className="pd-error" role="alert">{act.error}</small> : null}
      <small className="pd-k">{t('m.cl.due', { day: fmtDay(p.dueOn, lang, { day: 'numeric', month: 'short' }) })}</small>
    </section>
  );
}

/** Parking or another trip cost without a planned trip. */
/** Train trips still to come: the ticket can be claimed as soon as it is bought (Cyprien, 10 Dec). */
function Ahead({ prompts, m, onSent }: { prompts: ClaimPrompt[]; m: MyClaims; onSent(r: ClaimResult): void }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  if (!prompts.length) return null;
  return (
    <section className="pd-card me-stack" aria-labelledby="cl-ahead">
      <b id="cl-ahead">{t('m.cl.ahead')}</b>
      <small className="pd-k">{t('m.cl.aheadHint')}</small>
      {prompts.map((p) =>
        open === p.trip.id ? (
          <Prompt key={p.trip.id} p={p} m={m} onSent={onSent} />
        ) : (
          <div key={p.trip.id} className="me-opt-head" data-testid="claim-ahead">
            <span>
              {fmtDay(p.trip.date, lang)} · {p.toLabel}
            </span>
            <button type="button" className="pd-btn" onClick={() => setOpen(p.trip.id)}>
              {t('m.cl.claimTicket')}
            </button>
          </div>
        ),
      )}
    </section>
  );
}

function OtherCost({ onSent, tripId: preset }: { onSent(r: ClaimResult): void; tripId?: string }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const act = useAct();
  const [open, setOpen] = useState(!!preset);
  const [kind, setKind] = useState<ClaimKind>('parking');
  const [date, setDate] = useState((demoNow ?? '').slice(0, 10));
  const [what, setWhat] = useState('');
  const [paid, setPaid] = useState('');
  const [receipt, setReceipt] = useState<{ fileId: string; fileName: string } | null>(null);
  const [tripId, setTripId] = useState(preset ?? '');
  const [where, setWhere] = useState('');
  const amount = Number(paid.replace(',', '.'));
  const trips = useRoute('GET /api/me/trips', {});
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  // Done trips (last 60 days) the cost can belong to: the claim then carries the trip's cost centre and day.
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10);
  const usable = (r: { trip: { status: string; approval: string } }) => r.trip.status !== 'cancelled' && r.trip.status !== 'draft' && r.trip.approval !== 'refused';
  const past = trips.state === 'ok' ? trips.data.past : [];
  const done = past.filter((r) => usable(r) && r.trip.date <= today && r.trip.date >= since).slice(0, 20);
  // The trip the form was opened for stays in the list even past the cut.
  const presetRow = preset && trips.state === 'ok' ? [...past, ...trips.data.upcoming].find((r) => r.trip.id === preset && usable(r) && r.trip.date <= today) : undefined;
  if (presetRow && !done.some((r) => r.trip.id === preset)) done.unshift(presetRow);
  const linked = done.find((r) => r.trip.id === tripId);
  if (!open)
    return (
      <button type="button" className="pd-btn" onClick={() => setOpen(true)}>
        {t('m.cl.other')}
      </button>
    );
  return (
    <section className="pd-card me-stack" aria-label={t('m.cl.other')}>
      <b>{t('m.cl.other')}</b>
      <div role="group" style={{ display: 'flex', gap: 6 }}>
        {(['parking', 'ptTicket', 'other'] as const).map((k) => (
          <button key={k} type="button" className={`pd-btn${kind === k ? ' pri' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {t(`m.cl.kind.${k}`)}
          </button>
        ))}
      </div>
      {done.length ? (
        <label className="me-stack" style={{ gap: 4 }}>
          <span className="pd-k">{t('m.cl.forTrip')}</span>
          <select value={tripId} onChange={(e) => setTripId(e.target.value)}>
            <option value="">{t('m.cl.noTrip')}</option>
            {done.map((r) => (
              <option key={r.trip.id} value={r.trip.id}>
                {fmtDay(r.trip.date, lang)} · {r.toLabel}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {linked ? null : (
        <>
          <label className="me-stack" style={{ gap: 4 }}>
            <span className="pd-k">{t('m.cl.date')}</span>
            <DateField value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {/* J0: a cost without a planned trip records the trip (where, when, purpose) with it. */}
          <label className="me-stack" style={{ gap: 4 }}>
            <span className="pd-k">{t('m.cl.where')}</span>
            <input value={where} onChange={(e) => setWhere(e.target.value)} placeholder={t('m.cl.wherePh')} />
          </label>
        </>
      )}
      <label className="me-stack" style={{ gap: 4 }}>
        <span className="pd-k">{t('m.cl.what')}</span>
        <input value={what} onChange={(e) => setWhat(e.target.value)} placeholder={t('m.cl.whatPh')} />
      </label>
      <label className="me-stack" style={{ gap: 4 }}>
        <span className="pd-k">{t('m.cl.paid')}</span>
        <input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} />
      </label>
      <Receipt value={receipt} onChange={setReceipt} />
      <small className="pd-k">{linked ? t('m.cl.tripHint') : t('m.cl.otherHint')}</small>
      <button
        type="button"
        className="pd-btn pri"
        disabled={act.busy || !(amount > 0) || (!linked && (!what.trim() || !date))}
        onClick={() =>
          void act.run(
            async (c) =>
              onSent(
                await c.call('POST /api/me/claims', {
                  body: { kind, ...(linked ? { tripId: linked.trip.id } : { date, ...(where.trim() ? { to: where.trim() } : {}) }), ...(what.trim() ? { description: what.trim() } : {}), claimedChf: amount, ...(receipt ? { receipt: receipt.fileId } : {}) },
                }),
              ),
            () => setOpen(false),
          )
        }
      >
        {t('m.cl.send')}
      </button>
      {act.error ? <small className="pd-error" role="alert">{act.error}</small> : null}
    </section>
  );
}

function Earlier({ m, onAddCost }: { m: MyClaims; onAddCost(tripId: string): void }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  // Same window as the other-cost form's trip list: done trips of the last 60 days.
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10);
  const tr = useTr();
  const [all, setAll] = useState(false);
  if (!m.claims.length) return null;
  const rows = all ? m.claims : m.claims.slice(0, 6);
  return (
    <section className="pd-card me-stack" aria-labelledby="cl-earlier">
      <b id="cl-earlier">{t('m.cl.earlier')}</b>
      {rows.map(({ claim: c, line }) => (
        <div key={c.id} className="me-cl-row" data-testid="claim-row">
          <div className="me-opt-head">
            <span>{claimTitle(c, lang)}</span>
            <b>{chfOf(lang, c.approvedChf ?? c.claimedChf)}</b>
          </div>
          <div className="me-opt-head">
            <small className="pd-k">{fmtDay(c.date, lang)}</small>
            <small className={c.status === 'refused' ? 'pd-error' : c.status === 'sent' ? 'pd-k' : 'me-up-ok'}>{tr(line)}</small>
          </div>
          {/* Answer and add-cost side by side with a gap, never run together (B8 Y9). */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            {line.key === 'travel.claims.line.asked' ? <Answer claimId={c.id} /> : null}
            {c.tripId && c.status !== 'refused' && c.date >= since && c.date <= today ? (
              <button type="button" className="me-linkbtn" onClick={() => onAddCost(c.tripId!)}>
                {t('m.cl.addCost')}
              </button>
            ) : null}
          </div>
        </div>
      ))}
      {!all && m.claims.length > rows.length ? (
        <button type="button" className="pd-btn" onClick={() => setAll(true)}>
          {t('m.cl.all', { n: m.claims.length - rows.length })}
        </button>
      ) : null}
      <a href={to.payments()}>{t('m.cl.payments')}</a>
    </section>
  );
}

/** The desk asked something about a claim: answer it here, with a new receipt if needed. */
function Answer({ claimId }: { claimId: string }) {
  const { t } = useI18n();
  const act = useAct();
  const [text, setText] = useState('');
  const [receipt, setReceipt] = useState<{ fileId: string; fileName: string } | null>(null);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="pd-btn pri" onClick={() => setOpen(true)}>
        {t('m.cl.answer')}
      </button>
    );
  return (
    <div className="me-stack" style={{ gap: 6 }}>
      <label className="me-stack" style={{ gap: 4 }}>
        <span className="pd-k">{t('m.cl.answerLabel')}</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Receipt value={receipt} onChange={setReceipt} />
      <button
        type="button"
        className="pd-btn pri"
        disabled={act.busy || !text.trim()}
        onClick={() => void act.run(async (c) => void (await c.call('POST /api/me/claims/:id/answer', { params: { id: claimId }, body: { text: text.trim(), ...(receipt ? { receipt: receipt.fileId } : {}) } })), () => setOpen(false))}
      >
        {t('m.cl.answerSend')}
      </button>
      {act.error ? (
        <small className="pd-error" role="alert">
          {act.error}
        </small>
      ) : null}
    </div>
  );
}

const passText = (p: PtPass | null, t: (k: string, x?: Record<string, string | number>) => string) => {
  if (!p || (p.kind === 'none' && !p.halfFare)) return t('m.cl.pass.none');
  const parts: string[] = [];
  if (p.kind === 'GA') parts.push(t('m.cl.pass.ga', { cls: p.gaClass ?? '2' }));
  if (p.kind === 'zones' && p.zones) parts.push(t('m.cl.pass.zones', { network: p.zones.network, zones: p.zones.zones.join(', ') }));
  if (p.kind === 'route' && p.route) parts.push(t('m.cl.pass.route', { from: p.route.from, to: p.route.to }));
  if (p.halfFare) parts.push(t('m.cl.pass.halfFare'));
  return parts.join(' · ');
};

function Pass({ pass }: { pass: PtPass | null }) {
  const { t } = useI18n();
  const act = useAct();
  const [edit, setEdit] = useState(false);
  const [kind, setKind] = useState<PtPass['kind']>(pass?.kind ?? 'none');
  const [half, setHalf] = useState(pass?.halfFare ?? false);
  const [network, setNetwork] = useState(pass?.zones?.network ?? 'Mobilis');
  const [zones, setZones] = useState(pass?.zones?.zones.join(', ') ?? '');
  const [from, setFrom] = useState(pass?.route?.from ?? '');
  const [to, setTo] = useState(pass?.route?.to ?? '');
  const [gaClass, setGaClass] = useState<'1' | '2'>(pass?.gaClass ?? '2');
  const body = (): PtPassBody => ({
    kind,
    halfFare: kind === 'GA' ? false : half,
    ...(kind === 'GA' ? { gaClass } : {}),
    ...(kind === 'zones' ? { zones: { network, zones: zones.split(/[,\s]+/).filter(Boolean) } } : {}),
    ...(kind === 'route' ? { route: { from, to } } : {}),
  });
  return (
    <section className="pd-card me-stack" aria-labelledby="cl-pass" data-testid="claim-pass">
      <div className="me-opt-head">
        <b id="cl-pass">{t('m.cl.pass.title')}</b>
        {!edit ? (
          <button type="button" className="pd-btn" onClick={() => setEdit(true)}>
            {t('m.cl.pass.change')}
          </button>
        ) : null}
      </div>
      <span>{passText(pass, t)}</span>
      {/* Cyprien 10 Dec: no sentence for a pass the person declared; only say where a checked one comes from. */}
      {pass?.source === 'ptSubsidyProof' ? <small className="pd-k">{t('m.cl.pass.fromProof')}</small> : null}
      {edit ? (
        <>
          <div role="group" aria-label={t('m.cl.pass.kind')} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['none', 'zones', 'route', 'GA'] as const).map((k) => (
              <button key={k} type="button" className={`pd-btn${kind === k ? ' pri' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {t(`m.cl.pass.kind.${k}`)}
              </button>
            ))}
          </div>
          {kind !== 'GA' ? (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} />
              <span>{t('m.cl.pass.halfFareBox')}</span>
            </label>
          ) : (
            <div role="group" style={{ display: 'flex', gap: 6 }}>
              {(['2', '1'] as const).map((c) => (
                <button key={c} type="button" className={`pd-btn${gaClass === c ? ' pri' : ''}`} aria-pressed={gaClass === c} onClick={() => setGaClass(c)}>
                  {t(c === '1' ? 'm.cl.first' : 'm.cl.second')}
                </button>
              ))}
            </div>
          )}
          {kind === 'zones' ? (
            <>
              <label className="me-stack" style={{ gap: 4 }}>
                <span className="pd-k">{t('m.cl.pass.network')}</span>
                <input value={network} onChange={(e) => setNetwork(e.target.value)} />
              </label>
              <label className="me-stack" style={{ gap: 4 }}>
                <span className="pd-k">{t('m.cl.pass.zonesField')}</span>
                <input value={zones} onChange={(e) => setZones(e.target.value)} placeholder="11, 12" />
              </label>
            </>
          ) : null}
          {kind === 'route' ? (
            <>
              <label className="me-stack" style={{ gap: 4 }}>
                <span className="pd-k">{t('m.cl.pass.from')}</span>
                <input value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="me-stack" style={{ gap: 4 }}>
                <span className="pd-k">{t('m.cl.pass.to')}</span>
                <input value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </>
          ) : null}
          <small className="pd-k">{t('m.cl.pass.checked')}</small>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="pd-btn pri" disabled={act.busy} onClick={() => void act.run((c) => c.call('PUT /api/me/pt-pass', { body: body() }), () => setEdit(false))}>
              {t('m.cl.pass.save')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setEdit(false)}>
              {t('m.cl.pass.cancel')}
            </button>
          </div>
          {act.error ? <small className="pd-error" role="alert">{act.error}</small> : null}
        </>
      ) : null}
    </section>
  );
}
