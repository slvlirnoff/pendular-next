/**
 * Export of a list card (tables review, Cyprien 15 Dec 2026: on every list): every row the filters
 * and search keep, in the sort shown, not just the page. "This view" = the columns on screen,
 * "All columns" = every field the list has, CSV = this view. Names leave the tool, so a reason is
 * asked and the file is written to the audit log with its filters.
 */
import { useEffect, useRef, useState } from 'react';
import { exportColumnsParam, exportNeedsReason, type ExportColumn, type ExportList } from '@pareto/parking/contract';
import { useApi, useI18n } from '@pareto/parking-ui';
import { useAskReason } from './ReasonPrompt.js';
import { downloadBytes, downloadText } from '../reports/model.js';

export interface ListExportProps {
  list: ExportList;
  /** The list's query as on screen (filters, search, sort), without the page. */
  query: Record<string, string | number | boolean | undefined>;
  /** Rows the filters keep (the file has them all). */
  total: number;
  view: ExportColumn[];
  all?: ExportColumn[];
  /** Words for enumerated values: "segment.goodPt" → "Bonne desserte TP". */
  values?: Record<string, string>;
  file: string;
  /** Lists the browser holds whole: the ids of the rows the search and filters keep (left out = every row). */
  ids?: string[] | undefined;
}

export function ListExport({ list, query, total, view, all, values, file, ids }: ListExportProps) {
  const { client } = useApi();
  const { t, lang } = useI18n();
  const askReason = useAskReason();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', off);
    return () => {
      document.removeEventListener('mousedown', off);
      document.removeEventListener('keydown', off);
    };
  }, [open]);

  const run = async (cols: ExportColumn[], csv: boolean) => {
    setOpen(false);
    setErr(null);
    const name = `${file}.${csv ? 'csv' : 'xlsx'}`;
    const route = csv ? 'GET /api/exports/list.csv' : 'GET /api/exports/list.xlsx';
    let reason: string | undefined;
    if (exportNeedsReason(route)) {
      reason = (await askReason({ title: t('d.x.why', { file: name }), note: t('d.x.whyNote'), go: t('d.x.go') })) || undefined;
      if (!reason) return;
    }
    const clean = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '' && v !== false)) as Record<string, string | number | boolean>;
    const q = { ...clean, list, cols: exportColumnsParam(cols), lang, ...(ids ? { ids: ids.join(',') } : {}), ...(values ? { values: Object.entries(values).map(([k, v]) => `${k}:${v.replace(/\|/g, '/')}`).join('|') } : {}) };
    setBusy(true);
    try {
      if (csv) {
        const text = (await client.call('GET /api/exports/list.csv', { query: q, ...(reason ? { reason } : {}) })) as unknown;
        downloadText(name, typeof text === 'string' ? text : JSON.stringify(text));
      } else {
        const f = await client.download('GET /api/exports/list.xlsx', { query: q, ...(reason ? { reason } : {}) });
        downloadBytes(name, f.bytes, f.contentType);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="pd-menu" ref={box}>
      <button type="button" className="pd-btn" aria-haspopup="true" aria-expanded={open} disabled={busy || total === 0} onClick={() => setOpen(!open)} data-testid="list-export">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" />
        </svg>
        {t('c.l.export')}
      </button>
      {open ? (
        <span className="pd-menu-list end" role="group" aria-label={t('c.l.export')}>
          <button type="button" className="pd-menu-opt dk-export-opt" onClick={() => void run(view, false)} data-testid="export-view">
            <b>{t('c.l.exportView')}</b>
            <span className="pd-k">{t('c.l.exportViewSub', { n: total })}</span>
          </button>
          {all ? (
            <button type="button" className="pd-menu-opt dk-export-opt" onClick={() => void run(all, false)} data-testid="export-all">
              <b>{t('c.l.exportAll')}</b>
              <span className="pd-k">{t('c.l.exportAllSub', { n: total })}</span>
            </button>
          ) : null}
          <button type="button" className="pd-menu-opt dk-export-opt" onClick={() => void run(view, true)} data-testid="export-csv">
            <b>{t('c.l.exportCsv')}</b>
            <span className="pd-k">{t('c.l.exportCsvSub')}</span>
          </button>
        </span>
      ) : null}
      {err ? <span className="pd-error pd-k">{err}</span> : null}
    </span>
  );
}
