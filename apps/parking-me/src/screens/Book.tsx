import { useState } from 'react';
import type { CalendarView, CompanySetup } from '@pareto/parking/contract';
import type { Offer } from '@pareto/parking';
import { ApiCallError, overQuotaPolicy } from '@pareto/parking/contract';
import { formatChf, href, Show, spaceLabel, useHashPath, useI18n, useRoute } from '@pareto/parking-ui';
import type { Booking } from '@pareto/parking';
import { bookingChf, CANCELLABLE, dayCell, groupSelection, quotaLeft, saveLabel, shiftMonth, toggle, weeks, type BookMode } from '../lib/calendar.js';
import { dayBefore } from '../lib/status.js';
import { Chip, fmtDay, fmtMonth, sayDay, useAct } from '../lib/ui.js';

/**
 * E4: release my space on days I don't need it (credit per released day, take it back until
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
    <Show res={clock}>
      {(ck) => (
        <Show res={company}>
          {(co) => (
            <Show res={grants}>
              {(gs) => {
                const today = ck.now.slice(0, 10);
                const permit = gs.find((g) => g.kind === 'permit' && g.from <= today && (g.endedOn ?? g.to) >= today);
                const mode: BookMode = modeIn === 'release' || modeIn === 'book' ? modeIn : permit ? 'release' : 'book';
                const siteId = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee.siteId : undefined;
                const occasional = offers.state === 'ok' ? offers.data.offers.find((o) => o.type === 'occasional') : undefined;
                return <BookBody key={`${mode}-${dateIn ?? ''}`} done={done} onDone={setDone} mode={mode} hasPermit={!!permit} permitCarPark={permit?.carParkId} today={today} start={dateIn} co={co} siteId={siteId} occasional={occasional} />;
              }}
            </Show>
          )}
        </Show>
      )}
    </Show>
    </>
  );
}

function BookBody(p: { done: string | null; onDone(text: string | null): void; mode: BookMode; hasPermit: boolean; permitCarPark?: string; today: string; start?: string; co: CompanySetup; siteId?: string; occasional?: Offer }) {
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
      {/* Below the calendar, where the Save button was: what the save did (A4-02, A4-08). */}
      {p.done ? (
        <p role="status" className="pd-card me-ok">
          {p.done}
        </p>
      ) : null}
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
  const sets = groupSelection(sel, byDate, mode);
  const released = c.days.filter((d) => d.mine.state === 'released').length;
  const perDay = occasional?.price?.chf ?? 8;
  // A cancelled booking frees its day of the quota for a new one in the same save.
  // Only a granted day counts against the quota; cancelling an asked day frees nothing (T4).
  const left = quotaLeft(c, sets.book.length - sets.cancel.filter((d) => byDate.get(d)?.mine.state === 'booked').length);
  // R1: days over the quota follow the offer's policy. Desk approval (default): the button stays on and the extra days go to the desk.
  const over = left != null && left < 0 ? Math.min(-left, sets.book.length) : 0;
  const within = sets.book.length - over;
  const strict = over > 0 && (c.quotaStatus?.overQuota ?? overQuotaPolicy(occasional)) === 'strict';
  const [confirming, setConfirming] = useState(false);
  const time = occasional?.calendar.runsAt ?? '15:00';
  const days = (ds: string[]) => ds.map((d) => sayDay(d, lang)).join(', ');
  const save = () => {
    // Cancelling asks first (A4-08).
    if (sets.cancel.length && !confirming) return setConfirming(true);
    let rebooked: string[] = [];
    let booked: Booking[] = [];
    return run(
      async (api) => {
        if (sets.release.length) await api.call('POST /api/me/releases', { body: { dates: sets.release, part: 'full' } });
        // A released day someone already rebooked cannot be taken back: say which, keep the rest.
        const kept: string[] = [];
        for (const d of sets.undo) {
          try {
            await api.call('DELETE /api/me/releases/:id', { params: { id: byDate.get(d)!.mine.releaseId! } });
          } catch (e) {
            if (e instanceof ApiCallError && e.status === 409) kept.push(d);
            else throw e;
          }
        }
        rebooked = kept;
        for (const d of sets.cancel) {
          const m = byDate.get(d)!.mine;
          if (m.bookingId) await api.call('DELETE /api/me/bookings/:id', { params: { id: m.bookingId } });
          else if (m.requestId) await api.call('POST /api/me/requests/:id/cancel', { params: { id: m.requestId } });
        }
        if (sets.book.length) booked = await api.call('POST /api/me/bookings', { body: { carParkId: c.carParkId, dates: sets.book, part } });
      },
      () => {
        const out: string[] = [];
        const undone = sets.undo.filter((d) => !rebooked.includes(d));
        if (sets.release.length) out.push(t(c.releaseCredit.onlyWhenRebooked ? 'm.book.doneReleasedIfRebooked' : 'm.book.doneReleased', { days: days(sets.release), chf: formatChf(c.releaseCredit.chf, lang) }));
        if (undone.length) out.push(t('m.book.doneUndo', { days: days(undone) }));
        if (rebooked.length) out.push(t('m.book.alreadyRebooked', { days: days(rebooked) }));
        if (sets.cancel.length) out.push(t('m.book.doneCancelled', { days: days(sets.cancel) }));
        const by = (st: Booking['status']) => booked.filter((b) => b.status === st);
        if (by('granted').length) out.push(t('m.book.doneBooked', { days: by('granted').map((b) => `${sayDay(b.date, lang)}${b.space ? ` (${t('m.book.spaceN', { space: spaceLabel(b.space, lang) })})` : ''}`).join(', ') }));
        // Asked days wait for the daily round; days over the quota (no round) wait for the desk.
        const toDesk = by('requested').filter((b) => !b.roundId && b.requestId);
        const toRound = by('requested').filter((b) => !toDesk.includes(b));
        if (toRound.length) out.push(t('m.book.doneAsked', { days: days(toRound.map((b) => b.date)), time, d0: sayDay(dayBefore(toRound[0]!.date), lang) }));
        if (toDesk.length) out.push(t('m.book.doneDesk', { days: days(toDesk.map((b) => b.date)) }));
        if (by('waitlisted').length) out.push(t('m.book.doneWaitlisted', { days: days(by('waitlisted').map((b) => b.date)) }));
        onDone(out.join(' ') || t('m.book.saved'));
        setConfirming(false);
        setSel([]);
      },
    );
  };
  const label = saveLabel(sets);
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
              const tag = on && mode === 'release' && d.mine.state === 'released' ? { key: 'm.cal.takeBack' } : on && mode === 'book' && CANCELLABLE.has(d.mine.state) ? { key: 'm.cal.toCancel' } : on && mode === 'book' ? { key: 'm.cal.toBook' } : cell.tag;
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
                    setConfirming(false);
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
      <p className="pd-k">
        {mode === 'release'
          ? t('m.book.legendRelease', { time })
          : `${t('m.book.legendBook', { time })} ${t('m.book.priceLine', { chf: formatChf(perDay, lang), half: formatChf(perDay / 2, lang) })}`}
      </p>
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
            ? t(released + sets.release.length - sets.undo.length === 1 ? 'm.book.releasedCount1' : 'm.book.releasedCount', { n: released + sets.release.length - sets.undo.length, month: fmtMonth(c.month, lang) })
            : sets.book.length
              ? t(sets.book.length === 1 ? 'm.book.bookCount1' : 'm.book.bookCount', { n: sets.book.length, chf: formatChf(bookingChf(sets.book.length, perDay, part), lang) })
              : t('m.book.pickDays')}
        </b>
        <span className="pd-k">
          {mode === 'release'
            ? t(c.releaseCredit.onlyWhenRebooked ? 'm.book.creditRebooked' : 'm.book.credit', { chf: formatChf(c.releaseCredit.chf, lang) })
            : left == null
              ? t('m.book.noQuota')
              : t('m.book.quota', { left: Math.max(0, left), total: c.quota.perMonth ?? 0 })}
        </span>
        {strict ? (
          <span className="pd-error">{t('m.book.overQuotaStrict', { total: c.quota.perMonth ?? 0 })}</span>
        ) : over > 0 ? (
          <span className="pd-k" role="note">
            {within > 0 ? t('m.book.splitDesk', { within, over }) : t('m.book.allDesk', { total: c.quota.perMonth ?? 0 })}
          </span>
        ) : null}
        {error ? <span className="pd-error">{error}</span> : null}
        {confirming ? (
          <div className="me-confirm" role="alertdialog" aria-label={t('m.rq.confirmTitle')}>
            <span>{t(sets.cancel.length === 1 ? 'm.book.confirmCancel1' : 'm.book.confirmCancel', { days: days(sets.cancel) })}</span>
            <div className="me-row">
              <button className="pd-btn danger" disabled={busy} onClick={() => void save()}>
                {t('m.rq.yesCancelBooking')}
              </button>
              <button className="pd-btn" disabled={busy} onClick={() => setConfirming(false)}>
                {t('m.rq.keep')}
              </button>
            </div>
          </div>
        ) : (
          <button className="pd-btn pri" disabled={busy || sel.length === 0 || strict} onClick={() => void save()}>
            {label.key.startsWith('m.book.saveBook') && over > 0 && within === 0 ? t(over === 1 ? 'm.book.askDesk1' : 'm.book.askDesk', { n: over }) : t(label.key, { n: label.n })}
          </button>
        )}
      </section>
    </>
  );
}
