import type { RequestStatus } from '@pareto/parking';

/** Request status as a pill. Blue for decided in the person's favour, signal for "needs a person". */
const LOOK: Record<RequestStatus, [string, string]> = {
  draft: ['var(--bg-alt)', 'var(--text-muted)'],
  submitted: ['var(--accent-tint)', 'var(--accent-dark)'],
  needsCheck: ['var(--signal-tint)', 'var(--signal)'],
  waitlisted: ['var(--bg-alt)', 'var(--slate)'],
  granted: ['var(--accent-tint)', 'var(--accent)'],
  refused: ['var(--bg-alt)', 'var(--text-muted)'],
  cancelled: ['var(--bg-alt)', 'var(--text-subtle)'],
  expired: ['var(--bg-alt)', 'var(--text-subtle)'],
};

export function StatusChip({ status, label }: { status: RequestStatus; label: string }) {
  const [bg, fg] = LOOK[status];
  return (
    <span className="pd-pill" style={{ background: bg, color: fg }}>
      {label}
    </span>
  );
}
