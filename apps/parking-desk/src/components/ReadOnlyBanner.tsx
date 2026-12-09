import { useI18n, useRoute } from '@pareto/parking-ui';

/**
 * On every desk screen for a read-only desk user (HR, finance): who they are signed in as, that
 * they can look but not change, and who makes the changes. Screens hide or disable their actions.
 */
export function ReadOnlyBanner() {
  const { t } = useI18n();
  const me = useRoute('GET /api/me', {});
  if (me.state !== 'ok' || me.data.kind !== 'desk' || !me.data.user.readOnly) return null;
  const u = me.data.user;
  return (
    <div className="pd-banner dk-readonly" role="note" data-testid="read-only-banner">
      <b>{t('d.ro.title')}</b> {t('d.ro.body', { name: u.name, role: t(`d.role.${u.role}`) })}
    </div>
  );
}
