/** Times in Plaza: instants are ISO (UTC); OSDM wants local time with its offset; screens show Europe/Zurich. */
export const TZ = 'Europe/Zurich';

/** Offset of Europe/Zurich at an instant, in minutes (60 or 120). */
export function zurichOffsetMinutes(d: Date): number {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  const local = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((local - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

/** `2026-12-19T07:09:00Z` → `2026-12-19T08:09:00+01:00` (OSDM asks for the offset form). */
export function zurichOffset(iso: string): string {
  const d = new Date(iso);
  const off = zurichOffsetMinutes(d);
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${local}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

/** Local date and time in Zurich: { date: 'yyyy-mm-dd', time: 'HH:MM' }. */
export function zurichParts(iso: string): { date: string; time: string } {
  const z = zurichOffset(iso);
  return { date: z.slice(0, 10), time: z.slice(11, 16) };
}

/** A local Zurich date + time → ISO instant. */
export function fromZurich(date: string, time: string): string {
  const guess = new Date(`${date}T${time}:00Z`);
  const off = zurichOffsetMinutes(guess);
  return new Date(guess.getTime() - off * 60000).toISOString();
}
