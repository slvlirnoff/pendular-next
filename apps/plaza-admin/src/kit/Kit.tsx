/**
 * The admin kit: every screen uses these pieces so lists, numbers, filters and states look and
 * behave the same. Screens put no spacing or font sizes of their own.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n.js';
import { exportUrl } from '../api.js';
import { todayZurich, addDays, day } from '../format.js';

export function ScreenHead({ title, sub, crumb, status, actions }: { title: string; sub?: ReactNode; crumb?: ReactNode; status?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="head">
      <div>
        {crumb && <div className="crumb">{crumb}</div>}
        <div className="row">
          <h1>{title}</h1>
          {status}
        </div>
        <div className="sub">{sub ?? ' '}</div>
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, count, actions, children, flush }: { title?: ReactNode; count?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className={`card${flush ? ' flush' : ''}`}>
      {(title || actions) && (
        <header>
          <h2>
            {title}
            {count != null && <span className="subtle"> · {count}</span>}
          </h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, detail, href }: { label: string; value: ReactNode; detail?: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="k">{label}</span>
      <span className="v">{value}</span>
      {detail != null && <span className="d">{detail}</span>}
    </>
  );
  return href ? <a className="kpi" href={href}>{body}</a> : <div className="kpi">{body}</div>;
}
export const Kpis = ({ children }: { children: ReactNode }) => <div className="kpis">{children}</div>;

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'plain' | '';
export const Badge = ({ tone = '', children }: { tone?: Tone; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>;

const TONES: Record<string, Tone> = {
  paid: 'ok', confirmed: 'ok', fulfilled: 'ok', ok: 'ok', valid: 'ok',
  checkout: 'info', open: 'info', provisional: 'info', partially_refunded: 'warn',
  abandoned: 'warn', expired: '', refunded: '', cancelled: 'bad', failed: 'bad', no_offer: 'warn',
};
/** A status chip with the word for the value (prefix = i18n group, e.g. "bstatus"). */
export function Status({ value, group }: { value: string; group: string }) {
  const { t } = useI18n();
  return <Badge tone={TONES[value] ?? ''}>{t(`${group}.${value}`)}</Badge>;
}

export const Notice = ({ tone, children }: { tone?: 'warn'; children: ReactNode }) => <div className={`notice${tone ? ` ${tone}` : ''}`}>{children}</div>;

export function Loading() {
  const { t } = useI18n();
  return <div className="empty">{t('c.loading')}</div>;
}
export function ErrorBox({ error, retry }: { error: Error; retry?: () => void }) {
  const { t } = useI18n();
  return (
    <Notice tone="warn">
      {error.message}{' '}
      {retry && <button className="linkbtn" onClick={retry}>{t('c.retry')}</button>}
    </Notice>
  );
}
export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  return <div className="empty">{children ?? t('c.none')}</div>;
}

/** A side panel for a form about one thing; Cancel, then the main button, bottom right. */
export function Panel({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const { t } = useI18n();
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="panel" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="btn s" onClick={onClose}>{t('c.close')}</button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </aside>
    </>
  );
}

export function Menu({ label, items, small }: { label: ReactNode; items: { label: string; onSelect?: () => void; href?: string; download?: boolean }[]; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('mousedown', on);
    return () => removeEventListener('mousedown', on);
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={`btn${small ? ' s' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && (
        <div role="menu">
          {items.map((it) =>
            it.href ? (
              <a key={it.label} role="menuitem" href={it.href} download={it.download} onClick={() => setOpen(false)}>{it.label}</a>
            ) : (
              <button key={it.label} role="menuitem" onClick={() => { setOpen(false); it.onSelect?.(); }}>{it.label}</button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** Export of exactly what is filtered: the same query plus `format`. */
export function ExportMenu({ path, params, formats = ['csv', 'xlsx', 'json'] }: { path: string; params: Record<string, string | number | undefined>; formats?: string[] }) {
  const { t, lang } = useI18n();
  return <Menu label={t('c.export')} items={formats.map((f) => ({ label: t(`fmt.${f}`), href: exportUrl(path, { ...params, format: f, lang }), download: true }))} />;
}

/** Date range: presets (7, 30, 60 days to today) or two dates. Values are yyyy-mm-dd. */
export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const { t } = useI18n();
  const today = todayZurich();
  const preset = to === today ? [7, 30, 60].find((n) => addDays(today, -(n - 1)) === from) : undefined;
  return (
    <div className="row">
      <div className="seg" role="group">
        {[7, 30, 60].map((n) => (
          <button key={n} aria-pressed={preset === n} onClick={() => onChange(addDays(today, -(n - 1)), today)}>{t(`range.${n}`)}</button>
        ))}
      </div>
      <label className="row subtle">
        {t('c.from')}
        <DateField value={from} max={to} onChange={(v) => onChange(v, to)} label={t('c.from')} />
      </label>
      <label className="row subtle">
        {t('c.to')}
        <DateField value={to} min={from} max={today} onChange={(v) => onChange(from, v)} label={t('c.to')} />
      </label>
    </div>
  );
}

/** A date typed as dd.mm.yyyy (the value stays yyyy-mm-dd); applied on Enter or when leaving the field. */
export function DateField({ value, onChange, min, max, label }: { value: string; onChange: (v: string) => void; min?: string; max?: string; label: string }) {
  const [text, setText] = useState(day(value));
  useEffect(() => setText(day(value)), [value]);
  const apply = () => {
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text.trim());
    const iso = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : '';
    if (iso && !Number.isNaN(Date.parse(iso)) && (!min || iso >= min) && (!max || iso <= max)) onChange(iso);
    else setText(day(value));
  };
  return <input className="in date" inputMode="numeric" aria-label={label} placeholder="dd.mm.yyyy" value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const { t } = useI18n();
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    if (v === value) return;
    const id = setTimeout(() => onChange(v), 300);
    return () => clearTimeout(id);
  }, [v]);
  return <input className="in" type="search" value={v} placeholder={placeholder ?? t('c.search')} aria-label={t('c.search')} onChange={(e) => setV(e.target.value)} />;
}

export function Select({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const { t } = useI18n();
  return (
    <select className="in" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}: {t('c.all')}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Chips({ value, options, onChange }: { value: string; options: { value: string; label: string; n?: number }[]; onChange: (v: string) => void }) {
  return (
    <div className="chips" role="group">
      {options.map((o) => (
        <button key={o.value} className="chip" aria-pressed={value === o.value} onClick={() => onChange(value === o.value ? '' : o.value)}>
          {o.label}
          {o.n != null && <span className="n">{o.n}</span>}
        </button>
      ))}
    </div>
  );
}

export const FilterBar = ({ children }: { children: ReactNode }) => <div className="filters">{children}</div>;

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
