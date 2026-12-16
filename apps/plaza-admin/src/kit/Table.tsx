/** DataTable: one look for every list. Server pages of 50; ids and numbers on one line. */
import type { ReactNode } from 'react';
import { useI18n } from '../i18n.js';

export interface Col<R> {
  key: string;
  label: string;
  render: (r: R) => ReactNode;
  align?: 'r';
  id?: boolean;
}

export function DataTable<R>({ cols, rows, busy, rowKey, empty }: { cols: Col<R>[]; rows: R[]; busy?: boolean; rowKey: (r: R) => string; empty?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="tbox">
      <table className={`dt${busy ? ' busy' : ''}`}>
        <thead>
          <tr>{cols.map((c) => <th key={c.key} className={c.align === 'r' ? 'r' : undefined} scope="col">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={cols.length}><div className="empty">{empty ?? t('c.none')}</div></td></tr>
          ) : (
            rows.map((r) => (
              <tr key={rowKey(r)}>
                {cols.map((c) => <td key={c.key} className={[c.align === 'r' ? 'r num' : '', c.id ? 'id' : ''].join(' ').trim() || undefined}>{c.render(r)}</td>)}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, total, size = 50, onPage }: { page: number; total: number; size?: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pager">
      <span>{t('c.rows', { n: total.toLocaleString('de-CH') })}</span>
      <span className="grow" />
      <span>{t('c.page', { page, pages })}</span>
      <button className="btn s" disabled={page <= 1} onClick={() => onPage(page - 1)}>{t('c.prev')}</button>
      <button className="btn s" disabled={page >= pages} onClick={() => onPage(page + 1)}>{t('c.next')}</button>
    </div>
  );
}
