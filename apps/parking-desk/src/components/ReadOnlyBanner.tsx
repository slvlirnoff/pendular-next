import { Notice, useHashPath, useI18n, useRoute } from '@pareto/parking-ui';
import { ROLE_ACCESS, type DeskArea } from '@pareto/parking/contract';
import { useRoWhy } from '../lib/data.js';

/**
 * On every desk screen for a read-only desk user (HR, finance): who they are signed in as, that
 * they can look but not change, and who makes the changes. Screens hide or disable their actions.
 */
export function ReadOnlyBanner() {
  const { t } = useI18n();
  const me = useRoute('GET /api/me', {});
  const [area = 'inbox'] = useHashPath();
  if (me.state !== 'ok' || me.data.kind !== 'desk') return null;
  const u = me.data.user;
  // B5 (Q2): HR writes staff records; its banner says what it changes, on the screens it only reads.
  const hr = u.role === 'hr';
  if (!u.readOnly && !hr) return null;
  // P7: HR closes the payroll month: no read-only banner on the one screen its role changes.
  if (ROLE_ACCESS[u.role]?.write.includes(area as DeskArea)) return null;
  // Layout round 2 (M4): a role without a Dashboard lands on its own screen (auditor: Audit log).
  if (area === 'inbox' && !ROLE_ACCESS[u.role]?.see.includes('inbox')) return null;
  // Dashboard: HR's rows are trips and claims, which it decides.
  if (area === 'inbox' && ROLE_ACCESS[u.role]?.write.some((a) => a === 'travel' || a === 'fleet')) return null;
  // Run 5 H-03/H-07: HR acts on the person page (last day, long leave, asks on someone's behalf):
  // no banner there; elsewhere the same short read-only line as finance, with no role narration.
  if (hr && area === 'people') return null;
  return (
    <div className="dk-readonly">
      <Notice tone="locked" testId="read-only-banner" title={t('d.ro.title')}>
        {t('d.ro.body', { name: u.name, role: t(`d.role.${u.role}`) })}
      </Notice>
    </div>
  );
}

/** The inline line next to a read-only user's disabled actions: "Read only for HR and finance…" (R5, B2-08). */
export function ReadOnlyNote({ style }: { style?: React.CSSProperties }) {
  const why = useRoWhy();
  if (!why) return null;
  return (
    <span className="pd-k dk-ro-note" role="note" data-testid="read-only-note" style={style}>
      {why}
    </span>
  );
}
