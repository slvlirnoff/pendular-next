import { useEffect, useRef, useState } from 'react';
import type { BookableSlot, CalendarDay, CalendarView, CompanySetup } from '@pareto/parking/contract';
import type { Offer } from '@pareto/parking';
import { ApiCallError, overQuotaPolicy } from '@pareto/parking/contract';
import { formatChf, Show, spaceLabel, Tabs, useI18n, useRoute } from '@pareto/parking-ui';
import { to, useScreenPath } from '../lib/nav.js';
import type { Booking } from '@pareto/parking';
import { bookingChf, CANCELLABLE, dayCell, dayParts, groupSelection, quotaLeft, saveLabel, shiftMonth, toggle, weeks, weightOfDay, type BookMode } from '../lib/calendar.js';
import { dayBefore } from '../lib/status.js';
import { Chip, fmtDay, fmtMonth, sayDay, useAct } from '../lib/ui.js';
import { QuotaIncreaseAsk } from './QuotaIncrease.js';

/**
 * E4: release my space on days I don't need it (credit per released day, take it back until
 * the round runs), or book a day or half day in a car park (free, waitlist, quota left).
 * Address: #/book/<release|book>/<date to start on>.
 */
export function Book() {
  const [, modeIn, dateIn] = useScreenPath();
  const clock = useRoute('GET /api/demo/clock', {});
  const me = useRoute('GET /api/me', {});
  const company = useRoute('GET /api/company', {});
  const offers = useRoute('GET /api/offers', {});
  const grants = useRoute('GET /api/me/grants', {});
  const vehicles = useRoute('GET /api/me/vehicles', {});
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
                const permit = gs.find((g) => (g.kind === 'permit' || (g.kind === 'carpoolPermit' && g.crewRole !== 'passenger')) && g.from <= today && (g.endedOn ?? g.to) >= today);
                const mode: BookMode = modeIn === 'release' || modeIn === 'book' ? modeIn : permit ? 'release' : 'book';
                const siteId = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee.siteId : undefined;
                const occasional = offers.state === 'ok' ? offers.data.offers.find((o) => o.type === 'occasional') : undefined;
                // B3 (Y1): people who declared a motorbike book its day ticket here too.
                const moto = offers.state === 'ok' && vehicles.state === 'ok' && vehicles.data.some((v) => v.kind === 'motorbike') ? offers.data.offers.find((o) => o.type === 'motorbike' && o.active) : undefined;
                // R1 (T-21): a joiner's calendar opens on their first day.
                const firstDay = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee.employment?.from : undefined;
                // R4 (E-17): #today/days/book/motorbike opens the motorbike days.
                const motoIn = dateIn === 'motorbike' && !!moto;
                const dateAt = dateIn === 'motorbike' ? undefined : dateIn;
                const start = dateAt ?? (firstDay && firstDay > today ? firstDay : undefined);
                return <BookBody key={`${mode}-${dateIn ?? ''}`} done={done} onDone={setDone} mode={mode} hasPermit={!!permit} permitCarPark={permit?.carParkId} today={today} start={start} co={co} siteId={siteId} occasional={occasional} moto={moto} motoFirst={motoIn} />;
              }}
            </Show>
          )}
        </Show>
      )}
    </Show>
    </>
  );
}

function BookBody(p: { done: string | null; onDone(text: string | null): void; mode: BookMode; hasPermit: boolean; permitCarPark?: string; today: string; start?: string; co: CompanySetup; siteId?: string; occasional?: Offer; moto?: Offer; motoFirst?: boolean }) {
  const { t, lang } = useI18n();
  const [month, setMonth] = useState((p.start ?? p.today).slice(0, 7));
  const [vehicle, setVehicle] = useState<'car' | 'motorbike'>(p.motoFirst ? 'motorbike' : 'car');
  const siteOf = (id?: string) => p.co.carParks.find((c) => c.id === id)?.siteId;
  // B3 (QW2): a permit holder may also book a day at another site's car parks (it releases their own space that day).
  const homeSite = siteOf(p.permitCarPark) ?? p.siteId;
  const occasionalParks = p.co.carParks.filter((c) => (p.occasional?.carParkIds ?? []).includes(c.id) && (!homeSite || c.siteId === homeSite || p.hasPermit));
  const bookable = vehicle === 'motorbike' ? p.co.carParks.filter((c) => (p.moto?.carParkIds ?? []).includes(c.id)) : occasionalParks;
  const [carParkId, setCarParkId] = useState<string | undefined>(p.mode === 'release' ? p.permitCarPark : (bookable.find((c) => c.siteId === homeSite)?.id ?? bookable[0]?.id ?? p.permitCarPark));
  const cpFor = vehicle === 'motorbike' ? (bookable.some((c) => c.id === carParkId) ? carParkId : bookable[0]?.id) : carParkId;
  const res = useRoute('GET /api/me/calendar', { query: { month, ...(cpFor ? { carParkId: cpFor } : {}), ...(vehicle === 'motorbike' ? { vehicle } : {}) } });
  const cpName = (id: string) => p.co.carParks.find((c) => c.id === id)?.name ?? id;
  const siteName = (id: string) => p.co.sites?.find((x) => x.id === siteOf(id))?.name;
  return (
    <>
      {/* N10: one control for what a tap does; a permit holder releases, anyone can book. */}
      {p.hasPermit ? (
        <Tabs
          label={t('m.book.mode')}
          value={p.mode}
          stretch
          items={[
            { id: 'release', label: t('m.book.releaseTitle'), href: to.days('release') },
            { id: 'book', label: t('m.book.bookTitle'), href: to.days('book') },
          ]}
        />
      ) : null}
      {p.mode === 'book' && p.moto ? (
        <div className="me-row" role="group" aria-label={t('m.b3.vehicle')}>
          <Chip on={vehicle === 'car'} onClick={() => setVehicle('car')}>{t('m.b3.car')}</Chip>
          <Chip on={vehicle === 'motorbike'} onClick={() => setVehicle('motorbike')}>{t('m.b3.motorbike')}</Chip>
        </div>
      ) : null}
      {p.mode === 'release' || bookable.length <= 1 ? <span className="pd-k">{res.state === 'ok' ? cpName(res.data.carParkId) : ''}</span> : null}
      {p.mode === 'book' && bookable.length > 1 ? (
        <label className="me-inline">
          <span className="pd-k">{t('m.form.carPark')}</span>
          <select className="pd-select" value={cpFor} onChange={(e) => setCarParkId(e.target.value)}>
            {bookable.map((c) => (
              <option key={c.id} value={c.id}>
                {c.siteId !== homeSite && siteName(c.id) ? t('m.b3.otherSiteOption', { name: c.name, site: siteName(c.id)! }) : c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {p.mode === 'book' && res.state === 'ok' && res.data.otherSite ? (
        <p className="pd-card me-warn" role="note">
          {t(res.data.releaseCredit.onlyWhenRebooked ? 'm.b3.otherSiteNoteRebooked' : 'm.b3.otherSiteNote', { home: cpName(res.data.otherSite.permitCarParkId), chf: formatChf(res.data.releaseCredit.chf, lang) })}
        </p>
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
      <Show res={res}>{(c) => <Calendar key={`${c.month}-${c.carParkId}-${c.vehicle ?? 'car'}`} onDone={p.onDone} c={c} mode={p.mode} today={p.today} start={p.start} occasional={c.vehicle === 'motorbike' ? p.moto : p.occasional} cpName={cpName} />}</Show>
      {/* Below the calendar, where the Save button was: what the save did (A4-02, A4-08). */}
      {p.done ? <Done text={p.done} /> : null}
    </>
  );
}

/** What the save did, scrolled into view above the phone's tab bar (B3, run 4 E-02). */
function Done({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // R4: braces, so the effect returns nothing (Chromium's scrollIntoView now returns a promise, which React took for a cleanup and crashed on).
  useEffect(() => {
    void ref.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [text]);
  return (
    <p role="status" className="pd-card me-ok" ref={ref}>
      {text}
    </p>
  );
}

/** The slots to offer (T6): the API's, else (an older API) full, morning and afternoon at the offer's day price. */
function slotsOf(c: CalendarView, perDay: number, t: (k: string) => string): BookableSlot[] {
  if (c.slots?.length) return c.slots;
  const L = (k: string) => ({ fr: t(k), en: t(k), de: t(k), it: t(k) });
  return [
    { id: 'full', label: L('m.part.full'), from: '07:00', to: '19:00', weight: 1, chf: perDay },
    { id: 'am', label: L('m.part.am'), from: '07:00', to: '13:00', weight: 0.5, chf: perDay / 2 },
    { id: 'pm', label: L('m.part.pm'), from: '13:00', to: '19:00', weight: 0.5, chf: perDay / 2 },
  ];
}

/** A day as the chosen slot sees it: spaces left for that slot (T6). */
function forSlot(d: CalendarDay, slotId: string): CalendarDay {
  const n = d.book.leftBySlot?.[slotId];
  if (n === undefined || (d.book.state !== 'free' && d.book.state !== 'waitlist')) return d;
  return { ...d, book: { ...d.book, left: n, state: n > 0 ? 'free' : 'waitlist' } };
}

function Calendar({ c, mode, today, start, occasional, onDone, cpName }: { onDone(text: string | null): void; c: CalendarView; mode: BookMode; today: string; start?: string; occasional?: Offer; cpName(id: string): string }) {
  const { t, lang, l } = useI18n();
  const away = mode === 'book' && !!c.otherSite;
  const moto = c.vehicle === 'motorbike';
  // B3 (QW11): a space with a charger first (EV or PHEV drivers); accessible spaces shown to those who need them.
  const [charger, setCharger] = useState(false);
  const [accessible, setAccessible] = useState(false);
  const [sel, setSel] = useState<string[]>(() => (start && mode === 'book' && c.days.some((d) => d.date === start && dayCell(d, mode, today, false, away).pickable && d.mine.state === 'none') ? [start] : []));
  const { busy, error, run } = useAct();
  const perDay = occasional?.price?.chf ?? 8;
  // T6: the company's slots this person can book here (their shift first), and what a holder may release.
  const slots = slotsOf(c, perDay, t);
  const releaseSlots = c.release?.partial ? c.release.releaseSlots : [];
  const [slotId, setSlotId] = useState<string>(() => slots[0]?.id ?? 'full');
  const [releaseId, setReleaseId] = useState<string>(() => releaseSlots[0]?.id ?? 'full');
  const slot = slots.find((x) => x.id === slotId) ?? slots[0]!;
  const relSlot = releaseSlots.find((x) => x.id === releaseId);
  const relSlotWeight = relSlot?.weight ?? 1;
  const days0 = mode === 'book' ? c.days.map((d) => forSlot(d, slot.id)) : c.days;
  const byDate = new Map(days0.map((d) => [d.date, d]));
  // A selected day does what its state allows: release my space, take a release back, book, cancel a booking.
  const sets = groupSelection(sel, byDate, mode, away);
  // B3 (Y6): released days counted by their slot's weight: "4 days and 1 half day".
  const releasedNow = [...c.days.filter((d) => d.mine.state === 'released' && !sets.undo.includes(d.date)).map((d) => ({ weight: weightOfDay(d), ...(d.mine.slotId ? { slotId: d.mine.slotId } : {}) })), ...sets.release.map(() => ({ weight: relSlotWeight, ...(relSlot ? { slotId: relSlot.id } : {}) }))];
  // A cancelled booking frees its day of the quota for a new one in the same save.
  // T6: a slot counts its weight against the quota (a half day 0.5).
  // B3 (Y6): each day counts its slot's weight; a day asked for the round counts too (the API's quota does), so cancelling it frees it.
  // R4 (T-05): days at another site do not count against the monthly days.
  const left = quotaLeft(c, (away ? 0 : sets.book.length * slot.weight) - sets.cancel.filter((d) => ['booked', 'requested'].includes(byDate.get(d)?.mine.state ?? '')).reduce((a, d) => a + weightOfDay(byDate.get(d)!), 0));
  // R1: days over the quota follow the offer's policy. Desk approval (default): the button stays on and the extra days go to the desk.
  const over = left != null && left < 0 ? Math.min(Math.ceil(-left / (slot.weight || 1)), sets.book.length) : 0;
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
    let motoSaid = '';
    return run(
      async (api) => {
        if (sets.release.length) await api.call('POST /api/me/releases', { body: { dates: sets.release, ...(relSlot ? { slotId: relSlot.id } : {}) } });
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
        // B3 (Y1): motorbike days are the motorbike day ticket (its plate is the declared motorbike).
        if (sets.book.length && moto && occasional) {
          const r = await api.call('POST /api/me/requests', { body: { offerId: occasional.id, dates: sets.book, carParkId: c.carParkId, declared: {} } });
          booked = r.status === 'granted' ? sets.book.map((date) => ({ id: `${r.id}-${date}`, employeeId: r.employeeId, carParkId: c.carParkId, date, part: 'full', status: 'granted', createdAt: r.createdAt })) : [];
          if (r.status !== 'granted') motoSaid = l(r.decision?.sentence) || t('m.book.saved');
        } else if (sets.book.length) booked = await api.call('POST /api/me/bookings', { body: { carParkId: c.carParkId, dates: sets.book, slotId: slot.id, ...(charger ? { wishes: { ev: true } } : {}) } });
      },
      () => {
        const out: string[] = [];
        const undone = sets.undo.filter((d) => !rebooked.includes(d));
        if (sets.release.length) {
          // R4 (E-03): one slot says which ("CHF 2 back for this afternoon"); one day says no "per day".
          const rb = c.releaseCredit.onlyWhenRebooked ? 'IfRebooked' : '';
          const one = sets.release.length === 1;
          const p0 = { days: days(sets.release), chf: formatChf(credit, lang) };
          if (relSlot && relSlotWeight !== 1) out.push(t(`m.r4.doneSlot${one ? '1' : ''}${rb}`, { ...p0, slot: lang === 'de' ? l(relSlot.label) : l(relSlot.label).toLowerCase() }));
          else out.push(one ? t(`m.r4.doneReleased1${rb}`, p0) : t(c.releaseCredit.onlyWhenRebooked ? 'm.book.doneReleasedIfRebooked' : 'm.book.doneReleased', p0));
        }
        if (motoSaid) out.push(motoSaid);
        if (undone.length) out.push(t('m.book.doneUndo', { days: days(undone) }));
        if (rebooked.length) out.push(t('m.book.alreadyRebooked', { days: days(rebooked) }));
        if (sets.cancel.length) out.push(t('m.book.doneCancelled', { days: days(sets.cancel) }));
        const by = (st: Booking['status']) => booked.filter((b) => b.status === st);
        if (by('granted').length) out.push(t('m.book.doneBooked', { days: by('granted').map((b) => `${sayDay(b.date, lang)}${b.space ? ` (${t('m.book.spaceN', { space: spaceLabel(b.space, lang) })})` : ''}`).join(', ') }));
        // B3 (QW11): whether the charger wish was met, day by day; QW2: what the day elsewhere did to one's own space.
        const ev = (b: Booking) => b.id.endsWith('~ev');
        if (charger && by('granted').length) {
          const without = by('granted').filter((b) => !ev(b));
          out.push(without.length ? t('m.b3.noCharger', { days: days(without.map((b) => b.date)) }) : t('m.b3.withCharger'));
        }
        if (charger && by('requested').length) out.push(t('m.b3.chargerAsked'));
        if (away && by('granted').length) out.push(t('m.b3.awayReleased', { home: cpName(c.otherSite!.permitCarParkId), days: days(by('granted').map((b) => b.date)) }));
        if (away && by('requested').length) out.push(t('m.b3.awayWaits', { home: cpName(c.otherSite!.permitCarParkId), away: cpName(c.carParkId), days: days(by('requested').map((b) => b.date)) }));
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
  const firstDays = c.days.filter((d) => d.book.carpoolFirst && d.date >= today).map((d) => d.date);
  // The credit per released day: the company's credit times the weight of what is released (T6).
  const credit = c.releaseCredit.chf * relSlotWeight;
  // R4 (E-03): a released, booked or asked slot that is a morning or an afternoon is drawn as that half.
  const halfSide = (d: CalendarDay): 'am' | 'pm' | null => {
    const x = d.mine.slotId ? [...slots, ...releaseSlots].find((y) => y.id === d.mine.slotId) : undefined;
    if (!x || (x.weight ?? 1) >= 1) return null;
    return x.from >= '12:00' ? 'pm' : x.to <= '13:00' ? 'am' : null;
  };
  const slotName = (id: string) => l([...(c.slots ?? []), ...(c.release?.releaseSlots ?? [])].find((x) => x.id === id)?.label) || id;
  const counted = dayParts(releasedNow);
  const slotLine = (x: BookableSlot) => t(x.chf ? 'm.book.slotPrice' : 'm.book.slotFree', { slot: l(x.label), from: x.from, to: x.to, chf: formatChf(x.chf ?? 0, lang) });
  return (
    <>
      <section className="pd-card me-cal">
        <div className="me-cal-grid" role="grid" aria-label={t('m.book.calendar')}>
          {['mon', 'tue', 'wed', 'thu', 'fri'].map((w) => (
            <span key={w} className="pd-k me-cal-wd" role="columnheader">
              {t(`m.wd.${w}`)}
            </span>
          ))}
          {weeks(days0).flatMap((row, ri) =>
            row.map((d, i) => {
              if (!d) return <span key={`b${ri}-${i}`} />;
              const on = sel.includes(d.date);
              const cell = dayCell(d, mode, today, on, away);
              const look = on && cell.look !== 'selected' ? 'selected' : cell.look;
              const tag0 = on && mode === 'release' && d.mine.state === 'released' ? { key: 'm.cal.takeBack' } : on && mode === 'book' && CANCELLABLE.has(d.mine.state) ? { key: 'm.cal.toCancel' } : on && mode === 'book' ? { key: 'm.cal.toBook' } : cell.tag;
              // B3: a day of mine at the other site, my space there; the charger or accessible spaces left when that chip is on.
              const tag = !on && away && d.mine.state === 'mySpace' && cell.pickable ? { key: 'm.b3.cal.swap' } : !on && mode === 'book' && (look === 'free' || look === 'waitlist') && charger ? { key: 'm.b3.cal.ev', params: { n: d.book.ev ?? 0 } } : !on && mode === 'book' && (look === 'free' || look === 'waitlist') && accessible ? { key: 'm.b3.cal.accessible', params: { n: d.book.accessible ?? 0 } } : tag0;
              // Y6: a half day says which half.
              const half = d.mine.slotId ? slotName(d.mine.slotId) : '';
              const extra = [half, !on && mode === 'book' && d.book.carpoolFirst && cell.pickable ? t('m.r4.cal.first') : '', d.mine.charger ? t('m.b3.cal.charger') : '', d.mine.awayAt && d.mine.awayAt !== c.carParkId ? cpName(d.mine.awayAt) : ''].filter(Boolean).join(' · ');
              return (
                <button
                  key={d.date}
                  type="button"
                  className={`me-day ${look}${d.date === today ? ' today' : ''}${halfSide(d) ? ` half-${halfSide(d)}` : ''}`}
                  disabled={!cell.pickable || busy}
                  aria-pressed={on}
                  aria-label={`${fmtDay(d.date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}, ${t(tag.key, tag.params)}${extra ? `, ${extra}` : ''}`}
                  onClick={() => {
                    onDone(null);
                    setConfirming(false);
                    setSel(toggle(sel, d.date));
                  }}
                >
                  <span className="n">{Number(d.date.slice(8))}</span>
                  <span className="tag">{t(tag.key, tag.params)}</span>
                  {extra ? <span className="tag half">{extra}</span> : null}
                </button>
              );
            }),
          )}
        </div>
      </section>
      <p className="pd-k">
        {mode === 'release'
          ? t('m.book.legendRelease', { time })
          : `${t(occasional && occasional.process !== 'tieredRound' ? 'm.b1.legendFirstCome' : 'm.book.legendBook', { time })} ${slotLine(slot)}`}
      </p>
      {mode === 'book' && !moto && (c.needs?.ev || c.needs?.accessible) ? (
        <div className="me-row" role="group" aria-label={t('m.b3.spaceKind')}>
          {c.needs?.ev ? (
            <Chip on={charger} onClick={() => setCharger(!charger)} label={t('m.b3.chargerHelp')}>
              {t('m.b3.charger')}
            </Chip>
          ) : null}
          {c.needs?.accessible ? (
            <Chip on={accessible} onClick={() => setAccessible(!accessible)} label={t('m.b3.accessibleHelp')}>
              {t('m.b3.accessible')}
            </Chip>
          ) : null}
        </div>
      ) : null}
      {/* R4 (T-06): what the chips do, on screen. */}
      {mode === 'book' && !moto && c.needs?.ev ? <small className="pd-k">{t('m.b3.chargerHelp')}</small> : null}
      {mode === 'book' && !moto && c.needs?.accessible ? <small className="pd-k">{t('m.b3.accessibleHelp')}</small> : null}
      {/* R4 (K-03): a carpool passenger on the driver's days off comes first. */}
      {mode === 'book' && !moto && firstDays.length ? <p className="pd-card me-warn" role="note" data-testid="carpool-first">{t('m.r4.carpoolFirst', { days: days(firstDays) })}</p> : null}
      {mode === 'book' && moto ? <p className="pd-k">{t('m.b3.motoLegend')}</p> : null}
      {mode === 'book' && !moto && slots.length > 1 ? (
        <div className="me-row" role="group" aria-label={t('m.book.slot')}>
          {slots.map((x) => (
            <Chip key={x.id} on={x.id === slot.id} onClick={() => setSlotId(x.id)} label={slotLine(x)}>
              {l(x.label)}
            </Chip>
          ))}
        </div>
      ) : null}
      {mode === 'release' && releaseSlots.length > 1 ? (
        <div className="me-row" role="group" aria-label={t('m.book.releaseSlot')}>
          {releaseSlots.map((x) => (
            <Chip key={x.id} on={x.id === relSlot?.id} onClick={() => setReleaseId(x.id)}>
              {l(x.label)}
            </Chip>
          ))}
        </div>
      ) : null}
      <section className="pd-card me-stack">
        <b>
          {mode === 'release'
            ? counted.slots.length
              ? t('m.b8.releasedParts', { parts: [counted.days ? t('m.b8.partDays', { n: counted.days }) : '', counted.halves ? t('m.b8.partHalves', { n: counted.halves }) : '', ...counted.slots.map((x) => t('m.b8.partSlot', { n: x.n, slot: slotName(x.slotId) }))].filter(Boolean).join(', '), month: fmtMonth(c.month, lang) })
              : counted.halves
              ? t('m.b3.releasedHalves', { n: counted.days, h: counted.halves, month: fmtMonth(c.month, lang) })
              : t(counted.days === 1 ? 'm.book.releasedCount1' : 'm.book.releasedCount', { n: counted.days, month: fmtMonth(c.month, lang) })
            : sets.book.length
              ? t(sets.book.length === 1 ? 'm.book.bookCount1' : 'm.book.bookCount', { n: sets.book.length, chf: formatChf(bookingChf(sets.book.length, slot.chf ?? 0), lang) })
              : t('m.book.pickDays')}
        </b>
        <span className="pd-k">
          {mode === 'release'
            ? relSlotWeight !== 1 && relSlot
              ? t(c.releaseCredit.onlyWhenRebooked ? 'm.b3.creditSlotRebooked' : 'm.b3.creditSlot', { chf: formatChf(credit, lang), slot: lang === 'de' ? l(relSlot.label) : l(relSlot.label).toLowerCase(), full: formatChf(c.releaseCredit.chf, lang) })
              : t(c.releaseCredit.onlyWhenRebooked ? 'm.book.creditRebooked' : 'm.book.credit', { chf: formatChf(credit, lang) })
            : away
              ? t('m.r4.awayNoQuota')
              : left == null
              ? t('m.book.noQuota')
              : t('m.book.quota', { left: Math.max(0, left), total: c.quota.perMonth ?? 0 })}
        </span>
        {mode === 'book' && left != null && !away ? <QuotaIncreaseAsk status={c.quotaStatus} offerId={occasional?.id} today={today} /> : null}
        {strict ? (
          <span className="pd-error">{t('m.book.overQuotaStrict', { total: c.quota.perMonth ?? 0 })}</span>
        ) : over > 0 ? (
          <span className="pd-k" role="note">
            {within > 0 ? t('m.book.splitDesk', { within, over }) : t('m.book.allDesk', { total: c.quota.perMonth ?? 0 })}
          </span>
        ) : null}
        {error ? <span className="pd-error">{error}</span> : null}
      {/* B3 (Y6): the button sits in the summary card, so no bar floats over the counts (run 4 E-03). */}
      <div className="me-book-save">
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
      ) : sel.length === 0 ? null : (
        // R4 (E-03): no "Save (0)" bar when nothing is picked (after a save too).
        <button className="pd-btn pri" disabled={busy || strict} onClick={() => void save()}>
          {label.key.startsWith('m.book.saveBook') && over > 0 && within === 0 ? t(over === 1 ? 'm.book.askDesk1' : 'm.book.askDesk', { n: over }) : t(label.key, { n: label.n })}
        </button>
      )}
      </div>
      </section>
    </>
  );
}
