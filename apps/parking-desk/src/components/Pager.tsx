/** R5 (N-01): "Rows 301–447 of 447 · Previous · Next" under a long list (the API pages by 300). */
import { useI18n } from '@pareto/parking-ui';

export function Pager({ total, offset, shown, pageSize, onPage }: { total: number; offset: number; shown: number; pageSize: number; onPage(page: number): void }) {
  const { t } = useI18n();
  if (total <= pageSize && offset === 0) return null;
  const page = Math.floor(offset / pageSize) + 1;
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <p className="pd-k" style={{ padding: '8px 12px', margin: 0, display: 'flex', gap: 12, alignItems: 'center' }} data-testid="pager">
      <span>{t('d.r5.rows', { from: shown ? offset + 1 : 0, to: offset + shown, total })}</span>
      <button type="button" className="pd-btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('d.r5.prev')}
      </button>
      <button type="button" className="pd-btn" disabled={page >= last} onClick={() => onPage(page + 1)}>
        {t('d.r5.next', { n: Math.min(pageSize, total - offset - shown) })}
      </button>
    </p>
  );
}
