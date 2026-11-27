import type { CommuteOption, CompareResult, PricedProduct } from '@pendular/engine/types';
import { carNote } from '@web/lib/carNote.js';
import { chf } from '@web/lib/format.js';
import { asBase, Rich, useI18n } from '../i18n/index.js';
import { allZonesOffer, componentLabel, flexGroups, headTicket, otherProducts, productName, ticketDetail } from '../lib/tickets.js';

/** Prices of another year than the coming timetable year: said next to the product, in few words. */
function PriceYear({ product }: { product: PricedProduct }) {
  const { t } = useI18n();
  return product.priceYear ? <small> · {t('network.priceYear', { year: product.priceYear })}</small> : null;
}

/** What one way costs in a year: the ticket to buy, the other costs, and what would change them. */
export function CostTab({ result, option: o, daysSearched }: { result: CompareResult; option: CommuteOption; daysSearched: number }) {
  const { t, lang } = useI18n();
  const best = o.cost.products[0];
  const others = otherProducts(o.cost.products);
  const estimated = best?.provenance === 'estimated';
  const byKm = best?.components.some((c) => typeof c.params?.km === 'number');
  const flex = result.flexibleWork;
  const flexOption = flex && result.options.find((x) => x.id === flex.optionId);
  // The table by days at work is that of one ticket: shown with the ways that need that ticket.
  const showFlex = !!flex && !!flexOption?.fareKey && flexOption.fareKey === o.fareKey;
  const zones = allZonesOffer(o);
  const assumptions = o.kind === 'car' ? carNote(result.stamp.car, asBase(t)) : null;
  const discount = best?.components.some((c) => c.key.endsWith('vaudDiscount')) ? t('cost.vaudDiscount') : '';
  return (
    <div className="cost">
      <section>
        <h3>{t('cost.h')}</h3>
        <ul className="lines">
          {best && (
            <li>
              <span>
                <strong>
                  {headTicket(best, t)}
                  <PriceYear product={best} />
                </strong>
                <span className="line-sub">{[t('cost.buy'), best.yearly > 0 ? `${t('det.perMonth', { chf: chf(best.yearly / 12, lang) })}.` : '', discount ? `${discount}.` : ''].filter(Boolean).join(' ')}</span>
              </span>
              <span className="amount">{chf(best.yearly, lang)}</span>
            </li>
          )}
          {o.cost.extras.map((c, i) => (
            <li key={i}>
              <span>
                <strong>{componentLabel(c, t, lang)}</strong>
              </span>
              <span className="amount">{chf(c.yearly, lang)}</span>
            </li>
          ))}
          <li className="total">
            <span>{t('cost.total')}</span>
            <span className="amount">{chf(o.cost.yearly, lang)}</span>
          </li>
        </ul>
        {estimated && best && <p className="note">{best.priceYear ? t('ticket.estimateYear', { year: best.priceYear, network: best.network ?? '' }) : byKm ? t('ticket.estimateKm') : t('ticket.estimate')}</p>}
        {assumptions && <p className="note">{assumptions}</p>}
        {others.length > 0 && (
          <details className="fold">
            <summary>{t('ticket.others', { n: others.length })}</summary>
            <ul className="lines is-small">
              {others.map((p) => (
                <li key={p.kind}>
                  <span>
                    <span>
                      {productName(p, t)}
                      <PriceYear product={p} />
                    </span>
                    <span className="line-sub">{ticketDetail(p, t, lang)}</span>
                  </span>
                  <span className="amount">{chf(p.yearly, lang)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {showFlex && (
        <section>
          <h3>{t('cost.flex.h')}</h3>
          <ul className="lines is-flex">
            {flexGroups(flex.rows).map((g) => {
              const yours = daysSearched >= g.from && daysSearched <= g.to;
              return (
                <li key={g.from} className={yours ? 'is-yours' : undefined}>
                  <span className="flex-days">
                    {g.from === g.to ? t('flex.days', { n: g.from }) : t('flex.daysRange', { from: g.from, to: g.to })}
                    {yours && <span className="tag">{t('flex.yours')}</span>}
                  </span>
                  <span className="flex-product">
                    {productName(g.row.product, t)}
                    <PriceYear product={g.row.product} />
                  </span>
                  <span className="amount">{chf(g.row.product.yearly, lang)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {zones && (
        <p className="aside">
          <Rich text={t('cost.allzones', { network: zones.all.network ?? 'Mobilis', month: chf(zones.extra / 12, lang), chf: chf(zones.all.yearly, lang) })} />
        </p>
      )}
    </div>
  );
}
