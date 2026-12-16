/**
 * JM task 2 (Cyprien 15 Dec 2026): the forms of the work and visitor requests. A work day at a car park (any site,
 * outside the monthly days, paid by a cost centre), a new company place (the desk adds it), a taxi for a visitor
 * (reception books it) and another request with the fields the desk chose. The cost centre starts as the person's own.
 */
import { useState } from 'react';
import type { CompanySetup, MyOffer, PlaceHit } from '@pareto/parking/contract';
import { requestFieldsOf } from '@pareto/parking/contract';
import type { CreateRequestBody } from '@pareto/parking/contract';
import { DateField, TimeField, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtDay, useAct } from '../lib/ui.js';
import { visitorDays } from '../lib/offers.js';
import { PlaceField } from './trips/Trips.js';

const KINDS = ['customer', 'supplier', 'site', 'event', 'other'] as const;

/** Days from `from` to `to`, at most 31. */
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00Z`);
  const end = to && to >= from ? to : from;
  while (out.length < 31) {
    const iso = d.toISOString().slice(0, 10);
    if (iso > end) break;
    out.push(iso);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** A wall-clock time in Zurich as an instant (the person's browser may be set to another zone). */
export function zurichInstant(date: string, time: string): string {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  return new Date(guess - (shown - guess)).toISOString();
}

const stop = (h: PlaceHit | null, text: string) =>
  h?.place ? { label: `${h.place.name}, ${h.place.town}`, placeId: h.place.id, location: h.place.location } : h?.address ? { label: h.address.label, location: h.address.location } : { label: text.trim() };

export function AskRequestForm({ m, co, today, onSent }: { m: MyOffer; co: CompanySetup; today: string; onSent(text: string, title?: string): void }) {
  const { t, l, lang } = useI18n();
  const o = m.offer;
  const me = useRoute('GET /api/me', {});
  const own = me.state === 'ok' && me.data.kind === 'employee' ? (me.data.employee.costCentre ?? '') : '';
  const { run, busy, error } = useAct();
  const [cc, setCc] = useState<string | null>(null);
  const costCentre = cc ?? own;
  // Work day
  const [carParkId, setCarParkId] = useState(o.carParkIds[0] ?? '');
  const [date, setDate] = useState('');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  // New place
  const [name, setName] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('customer');
  const [addr, setAddr] = useState<PlaceHit | null>(null);
  const [contact, setContact] = useState('');
  // Taxi
  const [guest, setGuest] = useState('');
  const [passengers, setPassengers] = useState('1');
  const [time, setTime] = useState('');
  const [from, setFrom] = useState<PlaceHit | null>(null);
  const [to, setTo] = useState<PlaceHit | null>(null);
  // Other request
  const fields = requestFieldsOf(o);
  const [place, setPlace] = useState('');
  const [estimate, setEstimate] = useState('');
  const [note, setNote] = useState('');

  const body = (): CreateRequestBody | null => {
    const ccOk = costCentre.trim();
    if (o.type === 'workDay') {
      if (!carParkId || !date || !reason.trim() || !ccOk) return null;
      return { offerId: o.id, carParkId, dates: visitorDays({ date, visitorUntil: until }), part: 'full', work: { reason: reason.trim(), costCentre: ccOk } };
    }
    if (o.type === 'placeRequest') {
      const a = addr?.address ?? (addr?.place ? { label: addr.place.address, town: addr.place.town, location: addr.place.location } : null);
      if (!name.trim() || !a || !ccOk) return null;
      const street = a.label.split(',')[0]!.trim();
      return { offerId: o.id, placeAsk: { name: name.trim(), kind, address: street, town: a.town, location: a.location, costCentre: ccOk, ...(contact.trim() ? { contact: { name: contact.trim() } } : {}) } };
    }
    if (o.type === 'taxi') {
      const n = Number(passengers);
      if (!guest.trim() || !date || !time || !from || !to || !ccOk || !(n >= 1 && n <= 8)) return null;
      // The pick-up time on that day in Zurich, whatever zone the browser is in.
      const at = zurichInstant(date, time);
      return { offerId: o.id, taxi: { guest: guest.trim(), passengers: n, pickUp: stop(from, ''), at, dropOff: stop(to, ''), costCentre: ccOk, ...(note.trim() ? { note: note.trim() } : {}) } };
    }
    if (o.type === 'genericRequest') {
      const est = Number(estimate.replace(',', '.'));
      if (fields.includes('dates') && !date) return null;
      if (fields.includes('place') && !place.trim()) return null;
      if (fields.includes('estimatedCost') && (estimate.trim() === '' || !(est >= 0))) return null;
      if (fields.includes('costCentre') && !ccOk) return null;
      return {
        offerId: o.id,
        generic: {
          ...(fields.includes('dates') ? { dates: daysBetween(date, until) } : {}),
          ...(fields.includes('place') ? { place: place.trim() } : {}),
          ...(fields.includes('estimatedCost') ? { estimatedChf: est } : {}),
          ...(fields.includes('costCentre') ? { costCentre: ccOk } : {}),
          ...(fields.includes('note') && note.trim() ? { note: note.trim() } : {}),
        },
      };
    }
    return null;
  };
  const b = body();
  const submit = () => {
    if (!b) return;
    void run(
      async (c) => {
        await c.call('POST /api/me/requests', { body: b });
      },
      () => onSent(o.type === 'workDay' ? t('m.rq.sent.workDay', { day: fmtDay(date, lang) }) : o.type === 'taxi' ? t('m.rq.sent.taxi', { guest: guest.trim(), day: fmtDay(date, lang) }) : t('m.rq.sent.desk', { name: l(o.name) })),
    );
  };
  const ccField = (
    <label>
      <span>{t('m.rq.costCentre')}</span>
      <input value={costCentre} onChange={(e) => setCc(e.target.value)} autoComplete="off" required />
    </label>
  );
  const days = (
    <>
      <label>
        <span>{t('m.form.date')}</span>
        <DateField required value={date} min={today} onChange={(e) => setDate(e.target.value)} />
      </label>
      {o.type === 'taxi' ? null : (
        <label>
          <span>{t('m.w1.visitorUntil')}</span>
          <DateField value={until} min={date || today} onChange={(e) => setUntil(e.target.value)} />
        </label>
      )}
    </>
  );
  return (
    <form
      className="pd-card me-form"
      data-testid="ask-request-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <b>{t('m.form.title', { name: l(o.name) })}</b>
      {o.type === 'workDay' ? (
        <>
          <label>
            <span>{t('m.form.carPark')}</span>
            <select className="pd-select" value={carParkId} onChange={(e) => setCarParkId(e.target.value)}>
              {o.carParkIds.map((id) => (
                <option key={id} value={id}>
                  {co.carParks.find((c) => c.id === id)?.name ?? id}
                </option>
              ))}
            </select>
          </label>
          {days}
          <label>
            <span>{t('m.rq.reason')}</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required />
          </label>
          {ccField}
          <small className="pd-k">{t('m.rq.workDayNote')}</small>
        </>
      ) : null}
      {o.type === 'placeRequest' ? (
        <>
          <label>
            <span>{t('m.rq.placeName')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
          </label>
          <label>
            <span>{t('m.rq.placeKind')}</span>
            <select className="pd-select" value={kind} onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`m.rq.kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="me-field">
            <span>{t('m.rq.address')}</span>
            <PlaceField value={addr} onPick={setAddr} label={t('m.rq.address')} listId="rq-address" />
          </div>
          <label>
            <span>{t('m.rq.contact')}</span>
            <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} />
          </label>
          {ccField}
        </>
      ) : null}
      {o.type === 'taxi' ? (
        <>
          <label>
            <span>{t('m.rq.guest')}</span>
            <input value={guest} onChange={(e) => setGuest(e.target.value)} maxLength={80} required autoComplete="off" />
          </label>
          <label>
            <span>{t('m.rq.passengers')}</span>
            <input type="number" min={1} max={8} value={passengers} onChange={(e) => setPassengers(e.target.value)} />
          </label>
          {days}
          <label>
            <span>{t('m.rq.time')}</span>
            <TimeField required value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <div className="me-field">
            <span>{t('m.rq.pickUp')}</span>
            <PlaceField value={from} onPick={setFrom} label={t('m.rq.pickUp')} listId="rq-from" />
          </div>
          <div className="me-field">
            <span>{t('m.rq.dropOff')}</span>
            <PlaceField value={to} onPick={setTo} label={t('m.rq.dropOff')} listId="rq-to" />
          </div>
          <label>
            <span>{t('m.rq.note')}</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
          {ccField}
          <small className="pd-k">{t('m.rq.taxiNote')}</small>
        </>
      ) : null}
      {o.type === 'genericRequest' ? (
        <>
          {fields.includes('dates') ? days : null}
          {fields.includes('place') ? (
            <label>
              <span>{t('m.rq.place')}</span>
              <input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={200} required />
            </label>
          ) : null}
          {fields.includes('estimatedCost') ? (
            <label>
              <span>{t('m.rq.estimate')}</span>
              <input inputMode="decimal" value={estimate} onChange={(e) => setEstimate(e.target.value)} required />
            </label>
          ) : null}
          {fields.includes('costCentre') ? ccField : null}
          {fields.includes('note') ? (
            <label>
              <span>{t('m.rq.note')}</span>
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </label>
          ) : null}
        </>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
      <button className="pd-btn pri" type="submit" disabled={busy || !b}>
        {t('m.rq.send')}
      </button>
    </form>
  );
}
