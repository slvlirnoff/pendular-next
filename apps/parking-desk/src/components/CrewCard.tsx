/**
 * K4: carpool crews on the desk (the desk sees every name, per Cyprien). One crew as a card (on a
 * request and in the employee panel), and the table of every crew (#crews).
 */
import type { CarpoolCrew } from '@pareto/parking';
import type { DeskCrewRow } from '@pareto/parking/contract';
import { href, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtDate } from '../lib/format.js';

const STATUS_LOOK: Record<CarpoolCrew['status'], [string, string]> = {
  forming: ['var(--signal-tint)', 'var(--signal)'],
  active: ['var(--success-tint)', 'var(--success)'],
  grace: ['var(--signal-tint)', 'var(--signal)'],
  standardPrice: ['var(--bg-alt)', 'var(--text-muted)'],
  ended: ['var(--bg-alt)', 'var(--text-muted)'],
};

export function CrewStatus({ crew }: { crew: CarpoolCrew }) {
  const { t, lang } = useI18n();
  const [bg, fg] = STATUS_LOOK[crew.status];
  return (
    <span className="pd-pill" style={{ background: bg, color: fg }}>
      {crew.status === 'grace' && crew.graceUntil ? t('d.k4.crew.graceUntil', { date: fmtDate(crew.graceUntil, lang) }) : t(`d.k4.crew.status.${crew.status}`)}
    </span>
  );
}

/** Crews a person drives or rides in (or is invited to), newest first. Pure. */
export function crewsOfPerson(rows: DeskCrewRow[], employeeId: string): { row: DeskCrewRow; role: 'driver' | 'passenger' }[] {
  const out: { row: DeskCrewRow; role: 'driver' | 'passenger' }[] = [];
  for (const row of rows) {
    if (row.driver.id === employeeId) out.push({ row, role: 'driver' });
    else if (row.passengers.some((p) => p.id === employeeId)) out.push({ row, role: 'passenger' });
  }
  return out.sort((a, b) => b.row.crew.createdAt.localeCompare(a.row.crew.createdAt));
}

/** Seats taken (confirmed) and still open (seats minus confirmed and invited). */
export function seatsOf(row: DeskCrewRow): { confirmed: number; invited: number; free: number } {
  const confirmed = row.passengers.filter((p) => p.state === 'confirmed').length;
  const invited = row.passengers.filter((p) => p.state === 'invited').length;
  return { confirmed, invited, free: Math.max(0, row.crew.seats - confirmed - invited) };
}

/** The crew of a person: driver, plate, passengers and their answers, seats, grace period. */
export function CrewOfPerson({ employeeId, compact }: { employeeId: string; compact?: boolean }) {
  const { t } = useI18n();
  const res = useRoute('GET /api/desk/carpool/crews', {});
  if (res.state !== 'ok') return null;
  const mine = crewsOfPerson(res.data, employeeId).filter((x) => x.row.crew.status !== 'ended' || !compact);
  if (!mine.length) return null;
  return (
    <>
      {mine.map(({ row, role }) => (
        <CrewCard key={row.crew.id} row={row} role={role} compact={compact} employeeId={employeeId} />
      ))}
      {compact ? null : (
        <a href={href('crews')} className="pd-k">
          {t('d.k4.crew.all')}
        </a>
      )}
    </>
  );
}

export function CrewCard({ row, role, compact, employeeId }: { row: DeskCrewRow; role?: 'driver' | 'passenger'; compact?: boolean; employeeId?: string }) {
  const { t, lang } = useI18n();
  const c = row.crew;
  const seats = seatsOf(row);
  const Wrap = compact ? 'div' : 'section';
  return (
    <Wrap className={compact ? undefined : 'pd-card'} aria-label={t('d.k4.crew.title', { id: c.id })} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {compact ? <b>{t('d.k4.crew.title', { id: c.id })}</b> : <h2>{t('d.k4.crew.title', { id: c.id })}</h2>}
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {role ? <span className="pd-k">{t(`d.k4.crew.role.${role}`)}</span> : null}
          <CrewStatus crew={c} />
        </span>
      </div>
      <div className="dk-dl">
        <span className="pd-k">{t('d.k4.crew.driver')}</span>
        <span>
          {row.driver.id === employeeId ? <b>{row.driver.name}</b> : row.driver.name}
          {c.plate ? <span className="pd-k"> · {c.plate}</span> : null}
        </span>
        <span className="pd-k">{t('d.k4.crew.passengers')}</span>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {row.passengers.length ? (
            row.passengers.map((p) => (
              <span key={p.id}>
                {p.id === employeeId ? <b>{p.name}</b> : p.name}{' '}
                <span className="pd-pill" style={p.state === 'confirmed' ? { background: 'var(--success-tint)', color: 'var(--success)' } : p.state === 'invited' ? { background: 'var(--signal-tint)', color: 'var(--signal)' } : { background: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                  {t(`d.k4.crew.p.${p.state}`)}
                </span>
              </span>
            ))
          ) : (
            <span className="pd-k">{t('d.k4.crew.noPassenger')}</span>
          )}
        </span>
        <span className="pd-k">{t('d.k4.crew.seats')}</span>
        <span>{t('d.k4.crew.seatsVal', { seats: c.seats, confirmed: seats.confirmed, invited: seats.invited, free: seats.free })}</span>
        <span className="pd-k">{t('d.k4.crew.freed')}</span>
        <span>{t('d.k4.crew.freedVal', { n: row.spacesFreed })}</span>
        <span className="pd-k">{t('d.k4.crew.permit')}</span>
        <span>
          {c.permitRequestId ? <a href={href('requests', c.permitRequestId)}>{c.permitRequestId}</a> : null}
          {c.grantId ? <span className="pd-k"> · {t('d.k4.crew.granted')}</span> : <span className="pd-k"> · {t('d.k4.crew.notGranted')}</span>}
        </span>
        {c.status === 'grace' && c.graceUntil ? (
          <>
            <span className="pd-k">{t('d.k4.crew.grace')}</span>
            <span>{t('d.k4.crew.graceText', { date: fmtDate(c.graceUntil, lang) })}</span>
          </>
        ) : null}
        {c.status === 'standardPrice' ? (
          <>
            <span className="pd-k">{t('d.k4.crew.grace')}</span>
            <span>{t('d.k4.crew.standardText')}</span>
          </>
        ) : null}
      </div>
    </Wrap>
  );
}
