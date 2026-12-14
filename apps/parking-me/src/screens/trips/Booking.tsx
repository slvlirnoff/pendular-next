/**
 * F6, E9 My vehicle booking: the vehicle, where it is, the key box code (from the day before),
 * check-out and return readings, a damage report with a photo, extend, cancel. Nothing here names
 * another person: the last return says only km, battery and whether damage was reported (T14).
 */
import { useState } from 'react';
import type { FleetBookingView } from '@pareto/parking/contract';
import { href, Show, useI18n, useRoute, TimeField, FileInput } from '@pareto/parking-ui';
import { fmtDay, useAct } from '../../lib/ui.js';
import { to } from '../../lib/nav.js';
import { useUpload } from '../../lib/upload.js';
import { clock, ModeIcon, useTr, whenText } from '../../lib/travel.js';

export function BookingScreen({ id }: { id: string }) {
  const res = useRoute('GET /api/me/fleet-bookings/:id', { params: { id } });
  return <Show res={res}>{(b) => <Booking b={b} />}</Show>;
}

/** The pool vehicle card Home shows for today and tomorrow (HomeView.fleetToday). */
export function FleetTodayCard({ b }: { b: FleetBookingView }) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const bike = b.vehicle.kind === 'ebike' || b.vehicle.kind === 'cargoBike';
  return (
    <a className="pd-card tr-bookrow tr-today" href={href('trips', 'booking', b.booking.id)}>
      <ModeIcon mode={bike ? 'ebike' : 'car'} size={24} />
      <span>
        <span className="pd-k tr-block">{t(bike ? 'm.tr.homeBike' : 'm.tr.homeCar', { day: fmtDay(b.booking.from.slice(0, 10), lang) })}</span>
        <b>
          {b.vehicle.name} · {clock(b.booking.from)}–{clock(b.booking.to)}
        </b>
        <span className="pd-k tr-block">
          {tr(b.whereText)}
          {b.keys.code ? ` · ${t('m.tr.code', { code: b.keys.code })}` : ''}
          {b.licenceCheck ? ` · ${t('m.lp.short')}` : ''}
        </span>
      </span>
      <span aria-hidden="true">›</span>
    </a>
  );
}

function Booking({ b }: { b: FleetBookingView }) {
  const { t, l, lang } = useI18n();
  const tr = useTr();
  const bk = b.booking;
  const v = b.vehicle;
  const bike = v.kind === 'ebike' || v.kind === 'cargoBike';
  const day = bk.from.slice(0, 10);
  return (
    <>
      <a className="tr-back" href={to.myTrips()}>
        ← {t('m.wt.mine')}
      </a>
      <header>
        <span className="pd-k">{fmtDay(day, lang)}</span>
        <h1>{bike ? t('m.tr.yourBike') : t('m.tr.yourCar')}</h1>
      </header>
      <section className="pd-card tr-bookrow">
        <ModeIcon mode={bike ? 'ebike' : 'car'} size={26} />
        <span>
          <b>
            {v.name}
            {v.plate ? ` · ${v.plate}` : ''}
          </b>
          <span className="pd-k tr-block">
            {clock(bk.from)} {t('m.tr.to2')} {clock(bk.to)} · {tr(b.whereText)}
          </span>
          {b.trip ? <span className="pd-k tr-block">{b.trip.toLabel}</span> : null}
        </span>
        <span className={`pd-pill tr-st ${bk.status}`}>{t(`m.tr.bst.${bk.status}`)}</span>
      </section>
      {bk.moved?.length ? <p className="pd-card me-warn">{t('m.tr.moved')}</p> : null}
      {bk.status === 'cancelled' && bk.cancelledBy && bk.cancelledBy !== bk.employeeId ? <p className="pd-card me-warn">{t('m.tr.cancelledByDesk')}</p> : null}
      {bk.status === 'confirmed' || bk.status === 'out' ? (
        <section className="pd-card tr-keys" aria-labelledby="tr-keys-h">
          <b id="tr-keys-h">{v.keys.where ? l(v.keys.where) : tr(b.keys.text)}</b>
          {b.keys.code ? (
            <>
              <div className="tr-code" aria-label={t('m.tr.codeLabel')}>
                {b.keys.code.split('').join(' ')}
              </div>
              {b.keys.codeValid ? <span className="pd-k">{t('m.tr.codeValid', { from: clock(b.keys.codeValid.from), to: clock(b.keys.codeValid.to) })}</span> : null}
            </>
          ) : b.licenceCheck ? null : v.keys.kind === 'keyBox' ? (
            <span className="pd-k">{t('m.tr.codeLater')}</span>
          ) : null}
          {bk.status === 'confirmed' && !bike && !b.licenceCheck ? <span className="pd-k">{t('m.lp.checked')}</span> : null}
        </section>
      ) : null}
      {b.licenceCheck ? <LicenceNote b={b} /> : null}
      {bk.status === 'noShow' && bk.noShowReason === 'licenceNotChecked' ? <p className="pd-card me-warn">{t('m.lp.closed')}</p> : null}
      {b.can.checkOut ? <Reading b={b} kind="checkout" /> : null}
      {b.can.return ? <Reading b={b} kind="return" /> : null}
      {bk.status === 'confirmed' && !b.can.checkOut && b.lastReturn ? <p className="pd-k">{lastLine(b, t)}</p> : null}
      {bk.status === 'returned' && bk.returned ? (
        <p className="pd-card me-ok">
          {t('m.tr.returned', { time: clock(bk.returned.at), km: bk.checkOut ? bk.returned.odometerKm - bk.checkOut.odometerKm : 0 })}
        </p>
      ) : null}
      {b.can.reportDamage ? <Damage b={b} /> : null}
      {b.can.extend || b.can.cancel ? <ExtendCancel b={b} /> : null}
      {bk.status === 'confirmed' || bk.status === 'out' ? <p className="pd-k">{tr(b.returnText)}</p> : null}
      {!bike && (bk.status === 'confirmed' || bk.status === 'out') ? <p className="pd-k">{t('m.lp.declare')}</p> : null}
    </>
  );
}

/** Licence check at pick-up (Cyprien 14 Dec): where and by when to show the licence; the key waits for it. */
function LicenceNote({ b }: { b: FleetBookingView }) {
  const { t, lang } = useI18n();
  const c = b.licenceCheck!;
  const reception = b.vehicle.keys.kind === 'reception';
  const key = c.late ? (reception ? 'm.lp.showBeforeReception' : 'm.lp.showBefore') : reception ? 'm.lp.showByReception' : 'm.lp.showBy';
  return (
    <p className="pd-card me-warn" data-licence-check={c.reason}>
      {t(key, { when: whenText(c.dueBy, lang) })}
    </p>
  );
}

const lastLine = (b: FleetBookingView, t: (k: string, p?: Record<string, string | number>) => string) =>
  b.lastReturn ? t(b.lastReturn.damage ? 'm.tr.lastDamage' : 'm.tr.last', { km: b.lastReturn.odometerKm.toLocaleString('de-CH'), pct: b.lastReturn.energyPct ?? '–' }) : '';

function Reading({ b, kind }: { b: FleetBookingView; kind: 'checkout' | 'return' }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const start = kind === 'checkout' ? b.vehicle.odometerKm : (b.booking.checkOut?.odometerKm ?? b.vehicle.odometerKm);
  const [km, setKm] = useState(String(start));
  const [pct, setPct] = useState(String(kind === 'checkout' ? (b.vehicle.energyPct ?? '') : ''));
  const [key, setKey] = useState(true);
  const bike = b.vehicle.kind === 'ebike' || b.vehicle.kind === 'cargoBike';
  const send = () =>
    void run((c) => {
      const body = { odometerKm: Number(km), ...(pct !== '' ? { energyPct: Number(pct) } : {}) };
      return kind === 'checkout' ? c.call('POST /api/me/fleet-bookings/:id/checkout', { params: { id: b.booking.id }, body }) : c.call('POST /api/me/fleet-bookings/:id/return', { params: { id: b.booking.id }, body: { ...body, keyReturned: key } });
    });
  return (
    <section className="pd-card tr-reading" aria-labelledby={`tr-${kind}`}>
      <b id={`tr-${kind}`}>{kind === 'checkout' ? t('m.tr.checkOut') : t('m.tr.giveBack')}</b>
      <div className="tr-two">
        <label className="tr-field">
          <span>{t('m.tr.odometer')}</span>
          <input className="tr-input" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d]/g, ''))} />
        </label>
        <label className="tr-field">
          <span>{b.vehicle.kind === 'car' ? t('m.tr.fuel') : t('m.tr.batteryPct')}</span>
          <input className="tr-input" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d]/g, ''))} />
        </label>
      </div>
      {kind === 'checkout' ? <span className="pd-k">{lastLine(b, t)}</span> : null}
      {kind === 'return' ? (
        <label className="me-check">
          <input type="checkbox" checked={key} onChange={(e) => setKey(e.target.checked)} /> {bike ? t('m.tr.keyBackBike') : t('m.tr.keyBack')}
        </label>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
      <button type="button" className="pd-btn pri tr-wide" disabled={busy || km === ''} onClick={send}>
        {kind === 'checkout' ? t('m.tr.startTrip') : t('m.tr.endTrip')}
      </button>
    </section>
  );
}

function Damage({ b }: { b: FleetBookingView }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const upload = useUpload();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [blocks, setBlocks] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sent, setSent] = useState(false);
  const reported = b.booking.damageIds?.length ?? 0;
  if (!open)
    return (
      <section className="pd-card tr-damage">
        <span>
          <b>{t('m.tr.damageQ')}</b>
          <span className="pd-k tr-block">{sent || reported ? t('m.tr.damageSent', { n: reported }) : t('m.tr.damageSub')}</span>
        </span>
        <button type="button" className="pd-btn" onClick={() => setOpen(true)}>
          {t('m.tr.report')}
        </button>
      </section>
    );
  return (
    <section className="pd-card tr-form">
      <b>{t('m.tr.damageQ')}</b>
      <label className="me-stack">
        <span className="pd-k">{t('m.tr.damageWhat')}</span>
        <textarea className="tr-input" rows={3} value={text} placeholder={t('m.tr.damagePh')} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="tr-field">
        <span>{t('m.tr.photo')}</span>
        <FileInput accept="image/jpeg,image/png" onFiles={(f) => setFile(f[0] ?? null)} />
      </div>
      <label className="me-check">
        <input type="checkbox" checked={blocks} onChange={(e) => setBlocks(e.target.checked)} /> {t('m.tr.notDrivable')}
      </label>
      {error ? <p className="pd-error">{t(error) === error ? error : t(error)}</p> : null}
      <div className="me-row">
        <button
          type="button"
          className="pd-btn pri"
          disabled={busy || !text.trim()}
          onClick={() =>
            void run(async (c) => {
              const photos = file ? [(await upload(file)).fileId] : [];
              await c.call('POST /api/me/fleet-bookings/:id/damage', { params: { id: b.booking.id }, body: { description: text.trim(), severity: blocks ? 'blocks' : 'minor', photos } });
              setSent(true);
              setOpen(false);
              setText('');
              setFile(null);
            })
          }
        >
          {t('m.tr.sendDamage')}
        </button>
        <button type="button" className="pd-btn" onClick={() => setOpen(false)}>
          {t('m.tr.keep')}
        </button>
      </div>
    </section>
  );
}

function ExtendCancel({ b }: { b: FleetBookingView }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const [mode, setMode] = useState<'none' | 'extend' | 'cancel'>('none');
  const [until, setUntil] = useState(clock(b.booking.to));
  const max = b.extendUntil ? clock(b.extendUntil) : null;
  const iso = (hm: string) => `${b.booking.to.slice(0, 11)}${hm}:00${b.booking.to.slice(19)}`;
  return (
    <>
      {mode === 'none' ? (
        <div className="tr-two">
          {b.can.extend ? (
            <button type="button" className="pd-btn" onClick={() => setMode('extend')}>
              {t('m.tr.extend')}
            </button>
          ) : (
            <span />
          )}
          {b.can.cancel ? (
            <button type="button" className="pd-btn" onClick={() => setMode('cancel')}>
              {t('m.tr.cancel')}
            </button>
          ) : null}
        </div>
      ) : null}
      {mode === 'extend' ? (
        <section className="pd-card tr-form">
          <label className="tr-field">
            <span>{t('m.tr.returnBy')}</span>
            <TimeField className="tr-input" value={until} {...(max ? { max } : {})} onChange={(e) => setUntil(e.target.value)} />
          </label>
          {max ? <span className="pd-k">{t('m.tr.extendMax', { time: max })}</span> : null}
          <div className="me-row">
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void run((c) => c.call('PUT /api/me/fleet-bookings/:id', { params: { id: b.booking.id }, body: { to: iso(until) } }), () => setMode('none'))}>
              {t('m.tr.save')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setMode('none')}>
              {t('m.tr.keep')}
            </button>
          </div>
        </section>
      ) : null}
      {mode === 'cancel' ? (
        <section className="pd-card tr-form" role="alertdialog" aria-label={t('m.tr.cancelQ')}>
          <b>{t('m.tr.cancelQ')}</b>
          <span className="pd-k">{t('m.tr.cancelNote')}</span>
          <div className="me-row">
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void run((c) => c.call('DELETE /api/me/fleet-bookings/:id', { params: { id: b.booking.id } }), () => setMode('none'))}>
              {t('m.tr.cancelYes')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setMode('none')}>
              {t('m.tr.keep')}
            </button>
          </div>
        </section>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
    </>
  );
}
