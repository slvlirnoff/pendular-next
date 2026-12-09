import type { CarpoolInvitation } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { formatChf, useI18n, useRoute } from '@pareto/parking-ui';
import { crewRows, invitationState, remindState, toAnswer } from '../lib/carpool.js';
import { fmtDay, useAct } from '../lib/ui.js';

const LONG = { day: 'numeric', month: 'short', year: 'numeric' } as const;

/**
 * Carpool invitations where I am a partner (T3). On Home only those waiting for my answer
 * (`pendingOnly`); on Requests all of them, with what happened after.
 */
export function CarpoolInvitations({ pendingOnly = false }: { pendingOnly?: boolean }) {
  const res = useRoute('GET /api/me/carpool-invitations', {});
  const company = useRoute('GET /api/company', {});
  if (res.state !== 'ok') return null;
  const shown = pendingOnly ? toAnswer(res.data) : res.data;
  if (!shown.length) return null;
  const carParkName = (id?: string) => (id && company.state === 'ok' ? company.data.carParks.find((c) => c.id === id)?.name : undefined) ?? id ?? '';
  return (
    <>
      {shown.map((inv) => (
        <InvitationCard key={inv.requestId} inv={inv} carPark={carParkName(inv.carParkId)} />
      ))}
    </>
  );
}

function InvitationCard({ inv, carPark }: { inv: CarpoolInvitation; carPark: string }) {
  const { t, l, lang } = useI18n();
  const { busy, error, run } = useAct();
  const state = invitationState(inv);
  const from = inv.period ? fmtDay(inv.period.from, lang, LONG) : '';
  const to = inv.period ? fmtDay(inv.period.to, lang, LONG) : '';
  const answer = (route: 'POST /api/me/requests/:id/confirm-carpool' | 'POST /api/me/requests/:id/decline-carpool') => void run((c) => c.call(route, { params: { id: inv.requestId } }));
  return (
    <section className="pd-card me-stack" style={state === 'pending' ? { borderColor: 'var(--accent)' } : undefined} aria-label={t('m.cp.inviteTitle')}>
      <div className="me-opt-head">
        <b>{t('m.cp.inviteTitle')}</b>
        <span className="pd-pill" style={{ background: state === "pending" || state === "granted" ? "var(--accent-tint)" : "var(--bg-alt)", color: state === "pending" || state === "granted" ? "var(--accent)" : "var(--text-muted)" }}>{t(`m.cp.state.${state}`)}</span>
      </div>
      <span>{from ? t('m.cp.invite', { name: inv.from.name, from }) : t('m.cp.inviteNoDate', { name: inv.from.name })}</span>
      <span className="pd-k">{[l(inv.offer.name), carPark, from && to ? t('m.req.period', { from, to }) : ''].filter(Boolean).join(' · ')}</span>
      {state === 'pending' || state === 'waitingOthers' || state === 'granted' ? (
        <ul className="me-ul">
          {inv.priceShareChf !== undefined ? <li>{t('m.cp.share', { chf: formatChf(inv.priceShareChf, lang, { decimals: 2 }) })}</li> : null}
          <li>{t('m.cp.oneSpace')}</li>
          {state === 'granted' ? null : inv.givesUp.length ? (
            inv.givesUp.map((g) => <li key={g.grantId}>{t('m.cp.givesUp', { offer: l(g.offerName), date: fmtDay(g.endsOn, lang, LONG) })}</li>)
          ) : (
            <li>{t('m.cp.givesUpNothing')}</li>
          )}
        </ul>
      ) : null}
      <span className="pd-k">{t(`m.cp.after.${state}`)}</span>
      {state === 'pending' ? (
        <div className="me-row">
          <button className="pd-btn pri" disabled={busy} onClick={() => answer('POST /api/me/requests/:id/confirm-carpool')}>
            {t('m.cp.confirm')}
          </button>
          <button className="pd-btn" disabled={busy} onClick={() => answer('POST /api/me/requests/:id/decline-carpool')}>
            {t('m.cp.decline')}
          </button>
        </div>
      ) : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}

/** The requester's crew on their request card: each partner's answer, and a reminder button. */
export function CarpoolCrew({ r, nameOf, now }: { r: ParkingRequest; nameOf(id: string): string; now: string }) {
  const { t, lang } = useI18n();
  const { busy, error, run } = useAct();
  const rows = crewRows(r);
  const remind = remindState(r, now);
  return (
    <div className="me-stack">
      <ul className="me-ul">
        {rows.map((p) => (
          <li key={p.employeeId}>
            {t(`m.cp.partner.${p.state}`, { name: nameOf(p.employeeId) })}
            {p.state === 'waiting' && p.remindedAt ? <span className="pd-k"> · {t('m.cp.reminded', { date: fmtDay(p.remindedAt.slice(0, 10), lang) })}</span> : null}
          </li>
        ))}
      </ul>
      {remind.can ? (
        <div className="me-row">
          <button className="pd-btn" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/requests/:id/remind-carpool', { params: { id: r.id } }))}>
            {t('m.cp.remind')}
          </button>
          <span className="pd-k">{t('m.cp.remindHelp')}</span>
        </div>
      ) : remind.nextAt ? (
        <span className="pd-k">{t('m.cp.remindLater', { date: fmtDay(remind.nextAt.slice(0, 10), lang) })}</span>
      ) : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </div>
  );
}
