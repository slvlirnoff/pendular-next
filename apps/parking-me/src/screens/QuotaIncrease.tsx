/**
 * P4 (X0, Cyprien Q1): under the quota line of E4 Book, "Ask for a higher quota": how many days a
 * month, from when to when, and why; the mobility desk decides. A granted increase shows instead.
 */
import { useState } from 'react';
import type { QuotaStatus } from '@pareto/parking/contract';
import { addDays, lastOfMonth } from '@pareto/parking/dates';
import { useI18n } from '@pareto/parking-ui';
import { sayDay, useAct } from '../lib/ui.js';

export function QuotaIncreaseAsk({ status, offerId, today }: { status: QuotaStatus | undefined; offerId: string | undefined; today: string }) {
  const { t, lang } = useI18n();
  const { busy, error, run } = useAct();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const per = status?.perMonth ?? null;
  const [asked, setAsked] = useState<number>((per ?? 0) + 4);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(lastOfMonth(addDays(today, 62).slice(0, 7)));
  const [reason, setReason] = useState('');
  if (!status || per === null || !offerId) return null;
  if (status.increase) return <span className="pd-k">{t('m.qi.raised', { n: status.increase.perMonth, date: sayDay(status.increase.until, lang) })}</span>;
  if (sent) return <span className="pd-k" role="status">{t('m.qi.sent')}</span>;
  if (!open)
    return (
      <button type="button" className="pd-btn dk-link" style={{ alignSelf: 'flex-start', padding: 0, minHeight: 0, border: 0, background: 'none', textDecoration: 'underline', color: 'var(--accent-dark)' }} onClick={() => setOpen(true)}>
        {t('m.qi.ask')}
      </button>
    );
  const ok = asked > per && asked <= 31 && from <= to && to >= today && reason.trim().length > 0;
  return (
    <form
      className="pd-card"
      style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12 }}
      onSubmit={(e) => {
        e.preventDefault();
        void run((c) => c.call('POST /api/me/quota-increase', { body: { offerId, askedPerMonth: asked, period: { from, to }, reason: reason.trim() } }), () => setSent(true));
      }}
    >
      <b>{t('m.qi.title')}</b>
      <span className="pd-k">{t('m.qi.now', { n: per })}</span>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span>{t('m.qi.days')}</span>
        <input type="number" min={per + 1} max={31} value={asked} onChange={(e) => setAsked(Number(e.target.value))} style={{ width: 70 }} />
      </label>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="pd-k">{t('m.qi.from')}</span>
          <input type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="pd-k">{t('m.qi.to')}</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="pd-k">{t('m.qi.why')}</span>
        <textarea rows={2} value={reason} placeholder={t('m.qi.whyPh')} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error ? <span className="pd-error">{error}</span> : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="pd-btn pri" disabled={busy || !ok}>
          {t('m.qi.send')}
        </button>
        <button type="button" className="pd-btn" onClick={() => setOpen(false)}>
          {t('m.qi.cancel')}
        </button>
      </div>
    </form>
  );
}
