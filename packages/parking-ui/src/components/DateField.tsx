/**
 * N0 / U4: date and time fields in dd.mm.yyyy and 24 h on every browser (a native date input
 * shows mm/dd/yyyy and AM/PM on an English browser). Drop-in for `<input type="date">`: same
 * ISO value, and `onChange` gets `{ target: { value } }`, so `(e) => set(e.target.value)` stays.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type RefObject } from 'react';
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

const PH: Record<string, { date: string; time: string; pick: string; badDate: string; badTime: string; range: string }> = {
  fr: { date: 'jj.mm.aaaa', time: 'hh:mm', pick: 'Calendrier', badDate: 'Date au format jj.mm.aaaa', badTime: 'Heure au format hh:mm', range: 'Date hors de la plage permise' },
  en: { date: 'dd.mm.yyyy', time: 'hh:mm', pick: 'Calendar', badDate: 'Date as dd.mm.yyyy', badTime: 'Time as hh:mm', range: 'Date outside the allowed range' },
  de: { date: 'tt.mm.jjjj', time: 'hh:mm', pick: 'Kalender', badDate: 'Datum als tt.mm.jjjj', badTime: 'Zeit als hh:mm', range: 'Datum ausserhalb des erlaubten Bereichs' },
  it: { date: 'gg.mm.aaaa', time: 'hh:mm', pick: 'Calendario', badDate: 'Data nel formato gg.mm.aaaa', badTime: 'Ora nel formato hh:mm', range: 'Data fuori dall’intervallo permesso' },
};

/** A full date while typing: a 4-digit year or ISO. Short forms (11.12., 11.12.26) count on leaving the field. */
const FULL_DATE = /^\s*(\d{1,2}[./\-\s]\d{1,2}[./\-\s]\d{4}|\d{4}-\d{1,2}-\d{1,2})\s*$/;
/** A full time while typing: 09:30, 9h30, 0930. */
const FULL_TIME = /^\s*(\d{1,2}[:h.]\d{2}|\d{4})\s*$/;

/** Marks the text box invalid (so a form cannot be sent with the last good value) with a sentence. */
function useValidity(el: RefObject<HTMLInputElement>, message: string) {
  useEffect(() => {
    el.current?.setCustomValidity?.(message);
  }, [el, message]);
}

/** Every text box of these fields has the shared field look (layout review L5: no browser default). */
const fieldClass = (c?: string) => (c ? `pd-input ${c}` : 'pd-input');

/** A date typed as 11.12.2026 (or picked in the calendar), kept as "2026-12-11". */
export function DateField({ value, onChange, min, max, required, disabled, className, id, name, style, 'aria-label': ariaLabel }: BaseProps) {
  const { lang } = useI18n();
  const words = PH[lang] ?? PH.fr!;
  const [draft, setDraft] = useState<string | null>(null);
  const native = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLInputElement>(null);
  const autoId = useId();
  const shown = draft ?? isoToCh(value);
  const parsed = draft === null ? (value ?? '') : chToIso(draft, formatToday());
  const bad = parsed === null;
  const outside = !!parsed && !within(parsed, min, max);
  useValidity(text, bad ? words.badDate : outside ? words.range : '');
  const emit = (iso: string) => {
    if (iso !== (value ?? '')) onChange?.(change(iso));
  };
  return (
    <span className="pd-datefield" style={style}>
      <input
        ref={text}
        id={id ?? autoId}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={fieldClass(className)}
        value={shown}
        placeholder={words.date}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={bad || outside || undefined}
        title={bad ? words.badDate : undefined}
        size={10}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          // Only a whole date while typing, so "11.12.20" on the way to 2026 is never sent.
          if (!v.trim()) emit('');
          else if (FULL_DATE.test(v)) {
            const iso = chToIso(v, formatToday());
            if (iso !== null) emit(iso);
          }
        }}
        onBlur={() => {
          if (draft === null) return;
          const iso = chToIso(draft, formatToday());
          if (iso === null) return; // keep the text, marked invalid
          emit(iso);
          setDraft(null);
        }}
      />
      <button
        type="button"
        className="pd-datefield-pick"
        aria-label={words.pick}
        title={words.pick}
        disabled={disabled}
        onClick={() => {
          const el = native.current;
          try {
            if (!el?.showPicker) throw new Error('no picker');
            el.showPicker();
          } catch {
            text.current?.focus();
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
        name={name}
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
  const text = useRef<HTMLInputElement>(null);
  const shown = draft ?? (value ?? '');
  const parsed = draft === null ? (value ?? '') : toTime(draft);
  const bad = parsed === null;
  const outside = !!parsed && !within(parsed, min, max);
  useValidity(text, bad ? words.badTime : outside ? words.range : '');
  const emit = (t: string) => {
    if (t !== (value ?? '')) onChange?.(change(t));
  };
  return (
    <input
      ref={text}
      id={id}
      name={name}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className={['pd-input', 'pd-timefield', className].filter(Boolean).join(' ')}
      style={style}
      value={shown}
      placeholder={words.time}
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={bad || outside || undefined}
      title={bad ? words.badTime : undefined}
      size={5}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        // Only a whole time while typing ("130" on the way to 1300 is not 01:30).
        if (!v.trim()) emit('');
        else if (FULL_TIME.test(v)) {
          const t = toTime(v);
          if (t !== null) emit(t);
        }
      }}
      onBlur={() => {
        if (draft === null) return;
        const t = toTime(draft);
        if (t === null) return;
        emit(t);
        setDraft(null);
      }}
    />
  );
}

/** A date and a time for a "2026-12-11T09:30" value (drop-in for `datetime-local`): sent when both are filled, '' otherwise. */
export function DateTimeField({ value, onChange, min, max, required, disabled, className, id, name, style, 'aria-label': ariaLabel }: BaseProps) {
  const [vd = '', vt = ''] = (value ?? '').split('T');
  // Each half is kept while the other is empty, so clearing the date does not lose the time.
  const [parts, setParts] = useState({ d: vd, t: vt.slice(0, 5) });
  const d = vd || (value ? '' : parts.d);
  const t = vt.slice(0, 5) || (value ? '' : parts.t);
  const set = (day: string, time: string) => {
    setParts({ d: day, t: time });
    onChange?.(change(day && time ? `${day}T${time}` : ''));
  };
  return (
    <span className="pd-datetimefield" style={style}>
      <DateField id={id} value={d} min={min?.slice(0, 10)} max={max?.slice(0, 10)} required={required} disabled={disabled} className={className} aria-label={ariaLabel} onChange={(e) => set(e.target.value, t)} />
      <TimeField value={t} required={required} disabled={disabled} className={className} onChange={(e) => set(d, e.target.value)} />
      {name ? <input type="hidden" name={name} value={value ?? ''} /> : null}
    </span>
  );
}
