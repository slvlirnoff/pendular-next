import { useRef, useState } from 'react';
import { locate } from '../lib/api.js';
import { readRows, type OwnRow } from '../lib/dataset.js';
import { useWords, type Key } from '../i18n/index.js';

/** The reader's own list, located: what the page counts instead of residents or jobs. */
export interface OwnData {
  name: string;
  /** The columns of the file and its rows as they came, each with its place (null: none found). */
  head: string[];
  rows: OwnRow[];
  /** How much the file holds, and how much of it has no place (address not found). */
  total: number;
  missing: number;
}

/** Reads a list in the browser and locates its addresses. */
export function OwnDialog({ onDone, onClose }: { onDone: (d: OwnData) => void; onClose: () => void }) {
  const { t, num } = useWords();
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<Key | null>(null);
  const abort = useRef<AbortController | null>(null);

  const read = async (file: File): Promise<void> => {
    setError(null);
    let rows;
    try {
      rows = readRows(await file.text());
    } catch (e) {
      const m = (e as Error).message;
      setError(m === 'empty' ? 'own.err.empty' : m === 'too-many' ? 'own.err.too-many' : 'own.err.read');
      return;
    }
    const list = rows.rows;
    const asked = list.filter((r) => !r.at && r.address);
    if (asked.length > 0) {
      setBusy({ done: 0, total: asked.length });
      const ctl = (abort.current = new AbortController());
      try {
        const found = await locate(asked.map((a) => a.address!), (done) => setBusy({ done, total: asked.length }), ctl.signal);
        found.forEach((p, i) => (asked[i]!.at = p));
      } catch {
        if (!ctl.signal.aborted) setError('own.err.locate');
        setBusy(null);
        return;
      }
      setBusy(null);
    }
    const total = list.reduce((s, r) => s + r.n, 0);
    const missing = list.reduce((s, r) => s + (r.at ? 0 : r.n), 0);
    if (total === 0) return setError('own.err.empty');
    onDone({ name: file.name.replace(/\.[^.]+$/, ''), head: rows.head, rows: list, total, missing });
  };

  return (
    <div
      className="dialog-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="own-title">
        <h2 id="own-title">{t('own.title')}</h2>
        <p>{t('own.what')}</p>
        <p className="note">{t('own.privacy')}</p>
        {busy ? (
          <>
            <p role="status">{t('own.locating', { done: num(busy.done), total: num(busy.total) })}</p>
            <div className="bar-track">
              <i style={{ width: `${Math.max(2, (busy.done / busy.total) * 100)}%` }} />
            </div>
          </>
        ) : (
          <label className="primary file">
            {t('own.choose')}
            <input
              type="file"
              accept=".csv,.txt,.tsv,text/csv,text/plain"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void read(f);
                e.target.value = '';
              }}
            />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {t(error)}
          </p>
        )}
        <button
          type="button"
          className="link"
          onClick={() => {
            abort.current?.abort();
            onClose();
          }}
        >
          {busy ? t('cancel') : t('close')}
        </button>
      </div>
    </div>
  );
}
