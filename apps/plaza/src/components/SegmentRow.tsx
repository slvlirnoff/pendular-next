import type { ReactNode } from 'react';
import type { BasketView } from '../api';
import { useApp } from '../App';
import { chf, ddmmyyyy, hm } from '../format';

type Segment = BasketView['segments'][number];

/** One line of the basket: train ticket (rides, class, validity) or a ride (pick-up window, seats). */
export function SegmentRow({ s, travellers, children }: { s: Segment; travellers: number; children?: ReactNode }) {
  const { t } = useApp();
  const train = s.kind === 'train';
  const via = s.rides.slice(0, -1).map((r) => r.to);
  return (
    <div className="segrow">
      <div className={train ? 'icon train' : 'icon od'} aria-hidden>{train ? 'T' : 'R'}</div>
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
        {s.problem && <span className="chip warn">{t('noOffer', { why: s.problem })}</span>}
        {children}
      </div>
      <span className="price tab">{s.offer ? chf(s.offer.price.amount) : '–'}</span>
    </div>
  );
}
