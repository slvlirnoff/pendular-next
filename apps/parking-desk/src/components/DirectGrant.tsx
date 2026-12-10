/**
 * B3 (Cyprien, 10 Dec): the desk grants something to a person in one step from the person page:
 * pick what (parking permit, PT subsidy, …), where and for how long, optionally the call or e-mail
 * behind it, then "Grant". Under the hood: a request made by the desk for the person (it is never
 * ranked or refused by the rules: the desk decides it) and the grant with these terms, in one go.
 * The rules' checks show as information, they do not block the desk.
 */
import { useEffect, useMemo, useState } from 'react';
import type { OnBehalfCheck } from '@pareto/parking/contract';
import type { ContactChannel, Employee, IsoDate, Offer } from '@pareto/parking/types';
import { addDays } from '@pareto/parking/dates';
import { DateField, formatChf, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany, useReadOnly } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';
import { tr } from '../lib/task.js';
import { isSubsidyOffer, subsidyRule } from '../lib/subsidy.js';
import { CheckLine } from './LogContact.js';

const CHANNELS: (ContactChannel | 'none')[] = ['none', 'phone', 'email', 'desk', 'teams', 'letter'];
const NO_OFFERS: Offer[] = [];

/** What the desk can grant directly: everything but days, visitors, releases and carpool (a crew is needed). */
export const GRANTABLE = (o: Offer) => o.active && o.type !== 'occasional' && o.type !== 'visitor' && o.type !== 'release' && o.type !== 'carpool';

/** Default period for an offer granted today: the year for yearly things, a month for a monthly permit. */
export function defaultPeriod(o: Offer | undefined, today: IsoDate): { from: IsoDate; to: IsoDate } {
  const endOfYear = `${today.slice(0, 4)}-12-31`;
  if (!o) return { from: today, to: endOfYear };
  if (o.type === 'monthlyPermit') return { from: today, to: addDays(addMonth(today), -1) };
  return { from: today, to: endOfYear };
}

function addMonth(d: IsoDate): IsoDate {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

export function DirectGrant({ employee, offerId: firstOffer, onClose }: { employee: Employee; offerId?: string; onClose(): void }) {
  const { t, l, lang } = useI18n();
  const { client, refresh, demoNow } = useApi();
  const company = useCompany();
  const readOnly = useReadOnly();
  const offersRes = useRoute('GET /api/offers', {});
  const all: Offer[] = offersRes.state === 'ok' ? offersRes.data.offers : NO_OFFERS;
  const offers = useMemo(() => all.filter((o) => GRANTABLE(o) && o.siteIds.includes(employee.siteId)), [all, employee.siteId]);
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const { run, busy, error, setError } = useAction();

  const [offerId, setOfferId] = useState(firstOffer ?? '');
  const offer = offers.find((o) => o.id === offerId) ?? offers[0];
  const period = defaultPeriod(offer, today);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const start = from || period.from;
  const end = to || period.to;
  // A subsidy or budget is an amount, not a place.
  const subsidy = isSubsidyOffer(offer);
  const rule = subsidy ? subsidyRule(t, offer, lang) : '';
  const [amount, setAmount] = useState('');
  const amountChf = Number(amount.replace(',', '.'));
  const hasAmount = subsidy && !!amount.trim() && Number.isFinite(amountChf) && amountChf >= 0;
  const carParks = subsidy ? [] : (company?.carParks ?? []).filter((c) => offer?.carParkIds.includes(c.id));
  const [carParkId, setCarParkId] = useState('');
  const park = carParks.some((c) => c.id === carParkId) ? carParkId : (carParks.find((c) => c.siteId === employee.siteId)?.id ?? carParks[0]?.id ?? '');
  const [space, setSpace] = useState('');
  const [channel, setChannel] = useState<ContactChannel | 'none'>('none');
  const [summary, setSummary] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string[] | null>(null);

  // The rules' checks, as information (the desk may grant anyway).
  const [check, setCheck] = useState<OnBehalfCheck | null>(null);
  useEffect(() => {
    let live = true;
    setCheck(null);
    if (!offer) return;
    client
      .call('GET /api/desk/people/:id/check', { params: { id: employee.id }, query: { offerId: offer.id, from: start, to: end, ...(park ? { carParkId: park } : {}) } })
      .then((c) => live && setCheck(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, employee.id, offer, start, end, park]);

  const pick = (id: string) => {
    setOfferId(id);
    setFrom('');
    setTo('');
    setAmount('');
  };
  const name = `${employee.firstName} ${employee.lastName}`;
  const cpName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;
  const chf = offer?.price ? (park ? (offer.price.byCarPark?.[park] ?? offer.price.chf) : offer.price.chf) : 0;
  const price = offer?.price && chf ? t('d.b3.grant.price', { chf: formatChf(chf, lang), unit: t(`d.b3.unit.${offer.price.unit}`) }) : '';
  const sentence = offer
    ? t('d.b3.grant.sentence', { name: employee.firstName, offer: hasAmount ? `${l(offer.name)} (${formatChf(amountChf, lang)})` : l(offer.name), where: park ? `, ${cpName(park)}${space.trim() ? ` ${space.trim()}` : ''}` : '', from: fmtDate(start, lang), to: fmtDate(end, lang), price })
    : '';

  const grant = async () => {
    setError(null);
    if (!offer) return;
    if (channel !== 'none' && !summary.trim()) return setError(t('d.b3.grant.summaryNeeded'));
    if (end < start) return setError(t('d.b3.grant.dates'));
    const contact = channel === 'none' ? null : await run('POST /api/desk/contacts', { body: { employeeId: employee.id, channel, summary: summary.trim() } }, { refresh: false });
    if (channel !== 'none' && !contact) return;
    const req = await run('POST /api/desk/people/:id/requests', { params: { id: employee.id }, body: { offerId: offer.id, period: { from: start, to: end }, ...(park ? { carParkId: park } : {}), ...(contact ? { contactId: contact.id } : {}) } }, { refresh: false });
    if (!req) return;
    const res = await run('POST /api/desk/decide', { body: { requestIds: [req.id], decision: 'grant', terms: { ...(park ? { carParkId: park } : {}), ...(park && space.trim() ? { space: space.trim() } : {}), ...(hasAmount ? { subsidyChf: amountChf } : {}), from: start, to: end }, ...(reason.trim() ? { reason: reason.trim() } : {}) } }, { refresh: false });
    refresh();
    if (!res) return;
    setDone([...(res.done ?? []).map((x) => tr(t, x.text)), ...res.rejected.map((x) => x.why)]);
  };

  const field = (label: string, input: React.ReactNode) => (
    <label className="dk-field">
      <span className="pd-k">{label}</span>
      {input}
    </label>
  );

  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="b3-grant-title" onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="direct-grant">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h2 id="b3-grant-title" style={{ margin: 0, fontSize: 18 }}>
            {t('d.b3.grant.title', { name })}
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={onClose} aria-label={t('d.p2.close')}>
            ✕
          </button>
        </div>
        {done ? (
          <>
            <div className="dk-note" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>{t('d.saved')}</b>
              {done.map((x, i) => (
                <span key={i}>{x}</span>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="pd-btn pri" onClick={onClose}>
                {t('d.b3.grant.close')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="dk-grid2">
              {field(
                t('d.b3.grant.what'),
                <select className="pd-select" value={offer?.id ?? ''} onChange={(e) => pick(e.target.value)} data-testid="direct-grant-offer">
                  {offers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {l(o.name)}
                    </option>
                  ))}
                </select>,
              )}
              {carParks.length
                ? field(
                    t('d.p2.carPark'),
                    <select className="pd-select" value={park} onChange={(e) => setCarParkId(e.target.value)}>
                      {carParks.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>,
                  )
                : null}
              {field(t('d.p2.from'), <DateField className="dk-input" value={start} onChange={(e) => setFrom(e.target.value)} />)}
              {field(t('d.p2.to'), <DateField className="dk-input" value={end} min={start} onChange={(e) => setTo(e.target.value)} />)}
              {subsidy ? field(t('d.b3.terms.amount'), <input className="dk-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={rule || t('d.b3.terms.amountPh')} data-testid="direct-grant-amount" />) : null}
              {carParks.length ? field(t('d.b3.grant.space'), <input className="dk-input" value={space} onChange={(e) => setSpace(e.target.value)} placeholder={t('d.b3.grant.spacePh')} />) : null}
            </div>
            {field(t('d.task.reason', { name: employee.firstName }), <textarea className="dk-input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('d.b3.grant.reasonPh')} />)}
            <fieldset className="dk-plain" style={{ gap: 6 }}>
              <legend className="pd-k">{t('d.b3.grant.source')}</legend>
              <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {CHANNELS.map((c) => (
                  <button key={c} type="button" className="dk-chip" aria-pressed={channel === c} onClick={() => setChannel(c)}>
                    {c === 'none' ? t('d.b3.ch.none') : t(`d.p2.ch.${c}`)}
                  </button>
                ))}
              </span>
              {channel !== 'none' ? <textarea className="dk-input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder={t('d.p2.summaryHint')} aria-label={t('d.p2.summary')} /> : null}
            </fieldset>
            {check && check.lines.length ? (
              <div className="dk-note" aria-live="polite">
                <b>{check.eligible ? t('d.p2.checks') : t('d.b3.grant.rulesNotMet')}</b>
                <ul className="dk-sentences" style={{ margin: '4px 0 0' }}>
                  {check.lines.map((x, i) => (
                    <CheckLine key={i} line={x} offerName={(id) => l(all.find((o) => o.id === id)?.name) || id} carParkName={cpName} />
                  ))}
                </ul>
              </div>
            ) : null}
            {sentence ? <p style={{ margin: 0 }}>{sentence}</p> : null}
            {error ? <span className="pd-error">{error}</span> : null}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="pd-btn" onClick={onClose}>
                {t('d.p2.cancel')}
              </button>
              <button type="button" className="pd-btn pri" disabled={busy || readOnly || !offer} onClick={() => void grant()} data-testid="direct-grant-go">
                {t('d.b3.grant.go')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
