import { useEffect, useState } from 'react';
import { api, type BasketView, type Catalogue, type CatalogueProduct } from '../api';
import { Link, useApp } from '../App';
import { Calendar } from './Fields';
import { chf, ddmmyyyy, zurichNow } from '../format';
import type { Key } from '../i18n';

/**
 * SBB products without a trip (SMAPI non-trip offers): the catalogue cards, the page that picks the day, class and
 * duration, and how a basket and an order show them. Bought for the whole party, one ticket per traveller.
 */

type Group = CatalogueProduct['group'];
const GROUPS: Group[] = ['day-pass', 'saver-day-pass', 'swiss-travel-pass'];
type Segment = BasketView['segments'][number];

/** Catalogue: one card per product (the Swiss Travel Pass once, for its three durations). */
export function SbbProducts({ cat }: { cat: Catalogue }) {
  const { t } = useApp();
  if (!cat.sbbProducts?.length) return null;
  return (
    <section className="card card-pad" id="sbb">
      <div className="stack-4">
        <h2>{t('sbbTitle')}</h2>
        <span className="small muted">{t('sbbSub')}</span>
      </div>
      <div className="passes">
        {GROUPS.map((g) => {
          const list = cat.sbbProducts.filter((p) => p.group === g);
          if (!list.length) return null;
          const low = Math.min(...list.map((p) => p.halfFare?.[0] ?? p.price[0]));
          return (
            <div key={g} className="passcard sbb">
              <span className="lbl">SBB</span>
              <b>{t(`grp_${g}` as Key)}</b>
              <span className="small muted">{t(`grpText_${g}` as Key)}</span>
              <div className="spread">
                <b className="tab">{t('prodFrom', { price: chf(low) })}</b>
                <Link to={`/sbb/${g}`} className="cta2 cta-s">{t('passBuy')}</Link>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Pick the first day, the class (and the Swiss Travel Pass's duration); the basket then asks for the travellers. */
export function SbbProductPage({ group }: { group: string }) {
  const { t, lang, go } = useApp();
  const [list, setList] = useState<CatalogueProduct[] | null>(null);
  const [code, setCode] = useState('');
  const [cls, setCls] = useState<1 | 2>(2);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.catalogue().then((c) => {
      const l = (c.sbbProducts ?? []).filter((p) => p.group === group);
      setList(l);
      if (l[0]) {
        setCode(l[0].product);
        setDate(addDays(zurichNow().date, l[0].minDaysAhead));
      }
    }).catch((e: Error) => setErr(e.message));
  }, [group]);

  if (err && !list) return <div className="notice warn">{t('error', { msg: err })}</div>;
  if (!list) return <p className="muted loading">{t('loading')}</p>;
  const p = list.find((x) => x.product === code);
  if (!p) return <div className="notice warn">{t('error', { msg: group })}</div>;
  const today = zurichNow().date;
  const min = addDays(today, p.minDaysAhead);
  const max = addDays(today, p.maxDaysAhead);
  const i = cls === 2 ? 0 : 1;
  const g = p.group;

  async function buy() {
    setBusy(true);
    setErr('');
    try {
      const b = await api.buyProduct({ product: p!.product, date, travelClass: cls, lang });
      go(`/basket/${b.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Price per person by age and card, as SBB publishes them (the basket prices each traveller).
  const rows: [Key, string][] = g === 'swiss-travel-pass'
    ? [['prodAdult', chf(p.price[i])], ['prodYouth', chf(p.youth![i])], ['prodChildFree', t('prodFree')], ['prodUnder6', t('prodFree')]]
    : [
        ...(p.needsHalfFare ? [['prodAdultHalf', chf(p.price[i])] as [Key, string]] : [['prodAdult', chf(p.price[i])] as [Key, string], ['prodAdultHalf', chf(p.halfFare![i])] as [Key, string]]),
        ['prodChild', chf(p.child![i])],
        ['prodJunior', t('prodFree')],
        ['prodUnder6', t('prodFree')],
        ['prodGa', t('prodIncluded')],
      ];
  const ok = date >= min && date <= max;
  return (
    <>
      <div className="stack-4">
        <Link to="/#sbb" className="small">{t('sbbTitle')}</Link>
        <h1>{t(`grp_${g}` as Key)}</h1>
        <p className="muted" style={{ margin: 0 }}>{t(`grpText_${g}` as Key)}</p>
      </div>
      <div className="cols">
        <section className="col-main card card-pad">
          {list.length > 1 && (
            <div className="field">{t('prodDuration')}
              <div className="seg" role="group">
                {list.map((x) => (
                  <button key={x.product} type="button" aria-pressed={x.product === code} onClick={() => setCode(x.product)}>{t('prodDays', { n: x.days })}</button>
                ))}
              </div>
            </div>
          )}
          <div className="field">
            <span>{p.days > 1 ? t('passStart') : t('prodDay')}</span>
            <div className="passcal"><Calendar labels={{ prev: t('prevMonth'), next: t('nextMonth') }} value={date} onChange={setDate} lang={lang} min={min} max={max} range={p.days} /></div>
          </div>
          <div className="field">{t('prodClass')}
            <div className="seg" role="group">
              <button type="button" aria-pressed={cls === 2} onClick={() => setCls(2)}>{t('prodClass2')}</button>
              <button type="button" aria-pressed={cls === 1} onClick={() => setCls(1)}>{t('prodClass1')}</button>
            </div>
          </div>
          <div className="stack-8">
            <span className="lbl">{t('prodPrices')}</span>
            {rows.map(([k, v]) => (
              <div key={k} className="sumline"><span>{t(k)}</span><span className="tab">{v}</span></div>
            ))}
          </div>
          <span className="small muted">{t(`prodRefund_${g}` as Key)}</span>
          <span className="xs subtle">{t('prodSource')}</span>
        </section>
        <aside className="col-side card card-pad">
          <h2>{t('summary')}</h2>
          <div className="sumline"><span>{t(`prod_${p.product}` as Key)}, {t(cls === 2 ? 'prodClass2' : 'prodClass1')}</span></div>
          {ok && <span className="small muted">{productValidity(date, p.days, t)}</span>}
          <div className="sumtotal"><span>{t(p.needsHalfFare ? 'prodAdultHalf' : 'prodAdult')}</span><span className="tab">{chf(p.price[i])}</span></div>
          {err && <div className="notice warn">{err}</div>}
          <button type="button" className="cta wide" disabled={busy || !ok} onClick={() => void buy()}>{t('prodContinue')}</button>
        </aside>
      </div>
    </>
  );
}

/** "Valid 18.12.2026 until 05:00 the next morning", or from the first to the last day. */
function productValidity(day: string, days: number, t: (k: Key, v?: Record<string, string | number>) => string): string {
  const from = `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;
  if (days === 1) return t('prodUntil5', { from });
  const last = addDays(day, days - 1);
  return t('prodUntil5Days', { from, to: `${last.slice(8, 10)}.${last.slice(5, 7)}.${last.slice(0, 4)}` });
}

/** Validity of a product segment, from the gateway's dates (it ends 05:00 after the last day). */
export function segmentValidity(s: Segment, t: (k: Key, v?: Record<string, string | number>) => string): string {
  const p = s.product!;
  const from = ddmmyyyy(p.validFrom);
  if (!p.validUntil) return from;
  const last = ddmmyyyy(new Date(Date.parse(p.validUntil) - 6 * 3600_000).toISOString());
  return last === from ? t('prodUntil5', { from }) : t('prodUntil5Days', { from, to: last });
}

/** The product's name and class, e.g. "Day Pass · 2nd class". */
export const productTitle = (s: Segment, t: (k: Key) => string) => `${t(`prod_${s.product!.code}` as Key)} · ${t(s.product!.travelClass === 1 ? 'prodClass1' : 'prodClass2')}`;
