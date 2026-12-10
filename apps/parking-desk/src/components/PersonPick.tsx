/**
 * Y10 (run 4 F-03): pick a colleague by name or E-number. A list under the field, not a browser
 * datalist (typing "Ines Bo" showed nothing in some browsers). Arrow keys and Enter pick; the
 * person's site and department show, so the desk sees who it books for.
 */
import { useId, useMemo, useState } from 'react';
import { useI18n } from '@pareto/parking-ui';
import { useCompany, useStaff } from '../lib/data.js';

/** Up to `max` people whose name or E-number holds every word typed (accents ignored). */
export function matchPeople(names: Record<string, string>, q: string, max = 8): string[] {
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return Object.entries(names)
    .filter(([id, n]) => {
      const hay = fold(`${n} ${id}`);
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => a[1].localeCompare(b[1]))
    .slice(0, max)
    .map(([id]) => id);
}

export function PersonPick({ value, onChange, label, placeholder }: { value: string; onChange(id: string): void; label: string; placeholder?: string }) {
  const { t } = useI18n();
  const { names, sites } = useStaff();
  const company = useCompany();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const list = useId();
  const hits = useMemo(() => matchPeople(names, q), [names, q]);
  const siteName = (id: string) => company?.sites.find((s) => s.id === sites[id])?.name ?? sites[id] ?? '';
  const pick = (id: string) => {
    onChange(id);
    setQ('');
    setOpen(false);
  };
  if (value)
    return (
      <span className="dk-field">
        <span className="pd-k">{label}</span>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 34 }}>
          <b>{names[value] ?? value}</b>
          <span className="pd-k">
            {value} · {siteName(value)}
          </span>
          <button type="button" className="pd-btn dk-link" onClick={() => onChange('')}>
            {t('d.b7.pick.change')}
          </button>
        </span>
      </span>
    );
  return (
    <label className="dk-field" style={{ position: 'relative' }}>
      <span className="pd-k">{label}</span>
      <input
        className="dk-input"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls={list}
        aria-autocomplete="list"
        value={q}
        placeholder={placeholder}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setAt(0);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setAt((i) => Math.min(i + 1, hits.length - 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setAt((i) => Math.max(i - 1, 0)));
          else if (e.key === 'Enter' && hits[at]) (e.preventDefault(), pick(hits[at]!));
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && q.trim() ? (
        <ul id={list} role="listbox" className="dk-pick">
          {hits.length ? (
            hits.map((id, i) => (
              <li key={id} role="option" aria-selected={i === at} onMouseDown={(e) => (e.preventDefault(), pick(id))}>
                <b>{names[id]}</b> <span className="pd-k">
                  {id} · {siteName(id)}
                </span>
              </li>
            ))
          ) : (
            <li className="pd-k">{t('d.b7.pick.none')}</li>
          )}
        </ul>
      ) : null}
    </label>
  );
}
