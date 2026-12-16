/**
 * The shared pieces of a desk list (tables review, Cyprien 15 Dec 2026): one search box first in the
 * filter bar, filter menus whose button shows the value and turns blue when set, a "Clear filters"
 * link, and the sort of a column head (DataTable `sort` / `onSort`). Mockups:
 * https://claude.ai/artifact/DocFcv5v4Educv8UngRN2Z
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { sortRows, textMatches, type ListSort, type SortValue } from '@pareto/parking/contract';
import { usePaged } from './Layout.js';
import { useI18n } from '../i18n.js';

/** How long typing pauses before the search runs. */
export const SEARCH_DELAY_MS = 250;

/**
 * The list's one search box: name, any id, plate, town and the list's own words. The list follows
 * the typing after a short pause; the rows shown stay (dimmed by the list card) until the answer.
 */
export function SearchBox({ value, onChange, placeholder, label, testId }: { value: string; onChange(v: string): void; placeholder?: string; label?: string; testId?: string }) {
  const { t } = useI18n();
  const [text, setText] = useState(value);
  const last = useRef(value);
  // The address (back from a row) or a "Clear filters" may change the value from outside.
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value);
    }
  }, [value]);
  useEffect(() => {
    if (text === last.current) return;
    const id = setTimeout(() => {
      last.current = text;
      onChange(text);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <label className="pd-search">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <span className="pd-sr">{label ?? t('c.l.searchLabel')}</span>
      <input
        type="search"
        value={text}
        placeholder={placeholder ?? t('c.l.search')}
        data-testid={testId}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter runs the search at once.
          if (e.key === 'Enter' && text !== last.current) {
            last.current = text;
            onChange(text);
          }
        }}
      />
    </label>
  );
}

export interface MenuOption {
  id: string;
  label: ReactNode;
  count?: number;
}

/**
 * A filter as a menu: the button reads the filter's name, or its value once set (then blue). One
 * value (`value` a string, '' = none) or several (`multi`, `value` an array). Counts beside options.
 */
export function FilterMenu({ label, value, options, onChange, multi, testId }: { label: string; value: string | string[]; options: MenuOption[]; onChange(next: string | string[]): void; multi?: boolean; testId?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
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
  const picked = Array.isArray(value) ? value : value ? [value] : [];
  const one = picked.length === 1 ? options.find((o) => o.id === picked[0]) : undefined;
  const text = picked.length === 0 ? label : one && typeof one.label === 'string' ? `${label}: ${one.label}` : t('c.l.picked', { label, n: picked.length });
  return (
    <span className="pd-menu" ref={box}>
      <button type="button" className={`pd-menu-btn${picked.length ? ' on' : ''}`} aria-haspopup="true" aria-expanded={open} aria-controls={id} data-testid={testId} onClick={() => setOpen(!open)}>
        <span className="pd-menu-text">{text}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <span className="pd-menu-list" id={id} role="group" aria-label={label}>
          {multi ? null : (
            <button type="button" role="menuitemradio" aria-checked={picked.length === 0} className="pd-menu-opt" onClick={() => (onChange(''), setOpen(false))}>
              <span className={`pd-menu-mark${picked.length === 0 ? ' on' : ''}`} aria-hidden="true" />
              {t('c.l.any')}
            </button>
          )}
          {options.map((o) => {
            const on = picked.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                role={multi ? 'menuitemcheckbox' : 'menuitemradio'}
                aria-checked={on}
                className="pd-menu-opt"
                onClick={() => {
                  if (multi) onChange(on ? picked.filter((x) => x !== o.id) : [...picked, o.id]);
                  else {
                    onChange(o.id);
                    setOpen(false);
                  }
                }}
              >
                <span className={`pd-menu-mark${multi ? ' box' : ''}${on ? ' on' : ''}`} aria-hidden="true" />
                <span>{o.label}</span>
                {o.count !== undefined ? <span className="pd-menu-n">{o.count}</span> : null}
              </button>
            );
          })}
        </span>
      ) : null}
    </span>
  );
}

/** "Clear filters", shown once any filter or search is set. */
export function ClearFilters({ show, onClear }: { show: boolean; onClear(): void }) {
  const { t } = useI18n();
  if (!show) return null;
  return (
    <button type="button" className="pd-linkbtn" onClick={onClear} data-testid="clear-filters">
      {t('c.l.clear')}
    </button>
  );
}

export interface ListView<T> {
  q: string;
  setQ(v: string): void;
  sort: ListSort | undefined;
  setSort(s: ListSort | undefined): void;
  /** Every row the search and filter keep, in the sort shown (what an export holds). */
  kept: T[];
  /** The page shown, and its pager. */
  rows: T[];
  pager: ReactNode;
}

/**
 * The list contract for a list the browser holds whole (small lists, TB5): one search box over the
 * row's fields, the column sort, filters (`filter`), 50 rows a page. Same rules as the server lists
 * (`textMatches`, `sortRows`).
 */
export function useListView<T>(all: readonly T[], opts: { text(r: T): readonly (string | number | null | undefined)[]; sortValue?(r: T, key: string): SortValue; filter?(r: T): boolean; resetKey?: string; initialSort?: ListSort }): ListView<T> {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<ListSort | undefined>(opts.initialSort);
  const { text, sortValue, filter } = opts;
  const kept = useMemo(() => {
    const hit = all.filter((r) => (!filter || filter(r)) && textMatches(q, text(r)));
    return sortValue ? sortRows(hit, sort, sortValue) : hit;
    // The callbacks are rebuilt each render; the list follows its rows, the search, the sort and the filter key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, q, sort, opts.resetKey]);
  const page = usePaged(kept, `${q}|${sort?.key ?? ''}|${sort?.dir ?? ''}|${opts.resetKey ?? ''}`);
  return { q, setQ, sort, setSort, kept, rows: page.rows, pager: page.pager };
}

/** The card head's "Sorted by Town, A to Z" once a column sort is set. */
export function SortedBy({ sort, columns }: { sort: ListSort | undefined; columns: readonly { sort?: string; key: string; head: ReactNode }[] }) {
  const { t } = useI18n();
  if (!sort) return null;
  const col = columns.find((c) => (c.sort ?? c.key) === sort.key);
  return <span className="pd-cardhead-sort">{t('c.l.sortedBy', { col: typeof col?.head === 'string' ? col.head : sort.key, dir: t(sort.dir === 'asc' ? 'c.l.asc' : 'c.l.desc') })}</span>;
}
