/** Date and time fields that show dd.mm.yyyy and 24 h whatever the browser's locale. */
import { useEffect, useState } from 'react';
import { day } from '../format';
import type { Lang } from '../i18n';

/** A birth date typed as dd.mm.yyyy; value and onChange are yyyy-mm-dd ('' while incomplete). */
export function DateText({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const show = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
  const [text, setText] = useState(show(value));
  useEffect(() => {
    if (value && show(value) !== text) setText(show(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      inputMode="numeric"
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

/** The booking horizon: today and the next 14 days. */
export function DaySelect({ value, onChange, lang, days = 15 }: { value: string; onChange: (d: string) => void; lang: Lang; days?: number }) {
  const list = Array.from({ length: days }, (_, i) => {
    const d = new Date(Date.now() + i * 86_400_000);
    const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(d);
    return { iso, label: day(`${iso}T12:00:00Z`, lang) };
  });
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {list.map((d) => <option key={d.iso} value={d.iso}>{d.label}</option>)}
    </select>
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

/** Every 5 minutes, 24 h, or the times given (none left: an empty, disabled list). */
export function TimeSelect({ value, onChange, times }: { value: string; onChange: (t: string) => void; times?: string[] }) {
  if (times && !times.length) return <select disabled value=""><option value="">–</option></select>;
  const list = times ? times : Array.from({ length: 288 }, (_, i) => `${String(Math.floor(i / 12)).padStart(2, '0')}:${String((i % 12) * 5).padStart(2, '0')}`);
  const v = list.includes(value) ? value : list.find((t) => mins(t) >= mins(value)) ?? list[0]!;
  return (
    <select value={v} onChange={(e) => onChange(e.target.value)}>
      {list.map((t) => <option key={t} value={t}>{t}</option>)}
    </select>
  );
}
