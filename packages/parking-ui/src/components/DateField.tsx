/**
 * N0 / U4: date and time fields in dd.mm.yyyy and 24 h on every browser (a native date input
 * shows mm/dd/yyyy and AM/PM on an English browser). Drop-in for `<input type="date">`: same
 * ISO value, and `onChange` gets `{ target: { value } }`, so `(e) => set(e.target.value)` stays.
 */
import { useId, useRef, useState, type CSSProperties } from 'react';
import { formatToday } from '@pareto/parking/format';
import { useI18n } from '../i18n.js';
import { chToIso, isoToCh, toTime, within } from '../dates.js';

export interface FieldChange {
  target: { value: string };
  currentTarget: { value: string };
}
const change = (value: string): FieldChange => ({ target: { value }, currentTarget: { value } });

interface BaseProps {
  /** ISO date ("2026-12-11") or "HH:MM"; '' when empty. */
  value: string | undefined;
  onChange?(e: FieldChange): void;
  min?: string | undefined;
  max?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  name?: string;
  style?: CSSProperties;
  'aria-label'?: string;
}

const PH: Record<string, { date: string; time: string; pick: string }> = {
  fr: { date: 'jj.mm.aaaa', time: 'hh:mm', pick: 'Calendrier' },
  en: { date: 'dd.mm.yyyy', time: 'hh:mm', pick: 'Calendar' },
  de: { date: 'tt.mm.jjjj', time: 'hh:mm', pick: 'Kalender' },
  it: { date: 'gg.mm.aaaa', time: 'hh:mm', pick: 'Calendario' },
};

/** A date typed as 11.12.2026 (or picked in the calendar), kept as "2026-12-11". */
export function DateField({ value, onChange, min, max, required, disabled, className, id, name, style, 'aria-label': ariaLabel }: BaseProps) {
  const { lang } = useI18n();
  const words = PH[lang] ?? PH.fr!;
  const [draft, setDraft] = useState<string | null>(null);
  const native = useRef<HTMLInputElement>(null);
  const autoId = useId();
  const shown = draft ?? isoToCh(value);
  const parsed = draft === null ? (value ?? '') : chToIso(draft, formatToday());
  const invalid = parsed === null || (!!parsed && !within(parsed, min, max)) || (!!required && parsed === '' && draft !== null);
  const emit = (iso: string) => {
    if (iso !== (value ?? '')) onChange?.(change(iso));
  };
  return (
    <span className="pd-datefield" style={style}>
      <input
        id={id ?? autoId}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={className}
        value={shown}
        placeholder={words.date}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        size={10}
        onChange={(e) => {
          setDraft(e.target.value);
          const iso = chToIso(e.target.value, formatToday());
          if (iso !== null) emit(iso);
        }}
        onBlur={() => setDraft(null)}
      />
      <button
        type="button"
        className="pd-datefield-pick"
        aria-label={words.pick}
        title={words.pick}
        disabled={disabled}
        tabIndex={-1}
        onClick={() => {
          const el = native.current;
          if (!el) return;
          try {
            el.showPicker();
          } catch {
            el.focus();
          }
        }}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="2" y="3" width="12" height="11" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M2 6.5h12M5 1.5v3M11 1.5v3" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      <input
        ref={native}
        type="date"
        className="pd-date-native"
        tabIndex={-1}
        aria-hidden="true"
        value={value ?? ''}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => {
          setDraft(null);
          emit(e.target.value);
        }}
      />
    </span>
  );
}

/** A time typed as 9:30, 930 or 09:30, kept as "09:30" (24 h). */
export function TimeField({ value, onChange, min, max, required, disabled, className, id, name, style, 'aria-label': ariaLabel }: BaseProps) {
  const { lang } = useI18n();
  const words = PH[lang] ?? PH.fr!;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value ?? '');
  const parsed = draft === null ? (value ?? '') : toTime(draft);
  const invalid = parsed === null || (!!parsed && !within(parsed, min, max));
  return (
    <input
      id={id}
      name={name}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className={['pd-timefield', className].filter(Boolean).join(' ')}
      style={style}
      value={shown}
      placeholder={words.time}
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      size={5}
      onChange={(e) => {
        setDraft(e.target.value);
        // Emit only full times ("9" alone could still become 9:30).
        const t = /^\d{1,2}$/.test(e.target.value.trim()) ? null : toTime(e.target.value);
        if (t !== null && t !== (value ?? '')) onChange?.(change(t));
      }}
      onBlur={() => {
        const t = draft === null ? null : toTime(draft);
        if (t !== null && t !== (value ?? '')) onChange?.(change(t));
        setDraft(null);
      }}
    />
  );
}

/** A date and a time for a "2026-12-11T09:30" value (drop-in for `datetime-local`). */
export function DateTimeField({ value, onChange, min, max, required, disabled, className, style, 'aria-label': ariaLabel }: BaseProps) {
  const [d = '', t = ''] = (value ?? '').split('T');
  const set = (day: string, time: string) => onChange?.(change(day ? `${day}T${(time || '00:00').slice(0, 5)}` : ''));
  return (
    <span className="pd-datetimefield" style={style}>
      <DateField value={d} min={min?.slice(0, 10)} max={max?.slice(0, 10)} required={required} disabled={disabled} className={className} aria-label={ariaLabel} onChange={(e) => set(e.target.value, t)} />
      <TimeField value={t.slice(0, 5)} required={required} disabled={disabled} className={className} onChange={(e) => set(d, e.target.value)} />
    </span>
  );
}
