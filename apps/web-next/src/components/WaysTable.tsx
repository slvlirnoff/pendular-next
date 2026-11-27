import { useState } from 'react';
import type { CarAssumptions } from '@pendular/engine/types';
import { chf, duration, num } from '@web/lib/format.js';
import { groupRoute } from '@web/lib/groups.js';
import { useI18n, type K } from '../i18n/index.js';
import { bestOf, SORTS, VISIBLE_ROWS, visibleRows, type Family, type FamilyId, type Row, type SortKey } from '../lib/families.js';
import { rowText } from '../lib/rows.js';
import { ArrowDown } from './Icons.js';
import { LineChain } from './LineChain.js';

const FAMILY: Record<FamilyId, { label: K; icon: string }> = {
  transit: { label: 'cat.transit', icon: 'train-small' },
  bikeRide: { label: 'cat.bikeRide', icon: 'bicycle-small' },
  parkRide: { label: 'fam.parkRide', icon: 'park-and-rail-small' },
  active: { label: 'cat.active', icon: 'walk-small' },
  car: { label: 'cat.car', icon: 'car-small' },
};
const BEST: Record<SortKey, K> = { cost: 'tbl.cheapest', time: 'tbl.fastest', co2: 'tbl.lowest' };

/**
 * Every way to work in one table: a block per way of travelling, a line per ticket, the three
 * figures side by side. The column the table is ordered by draws its values as bars.
 */
export function WaysTable(props: { families: Family[]; sort: SortKey; onSort: (s: SortKey) => void; selected: string | null; onSelect: (id: string) => void; car?: CarAssumptions }) {
  const { t, lang } = useI18n();
  const { families: fams, sort } = props;
  const [open, setOpen] = useState<Set<FamilyId>>(new Set());
  const rows = fams.flatMap((f) => f.rows);
  const best = bestOf(fams);
  const max = Math.max(...rows.map((r) => r[sort]), 1);
  const value = (r: Row, k: SortKey) => (k === 'cost' ? chf(r.cost, lang) : k === 'time' ? duration(r.time) : `${num(r.co2, lang)} kg`);
  const toggle = (id: FamilyId) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section className="ways" aria-labelledby="ways-h">
      <h2 id="ways-h">{t('tbl.title', { n: rows.length })}</h2>
      <div className={`table card sort-${sort}`}>
        <div className="table-head" role="group" aria-label={t('list.sort')}>
          <span className="th-label">{t('list.sort')}</span>
          {SORTS.map((k) => (
            <button key={k} type="button" className={`th th-${k}`} aria-pressed={sort === k} onClick={() => props.onSort(k)}>
              <span className="th-long">{t(`tbl.${k}`)}</span>
              <span className="th-short">{t(`sort.${k}`)}</span>
              {sort === k && <ArrowDown />}
            </button>
          ))}
        </div>
        {fams.map((f) => {
          const shown = visibleRows(f, open.has(f.id), props.selected);
          const hidden = f.rows.filter((r) => !shown.includes(r));
          return (
            <div className="family" key={f.id}>
              <h3 className="family-head">
                <img src={`/icons/sbb/${FAMILY[f.id].icon}.svg`} alt="" width={20} height={20} />
                {t(FAMILY[f.id].label)}
              </h3>
              <ul className="rows">
                {shown.map((r) => {
                  const o = groupRoute(r.group, props.selected);
                  const on = r.group.routes.some((x) => x.id === props.selected);
                  const text = rowText(r.group, o, t, lang, props.car);
                  return (
                    <li key={r.group.key}>
                      <button type="button" className={on ? 'row is-selected' : 'row'} aria-pressed={on} onClick={() => props.onSelect(o.id)}>
                        <span className="row-way">
                          <LineChain lead={text.lead} legs={text.legs} tail={text.tail} />
                          <span className="row-sub">{text.sub}</span>
                          {text.warn && <span className="row-warn warn">{text.warn}</span>}
                        </span>
                        {SORTS.map((k) => (
                          <span key={k} className={`cell cell-${k}${k === sort ? ' is-sorted' : ''}`}>
                            <span className="cell-value">{value(r, k)}</span>
                            {k === sort ? (
                              <span className="bar" aria-hidden="true">
                                <span style={{ width: `${Math.max(2, Math.round((r[k] / max) * 100))}%` }} />
                              </span>
                            ) : (
                              best[k] === r.group.key && rows.length > 1 && <span className="cell-best">{t(BEST[k])}</span>
                            )}
                          </span>
                        ))}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {f.rows.length > VISIBLE_ROWS &&
                (open.has(f.id) ? (
                  <button type="button" className="link-button family-more" onClick={() => toggle(f.id)}>
                    {t('tbl.fewer')}
                  </button>
                ) : (
                  hidden.length > 0 && (
                    <button type="button" className="link-button family-more" onClick={() => toggle(f.id)}>
                      {t('tbl.more', { n: hidden.length, value: value(hidden[0]!, sort) })}
                    </button>
                  )
                ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
