/** Date and time fields that show dd.mm.yyyy and 24 h whatever the browser's locale: a calendar and an hour/minute picker, no long dropdowns. */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { day } from '../format';
import type { Lang } from '../i18n';

/** A birth date typed as dd.mm.yyyy; value and onChange are yyyy-mm-dd ('' while incomplete). */
export function DateText({ value, onChange, disabled }: { value: string; onChange: (iso: string) => void; disabled?: boolean }) {
  const show = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
  const [text, setText] = useState(show(value));
  useEffect(() => {
    if (value && show(value) !== text) setText(show(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      inputMode="numeric"
      disabled={disabled}
      placeholder="dd.mm.yyyy"
      value={text}
      onChange={(e) => {
        const v = e.target.value;
        setText(v);
        const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v.trim());
        if (!m) return onChange('');
        const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
        const d = new Date(`${iso}T00:00:00Z`);
        onChange(!Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) && d.getTime() < Date.now() ? iso : '');
      }}
    />
  );
}

const LOC: Record<Lang, string> = { en: 'en-GB', de: 'de-CH', fr: 'fr-CH', it: 'it-CH' };
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000));
/** Today in Zurich, yyyy-mm-dd. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());

/** Closes a popover on a click outside it or on Escape. */
function usePopover(): [boolean, (o: boolean) => void, RefObject<HTMLDivElement>] {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', click);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', click);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return [open, setOpen, ref];
}

/** A month calendar, Monday first; days outside min..max are greyed out. `range` days from value are highlighted (a pass's validity). */
export function Calendar({ value, onChange, lang, min, max, range = 1, labels }: { value: string; onChange: (d: string) => void; lang: Lang; min: string; max: string; range?: number; labels?: { prev: string; next: string } }) {
  const [month, setMonth] = useState(value.slice(0, 7));
  useEffect(() => setMonth(value.slice(0, 7)), [value]);
  const first = `${month}-01`;
  const lead = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
  const inMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const cells = [...Array.from({ length: lead }, () => ''), ...Array.from({ length: inMonth }, (_, i) => addDays(first, i))];
  const shift = (n: number) => setMonth(iso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1))).slice(0, 7));
  const title = new Intl.DateTimeFormat(LOC[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${first}T12:00:00Z`));
  // 2024-01-01 is a Monday.
  const wd = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(LOC[lang], { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i))));
  const end = addDays(value, range - 1);
  const t0 = today();
  return (
    <div className="cal">
      <div className="cal-head">
        <button type="button" aria-label={labels?.prev} disabled={first <= min} onClick={() => shift(-1)}>‹</button>
        <b>{title}</b>
        <button type="button" aria-label={labels?.next} disabled={addDays(first, inMonth) > max} onClick={() => shift(1)}>›</button>
      </div>
      <div className="cal-grid">
        {wd.map((w, i) => <span key={i} className="cal-wd">{w}</span>)}
        {cells.map((d, i) =>
          d ? (
            <button
              key={d}
              type="button"
              disabled={d < min || d > max}
              aria-pressed={d === value}
              className={[d > value && d <= end ? 'in' : '', d === t0 ? 'today' : ''].join(' ')}
              onClick={() => onChange(d)}
            >
              {Number(d.slice(8))}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  );
}

/** A date field that opens a calendar; shows "Wed 17 Dec". From today to `days` days ahead. */
export function DateField({ value, onChange, lang, days = 15, label, labels }: { value: string; onChange: (d: string) => void; lang: Lang; days?: number; label: string; labels?: { prev: string; next: string } }) {
  const [open, setOpen, ref] = usePopover();
  const min = today();
  return (
    <div className="field pop" ref={ref}>
      <span>{label}</span>
      <button type="button" className="pick" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{day(`${value}T12:00:00Z`, lang)}</span><span aria-hidden="true" className="subtle">▾</span>
      </button>
      {open && (
        <div className="popover">
          <Calendar value={value} lang={lang} labels={labels} min={min} max={addDays(min, days - 1)} onChange={(d) => { onChange(d); setOpen(false); }} />
        </div>
      )}
    </div>
  );
}

type Hours = { open: string; close: string; lateClose?: string; lateDays?: number[] };
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * The pick-up times a zone offers on a day: from opening to midnight, and after midnight until the night's close
 * (that belongs to the evening before: a Saturday 01:30 is Friday night). Not before `earliest` (today: now + notice).
 */
export function serviceTimes(date: string, hours?: Hours, earliest?: string): string[] {
  const all = Array.from({ length: 288 }, (_, i) => `${String(Math.floor(i / 12)).padStart(2, '0')}:${String((i % 12) * 5).padStart(2, '0')}`);
  const eve = new Date(`${date}T12:00:00Z`).getUTCDay() || 7; // 1 = Monday … 7 = Sunday
  const before = eve === 1 ? 7 : eve - 1;
  const night = hours ? mins(hours.lateDays?.includes(before % 7) && hours.lateClose ? hours.lateClose : hours.close) : 0;
  const open = (t: string) => !hours || mins(t) >= mins(hours.open) || (mins(hours.close) < mins(hours.open) && mins(t) < night);
  return all.filter((t) => open(t) && (!earliest || mins(t) >= mins(earliest)));
}

/** A time field that opens hours, then minutes (5-minute steps); only the times given can be picked. */
export function TimeField({ value, onChange, times, label }: { value: string; onChange: (t: string) => void; times: string[]; label: string }) {
  const [open, setOpen, ref] = usePopover();
  const v = times.includes(value) ? value : times.find((t) => mins(t) >= mins(value)) ?? times[0] ?? '';
  const [hour, setHour] = useState(v.slice(0, 2));
  useEffect(() => setHour(v.slice(0, 2)), [v, open]);
  const hours = [...new Set(times.map((t) => t.slice(0, 2)))];
  const minutes = times.filter((t) => t.startsWith(`${hour}:`));
  return (
    <div className="field pop" ref={ref}>
      <span>{label}</span>
      <button type="button" className="pick" disabled={!times.length} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tab">{times.length ? v : '–'}</span><span aria-hidden="true" className="subtle">▾</span>
      </button>
      {open && (
        <div className="popover times">
          <div className="tgrid h">
            {hours.map((h) => <button key={h} type="button" aria-pressed={h === hour} onClick={() => setHour(h)}>{h}</button>)}
          </div>
          <div className="tgrid m">
            {minutes.map((t) => <button key={t} type="button" aria-pressed={t === v} onClick={() => { onChange(t); setOpen(false); }}>:{t.slice(3)}</button>)}
          </div>
        </div>
      )}
    </div>
  );
}
