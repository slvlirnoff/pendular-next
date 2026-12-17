import { useEffect, useState } from 'react';
import { api, type TicketRecord } from '../api';
import { useApp } from '../App';
import { Qr } from '../components/Qr';
import { chf, day, hm } from '../format';
import type { Key } from '../i18n';

/**
 * One traveller's ticket, opened from the link the purchaser passed on. It reads what the provider's
 * Perron keeps now, every 20 s: a ticket the operator cancels shows that, without its barcode.
 */
export function TicketPage({ link }: { link: string }) {
  const { t, lang } = useApp();
  const [k, setK] = useState<TicketRecord | null>(null);
  const [until, setUntil] = useState<string | undefined>();
  const [err, setErr] = useState('');
  useEffect(() => {
    let stop = false;
    const load = () =>
      api.ticket(link).then((r) => {
        if (stop) return;
        setK(r.ticket);
        setUntil(r.linkUntil);
        setErr('');
      }).catch((e: Error) => !stop && setErr(e.message));
    void load();
    const id = setInterval(load, 20_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [link]);

  if (err && !k) return <div className="notice warn">{t('ticketLinkGone')}</div>;
  if (!k) return <p className="muted">{t('loading')}</p>;
  const who = [k.passenger.firstName, k.passenger.lastName].filter(Boolean).join(' ');
  const active = k.status === 'active';
  const ride = k.extras?.find((x) => x.$type.endsWith('#rideStatus')) as { status?: string; vehicle?: string } | undefined;
  return (
    <section className="stack">
      <h1>{t('ticketTitle')}</h1>
      <article className="ticket">
        <div className="ticket-head">
          <div className="stack-4">
            <span className="lbl">{k.provider.name}</span>
            <b>{k.summary}</b>
            <span className="small">{who}</span>
          </div>
        </div>
        <div className="ticket-body">
          <div className="ticket-part">
            <div className="stack-8" style={{ flex: 1, minWidth: 0 }}>
              {k.legs && k.legs.length > 0 && (
                <ul className="timeline">
                  {k.legs.flatMap((l, i) => [
                    <li key={`${i}d`}><span className="t">{l.departure ? hm(l.departure) : ''}</span>{l.from}{l.line ? ` · ${l.line}` : ''}</li>,
                    <li key={`${i}a`}><span className="t">{l.arrival ? hm(l.arrival) : ''}</span>{l.to}</li>,
                  ])}
                </ul>
              )}
              {k.validFrom && <span className="small">{!k.validUntil || day(k.validUntil, lang) === day(k.validFrom, lang) ? t('ticketValidOn', { day: day(k.validFrom, lang) }) : t('ticketValid', { from: day(k.validFrom, lang), until: day(k.validUntil, lang) })}</span>}
              <span className={`chip${active ? ' ok' : ''}`} style={{ alignSelf: 'flex-start' }}>{statusLine(k, t)}</span>
              {active && ride?.status && <span className="chip od" style={{ alignSelf: 'flex-start' }}>{t(`status_${ride.status}` as Key)}{ride.vehicle ? ` · ${ride.vehicle}` : ''}</span>}
              {active && k.barcode ? (
                <div className="qrs">
                  <figure>
                    <Qr value={k.barcode.data} label={`${t('showDriver')}: ${who}`} />
                    <figcaption className="xs stack-4"><span>{who}</span>{k.controlNumber ? <span className="subtle">{k.controlNumber}</span> : null}</figcaption>
                  </figure>
                </div>
              ) : null}
              {k.price && <span className="small subtle">{chf(k.price.amount)}</span>}
            </div>
          </div>
        </div>
      </article>
      {until && <p className="small subtle">{t('ticketLinkUntil', { date: day(until, lang) })}</p>}
    </section>
  );
}

/** "Active", or who cancelled it and why. */
export function statusLine(k: { status?: string; cancelledBy?: string; cancelReason?: string; provider?: { name: string } }, t: (k: Key, v?: Record<string, string | number>) => string, provider = k.provider?.name ?? '') {
  if (!k.status || k.status === 'active') return t('ticketActive');
  if (k.status === 'cancelled' && k.cancelledBy === 'operator') {
    return `${t('ticketCancelledBy', { provider })}${k.cancelReason ? ` · ${t(`cancelReason_${k.cancelReason}` as Key)}` : ''}`;
  }
  if (k.status === 'used') return t('ticketUsed');
  return t('ticketRefunded');
}
