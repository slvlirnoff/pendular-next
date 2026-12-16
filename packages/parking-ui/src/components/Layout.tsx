/**
 * Layout review (11 Dec 2026, L0): the shared pieces every screen uses instead of its own look.
 *
 * - Pick one: `Tabs` (Kit) for places and sub-pages, `Segmented` for a few views of the same data or
 *   a field with few values, `FilterChips` for filters with counts over a list.
 * - Forms: `Panel` (side panel on the right; `wide` for forms built around a map; `dialog` for a
 *   short confirmation with a reason) and `FormActions` (Cancel, then the main button, bottom right).
 * - Lists: `FilterBar` in the card head, `Pager` / `usePaged` (50 rows a page).
 * - `Notice` for information to read (info, attention, locked), `FileInput` for every file field.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n.js';

/* ---------- Segmented ---------- */

export interface SegItem {
  id: string;
  label: ReactNode;
  count?: number;
  disabled?: boolean;
  title?: string;
}

/**
 * A few views of the same data (Week / Day / List, Time / Cost / CO2) or a field with few values
 * (Full day / Morning / Afternoon, 2nd / 1st class). One look in both apps.
 */
export function Segmented({ items, value, onChange, label, size, stretch }: { items: SegItem[]; value: string; onChange(id: string): void; label: string; size?: 's'; stretch?: boolean }) {
  const cls = ['pd-segc', size === 's' ? 'pd-segc-s' : '', stretch ? 'pd-segc-stretch' : ''].filter(Boolean).join(' ');
  return (
    <div className={cls} role="radiogroup" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} type="button" role="radio" aria-checked={it.id === value} disabled={it.disabled} title={it.title} onClick={() => onChange(it.id)}>
          <span>{it.label}</span>
          {it.count !== undefined ? <span className="pd-segc-n">{it.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/* ---------- Filter chips ---------- */

export interface ChipItem {
  id: string;
  label: ReactNode;
  count?: number;
  icon?: ReactNode;
}

/**
 * Filters over a list, each with its count. `multi`: several may be on (an empty choice means all);
 * otherwise one is on. The first item is often "All".
 */
export function FilterChips({ items, value, onChange, label, multi }: { items: ChipItem[]; value: string | string[]; onChange(next: string | string[]): void; label: string; multi?: boolean }) {
  const on = (id: string) => (Array.isArray(value) ? value.includes(id) : value === id);
  return (
    <div className="pd-chips" role="group" aria-label={label}>
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          className={on(it.id) ? 'pd-chip on' : 'pd-chip'}
          aria-pressed={on(it.id)}
          onClick={() => {
            if (!multi) return onChange(it.id);
            const cur = Array.isArray(value) ? value : [value];
            onChange(cur.includes(it.id) ? cur.filter((x) => x !== it.id) : [...cur, it.id]);
          }}
        >
          {it.icon ? <span className="pd-chip-ic" aria-hidden="true">{it.icon}</span> : null}
          <span>{it.label}</span>
          {it.count !== undefined ? <span className="pd-chip-n">{it.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/* ---------- Filter bar and list card ---------- */

/** The filters of a list, in one row: search first, then selects and chips; `end` sits on the right. */
export function FilterBar({ children, end }: { children: ReactNode; end?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="pd-filterbar" role="group" aria-label={t('c.l.filters')}>
      <div className="pd-filterbar-main">{children}</div>
      {end ? <div className="pd-filterbar-end">{end}</div> : null}
    </div>
  );
}

/**
 * A card that holds a list: head with title, count and buttons, an optional filter bar, then the
 * table flush with the card's edges.
 */
export function ListCard({ title, count, actions, filters, children, id, footer, busy, note }: { title?: ReactNode; count?: ReactNode; actions?: ReactNode; filters?: ReactNode; children: ReactNode; id?: string; footer?: ReactNode; busy?: boolean; note?: ReactNode }) {
  return (
    <section className="pd-card pd-listcard" id={id} aria-busy={busy || undefined}>
      {title || actions ? (
        <div className="pd-cardhead">
          <h2>
            {title}
            {count !== undefined && count !== null ? <span className="pd-cardhead-n">{count}</span> : null}
          </h2>
          {note}
          {actions ? <div className="pd-cardhead-actions">{actions}</div> : null}
        </div>
      ) : null}
      {filters ? <div className="pd-listcard-filters">{filters}</div> : null}
      <div className="pd-listcard-body">{children}</div>
      {footer}
    </section>
  );
}

/** A card's head: title (15 px), optional note, buttons on the right. */
export function CardHead({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="pd-cardhead">
      <h2>{title}</h2>
      {note ? <span className="pd-k">{note}</span> : null}
      {children ? <div className="pd-cardhead-actions">{children}</div> : null}
    </div>
  );
}

/* ---------- Pager ---------- */

export const PAGE_SIZE = 50;

/** "Rows 51 to 100 of 881 · Previous · Next" under a long list. Nothing when it fits in one page. */
export function Pager({ total, offset, shown, pageSize = PAGE_SIZE, onPage }: { total: number; offset: number; shown: number; pageSize?: number; onPage(page: number): void }) {
  const { t } = useI18n();
  if (total <= pageSize && offset === 0) return null;
  const page = Math.floor(offset / pageSize) + 1;
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pd-pager" data-testid="pager">
      <span className="pd-k">{t('c.l.rows', { from: shown ? offset + 1 : 0, to: offset + shown, total })}</span>
      <span className="pd-pager-buttons">
        <button type="button" className="pd-btn pd-btn-s" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t('c.l.prev')}
        </button>
        <button type="button" className="pd-btn pd-btn-s" disabled={page >= last} onClick={() => onPage(page + 1)}>
          {t('c.l.next')}
        </button>
      </span>
    </div>
  );
}

/** Pages a list that is already loaded; goes back to page 1 when `resetKey` (the filters) changes. */
export function usePaged<T>(rows: T[], resetKey = '', pageSize = PAGE_SIZE): { rows: T[]; pager: ReactNode } {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey]);
  const last = Math.max(1, Math.ceil(rows.length / pageSize));
  const p = Math.min(page, last);
  const offset = (p - 1) * pageSize;
  const shown = rows.slice(offset, offset + pageSize);
  return { rows: shown, pager: <Pager total={rows.length} offset={offset} shown={shown.length} pageSize={pageSize} onPage={setPage} /> };
}

/** usePaged for a list built inside a render callback (e.g. under `Show`). */
export function Paged<T>({ rows, resetKey = '', children }: { rows: T[]; resetKey?: string; children(page: { rows: T[]; pager: ReactNode }): ReactNode }) {
  return <>{children(usePaged(rows, resetKey))}</>;
}

/* ---------- Panel (side panel, wide panel, dialog) ---------- */

/**
 * A form or detail about one thing. `side` (default): 480 px on the right, the page stays in view.
 * `wide`: most of the screen, for forms built around a map. `dialog`: centred, for a short
 * confirmation with a reason. Escape and the backdrop close it. `footer` holds the FormActions.
 */
export function Panel({ title, sub, onClose, children, footer, kind = 'side', testId, labelledBy }: { title: ReactNode; sub?: ReactNode; onClose(): void; children: ReactNode; footer?: ReactNode; kind?: 'side' | 'wide' | 'dialog'; testId?: string; labelledBy?: string }) {
  const { t } = useI18n();
  const autoId = useId();
  const titleId = labelledBy ?? `${autoId}-t`;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select, textarea, button:not(.pd-panel-x)');
    first?.focus();
    return () => prev?.focus?.();
  }, []);
  // Escape also closes it when focus fell back to the page (e.g. the button pressed was replaced).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (document.activeElement === document.body || !document.activeElement)) closeRef.current();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className={`pd-panel-back pd-panel-back-${kind}`} role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={`pd-panel pd-panel-${kind}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="pd-panel-head">
          <div className="pd-panel-title">
            <h2 id={titleId}>{title}</h2>
            {sub ? <span className="pd-k">{sub}</span> : null}
          </div>
          <button type="button" className="pd-panel-x" aria-label={t('c.l.close')} title={t('c.l.close')} onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pd-panel-body">{children}</div>
        {footer ? <div className="pd-panel-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

/**
 * The buttons at the end of a form: an optional note on the left, then Cancel and the main button
 * on the right (main button last). `cancelLabel` defaults to Cancel; use Close for something read only.
 */
export function FormActions({ onCancel, cancelLabel, children, note, danger }: { onCancel?(): void; cancelLabel?: string; children?: ReactNode; note?: ReactNode; danger?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="pd-formactions">
      {danger ? <span className="pd-formactions-danger">{danger}</span> : null}
      {note ? <span className="pd-formactions-note pd-k">{note}</span> : null}
      <span className="pd-formactions-buttons">
        {onCancel ? (
          <button type="button" className="pd-btn" onClick={onCancel}>
            {cancelLabel ?? t('c.l.cancel')}
          </button>
        ) : null}
        {children}
      </span>
    </div>
  );
}

/* ---------- Notice ---------- */

/** Information to read: `info` (blue tint), `warn` (attention, brick tint), `locked` (settings frozen). */
export function Notice({ tone = 'info', children, action, title, testId }: { tone?: 'info' | 'warn' | 'locked'; children?: ReactNode; action?: ReactNode; title?: ReactNode; testId?: string }) {
  return (
    <div className={`pd-notice pd-notice-${tone}`} role={tone === 'warn' ? 'alert' : 'note'} data-testid={testId}>
      <div className="pd-notice-text">
        {title ? <b>{title}</b> : null}
        {children ? <span>{children}</span> : null}
      </div>
      {action ? <div className="pd-notice-action">{action}</div> : null}
    </div>
  );
}

/* ---------- File input ---------- */

/** A file field with the shared button look and the chosen file names (never "No file chosen"). */
export function FileInput({ onFiles, accept, multiple, disabled, label, id, files, name, capture, 'aria-label': ariaLabel }: { onFiles(files: File[]): void; accept?: string; multiple?: boolean; disabled?: boolean; label?: string; id?: string; files?: File[] | null; name?: string; capture?: 'user' | 'environment'; 'aria-label'?: string }) {
  const { t } = useI18n();
  const autoId = useId();
  const ref = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File[]>([]);
  const list = files ?? chosen;
  useEffect(() => {
    if (files && files.length === 0 && ref.current) ref.current.value = '';
  }, [files]);
  const shown = list.length === 0 ? t('c.l.noFile') : list.length === 1 ? list[0]!.name : t('c.l.files', { n: list.length });
  return (
    <span className="pd-file">
      <input
        ref={ref}
        id={id ?? autoId}
        name={name}
        type="file"
        className="pd-file-input"
        accept={accept}
        capture={capture}
        aria-label={ariaLabel}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          const f = Array.from(e.target.files ?? []);
          setChosen(f);
          onFiles(f);
        }}
      />
      <label htmlFor={id ?? autoId} className={`pd-btn pd-btn-s${disabled ? ' disabled' : ''}`} aria-disabled={disabled || undefined}>
        {label ?? (multiple ? t('c.l.chooseFiles') : t('c.l.chooseFile'))}
      </label>
      <span className="pd-file-name pd-k" title={list.map((f) => f.name).join(', ')}>
        {shown}
      </span>
    </span>
  );
}

/* ---------- Crumb ---------- */

/** The way back above a detail page's title: "Requests / R-00609". */
export function Crumb({ items }: { items: { label: ReactNode; href?: string }[] }) {
  return (
    <nav className="pd-crumb" aria-label="breadcrumb">
      {items.map((it, i) => (
        <span key={i}>
          {i > 0 ? <span className="pd-crumb-sep" aria-hidden="true">/</span> : null}
          {it.href ? <a href={it.href}>{it.label}</a> : <span>{it.label}</span>}
        </span>
      ))}
    </nav>
  );
}
