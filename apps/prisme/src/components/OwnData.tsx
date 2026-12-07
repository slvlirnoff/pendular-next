import { useRef, useState } from 'react';
import { locate } from '../lib/api.js';
import { readRows } from '../lib/dataset.js';
import { useWords, type Key } from '../i18n/index.js';

/** The reader's own list, located: what the page counts instead of residents or jobs. */
export interface OwnData {
  name: string;
  points: { lat: number; lon: number; n: number }[];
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
    const points = [...rows.points];
    let missing = 0;
    if (rows.addresses.length > 0) {
      setBusy({ done: 0, total: rows.addresses.length });
      const ctl = (abort.current = new AbortController());
      try {
        const found = await locate(rows.addresses.map((a) => a.text), (done) => setBusy({ done, total: rows.addresses.length }), ctl.signal);
        found.forEach((p, i) => {
          if (p) points.push({ ...p, n: rows.addresses[i]!.n });
          else missing += rows.addresses[i]!.n;
        });
      } catch {
        if (!ctl.signal.aborted) setError('own.err.locate');
        setBusy(null);
        return;
      }
      setBusy(null);
    }
    const total = points.reduce((s, p) => s + p.n, 0) + missing;
    if (total === 0) return setError('own.err.empty');
    onDone({ name: file.name.replace(/\.[^.]+$/, ''), points, total, missing });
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
