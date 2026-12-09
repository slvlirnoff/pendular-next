import { useState } from 'react';
import type { CalendarView, CompanySetup } from '@pareto/parking/contract';
import type { Offer } from '@pareto/parking';
import { ApiCallError } from '@pareto/parking/contract';
import { formatChf, href, Show, useHashPath, useI18n, useRoute } from '@pareto/parking-ui';
import { bookingChf, dayCell, quotaLeft, shiftMonth, toggle, weeks, type BookMode } from '../lib/calendar.js';
import { Chip, fmtDay, fmtMonth, useAct } from '../lib/ui.js';

/**
 * E4: release my space on days I don't need it (credit when someone rebooks, take it back until
 * the round runs), or book a day or half day in a car park (free, waitlist, quota left).
 * Address: #/book/<release|book>/<date to start on>.
 */
export function Book() {
  const [, modeIn, dateIn] = useHashPath();
  const clock = useRoute('GET /api/demo/clock', {});
  const me = useRoute('GET /api/me', {});
  const company = useRoute('GET /api/company', {});
  const offers = useRoute('GET /api/offers', {});
  const grants = useRoute('GET /api/me/grants', {});
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
    {done ? <p role="status" className="pd-card me-ok">{done}</p> : null}
    <Show res={clock}>
      {(ck) => (
        <Show res={company}>
          {(co) => (
            <Show res={grants}>
              {(gs) => {
                const today = ck.now.slice(0, 10);
                const permit = gs.find((g) => g.kind === 'permit' && !g.endedOn && g.from <= today && g.to >= today);
                const mode: BookMode = modeIn === 'release' || modeIn === 'book' ? modeIn : permit ? 'release' : 'book';
                const siteId = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee.siteId : undefined;
                const occasional = offers.state === 'ok' ? offers.data.offers.find((o) => o.type === 'occasional') : undefined;
                return <BookBody key={`${mode}-${dateIn ?? ''}`} onDone={setDone} mode={mode} hasPermit={!!permit} permitCarPark={permit?.carParkId} today={today} start={dateIn} co={co} siteId={siteId} occasional={occasional} />;
              }}
            </Show>
          )}
        </Show>
      )}
    </Show>
    </>
  );
}

function BookBody(p: { onDone(text: string | null): void; mode: BookMode; hasPermit: boolean; permitCarPark?: string; today: string; start?: string; co: CompanySetup; siteId?: string; occasional?: Offer }) {
  const { t, lang } = useI18n();
  const [month, setMonth] = useState((p.start ?? p.today).slice(0, 7));
  const bookable = p.co.carParks.filter((c) => (p.occasional?.carParkIds ?? []).includes(c.id) && (!p.siteId || c.siteId === p.siteId));
  const [carParkId, setCarParkId] = useState<string | undefined>(p.mode === 'release' ? p.permitCarPark : (bookable[0]?.id ?? p.permitCarPark));
  const res = useRoute('GET /api/me/calendar', { query: { month, ...(carParkId ? { carParkId } : {}) } });
  const cpName = (id: string) => p.co.carParks.find((c) => c.id === id)?.name ?? id;
  return (
    <>
      <header className="me-head">
        <div>
          <div className="pd-k">{res.state === 'ok' ? cpName(res.data.carParkId) : ''}</div>
          <h1>{t(p.mode === 'release' ? 'm.book.releaseTitle' : 'm.book.bookTitle')}</h1>
        </div>
      </header>
      <div className="me-row" role="group" aria-label={t('m.book.mode')}>
        {p.hasPermit ? (
          <a className="me-chip" aria-pressed={p.mode === 'release'} href={href('book', 'release')}>
            {t('m.book.releaseTitle')}
          </a>
        ) : null}
        <a className="me-chip" aria-pressed={p.mode === 'book'} href={href('book', 'book')}>
          {t('m.book.bookTitle')}
        </a>
      </div>
      {p.mode === 'book' && bookable.length > 1 ? (
        <label className="me-inline">
          <span className="pd-k">{t('m.form.carPark')}</span>
          <select className="pd-select" value={carParkId} onChange={(e) => setCarParkId(e.target.value)}>
            {bookable.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="me-month">
        <button className="pd-btn" aria-label={t('m.book.prev')} onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= p.today.slice(0, 7)}>
          ‹
        </button>
        <b>{fmtMonth(month, lang)}</b>
        <button className="pd-btn" aria-label={t('m.book.next')} onClick={() => setMonth(shiftMonth(month, 1))}>
          ›
        </button>
      </div>
      <Show res={res}>{(c) => <Calendar key={`${c.month}-${c.carParkId}`} onDone={p.onDone} c={c} mode={p.mode} today={p.today} start={p.start} occasional={p.occasional} />}</Show>
    </>
  );
}

type Part = 'full' | 'am' | 'pm';

function Calendar({ c, mode, today, start, occasional, onDone }: { onDone(text: string | null): void; c: CalendarView; mode: BookMode; today: string; start?: string; occasional?: Offer }) {
  const { t, lang } = useI18n();
  const [sel, setSel] = useState<string[]>(() => (start && mode === 'book' && c.days.some((d) => d.date === start && dayCell(d, mode, today, false).pickable && d.mine.state === 'none') ? [start] : []));
  const [part, setPart] = useState<Part>('full');
  const { busy, error, run } = useAct();
  const byDate = new Map(c.days.map((d) => [d.date, d]));
  // A selected day does what its state allows: release my space, take a release back, book, cancel a booking.
  const sets = {
    release: sel.filter((d) => byDate.get(d)?.mine.state === 'mySpace'),
    undo: sel.filter((d) => byDate.get(d)?.mine.state === 'released'),
    book: sel.filter((d) => byDate.get(d)?.mine.state === 'none'),
    cancel: sel.filter((d) => byDate.get(d)?.mine.state === 'booked'),
  };
  const released = c.days.filter((d) => d.mine.state === 'released').length;
  const perDay = occasional?.price?.chf ?? 8;
  const left = quotaLeft(c, sets.book.length);
  let rebooked: string[] = [];
  const save = () =>
    run(async (api) => {
      if (sets.release.length) await api.call('POST /api/me/releases', { body: { dates: sets.release, part: 'full' } });
      // A released day someone already rebooked cannot be taken back: say which, keep the rest.
      const kept: string[] = [];
      for (const d of sets.undo) {
        try {
          await api.call('DELETE /api/me/releases/:id', { params: { id: byDate.get(d)!.mine.releaseId! } });
        } catch (e) {
          if (e instanceof ApiCallError && e.status === 409) kept.push(fmtDay(d, lang));
          else throw e;
        }
      }
      rebooked = kept;
      if (sets.book.length) await api.call('POST /api/me/bookings', { body: { carParkId: c.carParkId, dates: sets.book, part } });
      for (const d of sets.cancel) await api.call('DELETE /api/me/bookings/:id', { params: { id: byDate.get(d)!.mine.bookingId! } });
    }, () => {
      const msg = t(sets.book.length ? 'm.book.savedBook' : 'm.book.saved', { time: occasional?.calendar.runsAt ?? '15:00' });
      onDone(rebooked.length ? `${msg} ${t('m.book.alreadyRebooked', { days: rebooked.join(', ') })}` : msg);
      setSel([]);
    });
  return (
    <>
      <section className="pd-card me-cal">
        <div className="me-cal-grid" role="grid" aria-label={t('m.book.calendar')}>
          {['mon', 'tue', 'wed', 'thu', 'fri'].map((w) => (
            <span key={w} className="pd-k me-cal-wd" role="columnheader">
              {t(`m.wd.${w}`)}
            </span>
          ))}
          {weeks(c.days).flatMap((row, ri) =>
            row.map((d, i) => {
              if (!d) return <span key={`b${ri}-${i}`} />;
              const on = sel.includes(d.date);
              const cell = dayCell(d, mode, today, on);
              const look = on && cell.look !== 'selected' ? 'selected' : cell.look;
              const tag = on && (d.mine.state === 'released' || d.mine.state === 'booked') ? { key: d.mine.state === 'released' ? 'm.cal.takeBack' : 'm.cal.toCancel' } : cell.tag;
              return (
                <button
                  key={d.date}
                  type="button"
                  className={`me-day ${look}${d.date === today ? ' today' : ''}`}
                  disabled={!cell.pickable || busy}
                  aria-pressed={on}
                  aria-label={`${fmtDay(d.date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}, ${t(tag.key, tag.params)}`}
                  onClick={() => {
                    onDone(null);
                    setSel(toggle(sel, d.date));
                  }}
                >
                  <span className="n">{Number(d.date.slice(8))}</span>
                  <span className="tag">{t(tag.key, tag.params)}</span>
                </button>
              );
            }),
          )}
        </div>
      </section>
      <p className="pd-k">{mode === 'release' ? t('m.book.legendRelease', { time: occasional?.calendar.runsAt ?? '15:00' }) : t('m.book.legendBook', { time: occasional?.calendar.runsAt ?? '15:00' })}</p>
      {mode === 'book' ? (
        <div className="me-row" role="group" aria-label={t('m.book.part')}>
          {(['full', 'am', 'pm'] as const).map((x) => (
            <Chip key={x} on={x === part} onClick={() => setPart(x)}>
              {t(`m.part.${x}`)}
            </Chip>
          ))}
        </div>
      ) : null}
      <section className="pd-card me-stack">
        <b>
          {mode === 'release'
            ? t('m.book.releasedCount', { n: released + sets.release.length - sets.undo.length, month: fmtMonth(c.month, lang) })
            : sets.book.length
              ? t('m.book.bookCount', { n: sets.book.length, chf: formatChf(bookingChf(sets.book.length, perDay, part), lang) })
              : t('m.book.pickDays')}
        </b>
        <span className="pd-k">
          {mode === 'release'
            ? t(c.releaseCredit.onlyWhenRebooked ? 'm.book.creditRebooked' : 'm.book.credit', { chf: formatChf(c.releaseCredit.chf, lang) })
            : left == null
              ? t('m.book.noQuota')
              : t('m.book.quota', { left: Math.max(0, left), total: c.quota.perMonth ?? 0 })}
        </span>
        {left != null && left < 0 ? <span className="pd-error">{t('m.book.overQuota')}</span> : null}
        {error ? <span className="pd-error">{error}</span> : null}
        <button className="pd-btn pri" disabled={busy || sel.length === 0 || (left != null && left < 0)} onClick={() => void save()}>
          {t('m.book.save', { n: sel.length })}
        </button>
      </section>
    </>
  );
}
