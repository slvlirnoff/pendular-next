/**
 * N0 shared pieces for both apps: one control to switch views (Tabs), stat tiles that act
 * (filter or jump to their section), tables that fit their box, and a sticky action bar.
 * Screens use these instead of their own look (focus review, patterns 2, 4, 5 and 6).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { nextSort, type ListSort, type SortDir } from '@pareto/parking/contract';
import { useVirtualizer } from '@tanstack/react-virtual';

/* ---------- Tabs ---------- */

export interface TabItem {
  id: string;
  label: ReactNode;
  /** A count after the label (open items); 0 or undefined shows none. */
  count?: number;
  /** Things that wait on the person (red badge, 10 Dec desktop review); 0 or undefined shows none. */
  badge?: number;
  /** Link tab: the item is an `<a>` to this address instead of a button. */
  href?: string;
  disabled?: boolean;
}

/**
 * The one way to switch views: segmented buttons, or links when items carry `href` (a tab is a
 * place). `size="s"` for a control inside a card.
 */
export function Tabs({ items, value, onChange, label, size, stretch }: { items: TabItem[]; value: string; onChange?(id: string): void; label: string; size?: 's'; stretch?: boolean }) {
  const cls = ['pd-tabs', size === 's' ? 'pd-tabs-s' : '', stretch ? 'pd-tabs-stretch' : ''].filter(Boolean).join(' ');
  const inner = (it: TabItem) => (
    <>
      <span>{it.label}</span>
      {it.count ? <span className="pd-tabs-n">{it.count}</span> : null}
      {it.badge ? <span className="pd-unread pd-tabs-b">{it.badge}</span> : null}
    </>
  );
  if (items.some((i) => i.href))
    return (
      <nav className={cls} aria-label={label}>
        {items.map((it) => (
          <a key={it.id} href={it.href} aria-current={it.id === value ? 'page' : undefined}>
            {inner(it)}
          </a>
        ))}
      </nav>
    );
  return (
    <div className={cls} role="tablist" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={it.id === value} disabled={it.disabled} onClick={() => onChange?.(it.id)}>
          {inner(it)}
        </button>
      ))}
    </div>
  );
}

/* ---------- StatTile ---------- */

/**
 * A figure with its label. A tile that only repeats the list under it should act: `onClick`
 * filters (shown pressed when `active`), `target` scrolls to the section with that id, `href`
 * opens a screen. A tile with none of these is plain text.
 */
export function StatTile({ label, value, sub, onClick, active, target, href, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; onClick?(): void; active?: boolean; target?: string; href?: string; tone?: 'warn' | 'ok' }) {
  const cls = ['pd-tile', tone ? `pd-tile-${tone}` : '', active ? 'on' : ''].filter(Boolean).join(' ');
  const body = (
    <>
      <span className="pd-tile-k">{label}</span>
      <span className="pd-tile-v">{value}</span>
      {sub ? <span className="pd-tile-sub">{sub}</span> : null}
    </>
  );
  if (href) return <a className={cls} href={href}>{body}</a>;
  if (onClick || target)
    return (
      <button
        type="button"
        className={cls}
        aria-pressed={onClick ? !!active : undefined}
        onClick={() => {
          onClick?.();
          if (target) document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

/** Tiles in one row (they shrink rather than wrap to a second row). */
export function StatTiles({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="pd-tiles" role={label ? 'group' : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/* ---------- Tables ---------- */

/** A scroll box for a wide table: the table scrolls inside its card instead of being cut off. */
export function TableBox({ children, maxHeight }: { children: ReactNode; maxHeight?: number }) {
  return (
    <div className="pd-tablebox" style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}>
      {children}
    </div>
  );
}

export interface RowAction {
  label: string;
  onClick?(): void;
  href?: string;
  disabled?: boolean;
  danger?: boolean;
}

/** The actions of a row: one shows as a button; more go in a "⋯" menu, so rows stay one line. */
export function RowMenu({ actions, label }: { actions: RowAction[]; label: string }) {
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
  const shown = actions.filter(Boolean);
  if (shown.length === 0) return null;
  if (shown.length === 1) {
    const a = shown[0]!;
    return a.href ? (
      <a className="pd-btn pd-btn-s" href={a.href}>
        {a.label}
      </a>
    ) : (
      <button type="button" className={`pd-btn pd-btn-s${a.danger ? ' danger' : ''}`} disabled={a.disabled} onClick={a.onClick}>
        {a.label}
      </button>
    );
  }
  return (
    <span className="pd-rowmenu" ref={box}>
      <button type="button" className="pd-btn pd-btn-s" aria-haspopup="menu" aria-expanded={open} aria-controls={id} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {open ? (
        <span className="pd-rowmenu-list" role="menu" id={id}>
          {shown.map((a, i) =>
            a.href ? (
              <a key={i} role="menuitem" href={a.href} onClick={() => setOpen(false)}>
                {a.label}
              </a>
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                className={a.danger ? 'danger' : undefined}
                disabled={a.disabled}
                onClick={() => {
                  setOpen(false);
                  a.onClick?.();
                }}
              >
                {a.label}
              </button>
            ),
          )}
        </span>
      ) : null}
    </span>
  );
}

export interface Column<T> {
  key: string;
  head: ReactNode;
  cell(row: T): ReactNode;
  /** Right-aligned, tabular figures, never wrapped. */
  num?: boolean;
  /** Keeps the cell on one line (ids, dates, plates). */
  nowrap?: boolean;
  /** Smallest width in px before the table scrolls in its box. */
  minWidth?: number;
  /** Tables review (15 Dec): the list's sort key for this column; a click on the head sorts by it. */
  sort?: string;
  /** The first direction of a click: numbers and dates start with the highest (default for `num`). */
  firstDir?: SortDir;
}

/**
 * A table that fits its box: it scrolls sideways inside the card past the columns' minimum widths,
 * numbers and ids never wrap, and a row's actions sit in one last column (RowMenu).
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  actions,
  actionsLabel = '⋯',
  empty,
  onRowClick,
  selected,
  maxHeight,
  caption,
  sort,
  onSort,
  virtual,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey(row: T): string;
  actions?(row: T): RowAction[];
  actionsLabel?: string;
  empty?: ReactNode;
  onRowClick?(row: T): void;
  selected?: string;
  maxHeight?: number;
  caption?: ReactNode;
  /** The list's sort; a column with `sort` gets a clickable head (click, again reversed, again default). */
  sort?: ListSort;
  onSort?(next: ListSort | undefined): void;
  /**
   * Tables review (TB6): a long list inside a card scrolls in its box (`maxHeight`, default 640) and
   * only the rows in view are drawn; the value is the row height to start from (px).
   */
  virtual?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const on = !!virtual && rows.length > VIRTUAL_FROM;
  const v = useVirtualizer({ count: on ? rows.length : 0, getScrollElement: () => box.current, estimateSize: () => virtual ?? 40, overscan: 12 });
  if (rows.length === 0 && empty) return <p className="pd-k">{empty}</p>;
  const head = (c: Column<T>) => {
    if (!c.sort || !onSort) return c.head;
    const on = sort?.key === c.sort ? sort.dir : undefined;
    return (
      <button type="button" className={`pd-sorthead${on ? ' on' : ''}`} onClick={() => onSort(nextSort(sort, c.sort!, c.firstDir ?? (c.num ? 'desc' : 'asc')))} data-sort={c.sort}>
        {c.head}
        <SortMark dir={on} />
      </button>
    );
  };
  const ariaSort = (c: Column<T>) => (c.sort && sort?.key === c.sort ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined);
  const cls = (c: Column<T>) => [c.num ? 'num' : '', c.num || c.nowrap ? 'pd-nw' : ''].filter(Boolean).join(' ') || undefined;
  const items = on ? v.getVirtualItems() : [];
  const shown = on ? items.map((i) => ({ r: rows[i.index]!, i })) : rows.map((r) => ({ r, i: undefined }));
  const padTop = on && items.length ? items[0]!.start : 0;
  const padBottom = on && items.length ? v.getTotalSize() - items[items.length - 1]!.end : 0;
  const span = columns.length + (actions ? 1 : 0);
  const height = maxHeight ?? (on ? 640 : undefined);
  return (
    <div className={`pd-tablebox${on ? ' pd-virtual' : ''}`} ref={box} style={height ? { maxHeight: height, overflowY: 'auto' } : undefined}>
      <table className="pd-table pd-datatable">
        {caption ? <caption>{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={cls(c)} style={c.minWidth ? { minWidth: c.minWidth } : undefined} scope="col" aria-sort={ariaSort(c)}>
                {head(c)}
              </th>
            ))}
            {actions ? <th className="pd-col-actions" scope="col"><span className="pd-sr">{actionsLabel}</span></th> : null}
          </tr>
        </thead>
        <tbody>
          {padTop > 0 ? (
            <tr aria-hidden="true" className="pd-vpad">
              <td colSpan={span} ref={(el) => void (el && (el.style.height = `${padTop}px`))} />
            </tr>
          ) : null}
          {shown.map(({ r, i }) => {
            const k = rowKey(r);
            return (
              <tr key={k} {...(i ? { 'data-index': i.index, ref: v.measureElement } : {})} className={[onRowClick ? 'pd-row-click' : '', selected === k ? 'on' : ''].filter(Boolean).join(' ') || undefined} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} className={[cls(c), c.sort && sort?.key === c.sort ? 'pd-sorted' : ''].filter(Boolean).join(' ') || undefined} style={c.minWidth ? { minWidth: c.minWidth } : undefined}>
                    {c.cell(r)}
                  </td>
                ))}
                {actions ? (
                  <td className="pd-col-actions" onClick={(e) => e.stopPropagation()}>
                    <RowMenu actions={actions(r)} label={actionsLabel} />
                  </td>
                ) : null}
              </tr>
            );
          })}
          {padBottom > 0 ? (
            <tr aria-hidden="true" className="pd-vpad">
              <td colSpan={span} ref={(el) => void (el && (el.style.height = `${padBottom}px`))} />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** Below this many rows a `virtual` table draws every row. */
export const VIRTUAL_FROM = 80;

/** The two small arrows of a sortable head: the one in use in the accent colour. */
function SortMark({ dir }: { dir?: SortDir }) {
  return (
    <svg className="pd-sortmark" width="8" height="12" viewBox="0 0 10 14" aria-hidden="true">
      <path d="M5 1 9 5H1z" className={dir === 'asc' ? 'on' : undefined} />
      <path d="M5 13 1 9h8z" className={dir === 'desc' ? 'on' : undefined} />
    </svg>
  );
}

/* ---------- Sticky actions ---------- */

/**
 * The screen's main buttons, kept in view at the bottom of the screen (desk: bottom of the main
 * column; employee app: just above the tab bar). `note` says what saving does or what is missing.
 */
export function StickyActions({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="pd-sticky-actions" role="group">
      {note ? <span className="pd-sticky-note">{note}</span> : null}
      <span className="pd-sticky-buttons">{children}</span>
    </div>
  );
}
