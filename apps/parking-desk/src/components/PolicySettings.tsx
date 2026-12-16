import { companyConfigOf, policyKindOf, policyUses, type Company, type Offer, type RoundPolicy, type Site } from '@pareto/parking';
import { TimeField, useI18n } from '@pareto/parking-ui';

/**
 * Company configuration review (Cyprien 10 Dec): what a policy decides besides its tiers. Daily:
 * round time and leftover deadline; yearly: days to accept a waitlist offer; both: tie-break. An
 * empty field takes the company value. Daily: the tiers with no monthly quota (Cyprien 14 Dec).
 * Also says which offers use the policy.
 */
export function PolicySettings({ policy, onChange, company, offers, sites, readOnly }: { policy: RoundPolicy; onChange(p: RoundPolicy): void; company: Company; offers: Offer[]; sites: Site[]; readOnly: boolean }) {
  const { t, l } = useI18n();
  const cfg = companyConfigOf(company);
  const kind = policyKindOf(policy, offers);
  const set = (patch: Partial<RoundPolicy>) => {
    const next = { ...policy, ...patch } as RoundPolicy & Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '') delete next[k];
    onChange(next);
  };
  const uses = policyUses(policy.id, offers).map((u) => {
    const o = offers.find((x) => x.id === u.offerId);
    const at = u.siteIds.map((s) => sites.find((x) => x.id === s)?.name ?? s).join(', ');
    return `${o ? l(o.name) : u.offerId}${at ? ` (${at})` : ''}`;
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="policy-settings">
      <span className="pd-k">{uses.length ? t('d.pol.usedBy', { list: uses.join(' · ') }) : t('d.pol.unused')}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <label className="dk-field">
          <span className="pd-k">{t('d.pol.kind')}</span>
          <select className="pd-select" disabled={readOnly} value={kind} onChange={(e) => set({ kind: e.target.value as 'yearly' | 'daily' })}>
            <option value="yearly">{t('d.pol.kind.yearly')}</option>
            <option value="daily">{t('d.pol.kind.daily')}</option>
          </select>
        </label>
        {kind === 'daily' ? (
          <>
            <label className="dk-field">
              <span className="pd-k">
                {t('d.pol.runsAt')} ({t('d.pol.dayBefore')})
              </span>
              <TimeField className="dk-input" disabled={readOnly} value={policy.runsAt ?? cfg.dailyRoundAt} onChange={(e) => set({ runsAt: e.target.value || undefined })} />
            </label>
            <label className="dk-field">
              <span className="pd-k">
                {t('d.pol.leftovers')} ({t('d.pol.onTheDay')})
              </span>
              <TimeField className="dk-input" disabled={readOnly} value={policy.leftoversUntil ?? cfg.leftoversUntil} onChange={(e) => set({ leftoversUntil: e.target.value || undefined })} />
            </label>
            {/* Cyprien 14 Dec: people in this tier or a tier above it have no monthly quota; their days wait on the waitlist. */}
            <label className="dk-field">
              <span className="pd-k">{t('d.pol.quotaExempt')}</span>
              <select className="pd-select" disabled={readOnly} value={policy.quotaExemptUpToTierId ?? ''} onChange={(e) => set({ quotaExemptUpToTierId: e.target.value || undefined })}>
                <option value="">{t('d.pol.quotaExempt.none')}</option>
                {policy.tiers.map((x, i) => (
                  <option key={x.id} value={x.id}>
                    {t('d.pol.quotaExempt.upTo', { i: i + 1, name: l(x.name) })}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        {kind === 'yearly' ? (
          <label className="dk-field">
            <span className="pd-k">{t('d.pol.late')}</span>
            <select className="pd-select" disabled={readOnly} value={policy.lateRequests ?? 'waitlist'} onChange={(e) => set({ lateRequests: e.target.value === 'desk' ? 'desk' : undefined })}>
              <option value="waitlist">{t('d.pol.late.waitlist')}</option>
              <option value="desk">{t('d.pol.late.desk')}</option>
            </select>
          </label>
        ) : null}
        <label className="dk-field">
          <span className="pd-k">{t('d.pol.tieBreak')}</span>
          <select className="pd-select" disabled={readOnly} value={policy.tieBreak ?? ''} onChange={(e) => set({ tieBreak: (e.target.value || undefined) as RoundPolicy['tieBreak'] })}>
            <option value="">{t('d.pol.default', { value: t(`d.onb.enum.${cfg.tieBreak}`) })}</option>
            <option value="lottery">{t('d.onb.enum.lottery')}</option>
            <option value="seniority">{t('d.onb.enum.seniority')}</option>
          </select>
        </label>
      </div>
    </div>
  );
}
