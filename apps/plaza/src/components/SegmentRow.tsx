import type { ReactNode } from 'react';
import type { BasketView } from '../api';
import { PATHS_URL, useApp } from '../App';
import { chf, ddmmyyyy, hm } from '../format';
import { pathsHref } from '../langLinks';
import type { Key } from '../i18n';
import { productTitle, segmentValidity } from './SbbProducts';
import { SegIcon } from './Icons';

type Segment = BasketView['segments'][number];

/** One line of the basket: train ticket (rides, class, validity) or a ride (pick-up window, seats). */
export function SegmentRow({ s, travellers, children }: { s: Segment; travellers: number; children?: ReactNode }) {
  const { t, lang } = useApp();
  const train = s.kind === 'train';
  const via = s.rides.slice(0, -1).map((r) => r.to);
  if (s.product) {
    return (
      <div className="segrow">
        <div className="icon train"><SegIcon kind="train" /></div>
        <div className="what">
          <span className="title">{productTitle(s, t)} · SBB</span>
          <span className="small muted">{segmentValidity(s, t)}</span>
          {s.problem && <span className="chip warn">{t('noOffer', { why: s.problem })}</span>}
          {children}
        </div>
        <span className="price tab">{s.offer ? chf(s.offer.price.amount) : '–'}</span>
      </div>
    );
  }
  if (s.kind === 'pass') {
    return (
      <div className="segrow">
        <div className="icon pass"><SegIcon kind="pass" /></div>
        <div className="what">
          <span className="title">{s.pass ? t(`pass_${s.pass.product}` as Key) : s.from.name} · mybuxi Gotthard</span>
          <span className="small muted">{passValidity(s, t)}</span>
          {s.problem && <span className="chip warn">{t('noOffer', { why: s.problem })}</span>}
          {children}
        </div>
        <span className="price tab">{s.offer ? chf(s.offer.price.amount) : '–'}</span>
      </div>
    );
  }
  return (
    <div className="segrow">
      <div className={train ? 'icon train' : 'icon od'}><SegIcon kind={train ? 'train' : 'od'} /></div>
      <div className="what">
        <span className="title">{train ? t('train') : t('ride')} {s.from.name} → {s.to.name}</span>
        {train ? (
          <span className="small muted">
            {[via.length ? t('via', { stops: via.join(', ') }) : '', t('class2'), t('validOn', { date: ddmmyyyy(s.departure) }), s.rides.map((r) => r.line).join(', ')].filter(Boolean).join(' · ')}
          </span>
        ) : (
          <span className="small muted">
            {s.window ? t('pickup', { from: hm(s.window.start), to: hm(s.window.end) }) : hm(s.departure)} · {t('seatsN', { n: s.seats ?? travellers })}
          </span>
        )}
        {train && s.offer?.trainBound && <span className="chip" role="note" style={{ alignSelf: 'flex-start' }}>{t('saverTicket')}</span>}
        {s.seatNote && (
          <span className={s.seatNote.kind === 'full' ? 'chip warn' : 'small'} role="note">
            {s.seatNote.kind === 'later'
              ? t('seatLater', { asked: hm(s.seatNote.asked), at: hm(s.departure) })
              : s.seatNote.kind === 'earlier'
                ? t('seatEarlier', { asked: hm(s.seatNote.asked), at: hm(s.departure) })
                : s.seatNote.kind === 'slower'
                  ? t('seatSlower', { at: hm(s.departure) })
                : s.seatNote.next
                  ? t('seatFullNext', { asked: hm(s.seatNote.asked), next: hm(s.seatNote.next) })
                  : t('seatFull', { asked: hm(s.seatNote.asked) })}
            {s.seatNote.kind === 'full' && <> <a href={pathsHref(PATHS_URL, lang)}>{t('openPaths')}</a></>}
          </span>
        )}
        {/* A full van says it all; an earlier or later run may still get no offer afterwards. */}
        {s.problem && s.seatNote?.kind !== 'full' && <span className="chip warn">{t('noOffer', { why: s.problem })}</span>}
        {children}
      </div>
      <span className="price tab">{s.offer ? chf(s.offer.price.amount) : '–'}</span>
    </div>
  );
}

/** "Valid 16.12.2026 to 22.12.2026": the end is exclusive (00:00 of the day after). */
export function passValidity(s: Segment, t: (k: Key, v?: Record<string, string | number>) => string): string {
  const from = s.pass?.validFrom ?? s.departure;
  const until = s.pass?.validUntil;
  return until ? t('passValid', { from: ddmmyyyy(from), to: ddmmyyyy(new Date(Date.parse(until) - 1).toISOString()) }) : ddmmyyyy(from);
}
