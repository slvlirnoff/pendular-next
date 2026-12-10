import { useEffect, useState } from 'react';
import { companyConfigOf, slotListProblems, type CarPark, type Localized, type SlotType } from '@pareto/parking';
import type { CarParkInput, CompanySetup } from '@pareto/parking/contract';
import { TimeField, useI18n } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';

/**
 * The slots a car park sells (Cyprien 10 Dec: slots belong to the car park, not the company). A slot
 * either has its own hours or is linked to a shift of the car park's site, and then takes the shift's
 * hours; a shift slot is for that shift's workers unless "open to everyone" is ticked.
 */
export function CarParkSlots({ c, park }: { c: CompanySetup; park: CarPark }) {
  const { t, lang, l } = useI18n();
  const ro = useReadOnly();
  const company = companyConfigOf(c.company).slotTypes;
  const start = () => (park.slots?.length ? park.slots : company.filter((s) => !s.carParkIds || s.carParkIds.includes(park.id))).map((s) => ({ ...s, label: { ...s.label } }));
  const [slots, setSlots] = useState<SlotType[]>(start);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  useEffect(() => {
    setSlots(start());
    setDirty(false);
  }, [park]);
  const site = c.sites.find((s) => s.id === park.siteId);
  const shifts = site?.shifts ?? [];
  const edit = (next: SlotType[]) => {
    setSlots(next);
    setDirty(true);
    setSaved(false);
  };
  const set = (i: number, p: Partial<SlotType>) => edit(slots.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const hoursOf = (s: SlotType) => {
    const sh = s.shiftId ? shifts.find((x) => x.id === s.shiftId) : undefined;
    return sh ? { from: sh.start, to: sh.end } : { from: s.from, to: s.to };
  };
  const problems = slotListProblems(
    slots.map((s) => ({ ...s, ...hoursOf(s) })),
    [park],
  );
  const missingShifts = shifts.filter((sh) => !slots.some((s) => s.shiftId === sh.id));
  const others = c.carParks.filter((x) => x.id !== park.id && x.slots?.length);
  const newId = () => {
    let n = slots.length + 1;
    while (slots.some((s) => s.id === `slot${n}`)) n++;
    return `slot${n}`;
  };
  const save = async () => {
    const pools = c.pools.filter((p) => p.carParkId === park.id).map(({ id: _id, carParkId: _cp, ...rest }) => rest);
    const { id: _id, ...rest } = park;
    // Linked slots keep the shift's hours, so a later change of the shift follows.
    const body: CarParkInput = { ...rest, slots: slots.map((s) => ({ ...s, ...hoursOf(s), carParkIds: undefined })).map(({ carParkIds: _c, ...s }) => s), pools };
    if (await run('PUT /api/carparks/:id', { params: { id: park.id }, body })) {
      setDirty(false);
      setSaved(true);
    }
  };
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }} aria-label={t('d.cps.title')} onClick={(e) => e.stopPropagation()}>
      <h3 style={{ margin: 0 }}>{t('d.cps.title')}</h3>
      <table className="pd-table">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotLabel')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotShift')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.cps.hours')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotWeight')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.cps.who')}</th>
            {ro ? null : <th />}
          </tr>
        </thead>
        <tbody>
          {slots.map((s, i) => {
            const h = hoursOf(s);
            return (
              <tr key={i}>
                <td>
                  {ro ? (
                    l(s.label)
                  ) : (
                    <input className="dk-input" value={s.label[lang] ?? s.label.fr ?? ''} aria-label={t('d.onb.slotLabel')} onChange={(e) => set(i, { label: { ...s.label, [lang]: e.target.value } as Localized })} />
                  )}
                </td>
                <td>
                  <select className="pd-select" value={s.shiftId ?? ''} aria-label={t('d.onb.slotShift')} disabled={ro || s.id === 'full'} onChange={(e) => set(i, e.target.value ? { shiftId: e.target.value } : { shiftId: undefined, openToAll: undefined })}>
                    <option value="">{t('d.cps.noShift')}</option>
                    {shifts.map((sh) => (
                      <option key={sh.id} value={sh.id}>
                        {l(sh.name)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {s.shiftId ? (
                    <span>
                      {h.from}–{h.to} <span className="pd-k">{t('d.cps.fromShift')}</span>
                    </span>
                  ) : (
                    <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <TimeField className="dk-input" value={s.from} aria-label={t('d.onb.slotFrom')} disabled={ro} onChange={(e) => set(i, { from: e.target.value })} />
                      <TimeField className="dk-input" value={s.to} aria-label={t('d.onb.slotTo')} disabled={ro} onChange={(e) => set(i, { to: e.target.value })} />
                    </span>
                  )}
                  {h.to <= h.from ? <span className="pd-k"> {t('d.onb.slotNextDay')}</span> : null}
                </td>
                <td>
                  <input className="dk-input" type="number" min={0.05} max={2} step={0.05} style={{ width: 70 }} value={s.weight} aria-label={t('d.onb.slotWeight')} disabled={ro} onChange={(e) => set(i, { weight: Number(e.target.value) })} />
                </td>
                <td>
                  {s.shiftId ? (
                    <label className="pd-k">
                      <input type="checkbox" disabled={ro} checked={!!s.openToAll} onChange={(e) => set(i, { openToAll: e.target.checked || undefined })} /> {t('d.cps.openToAll')}
                    </label>
                  ) : (
                    <span className="pd-k">{t('d.cps.everyone')}</span>
                  )}
                </td>
                {ro ? null : (
                  <td>
                    {s.id === 'full' ? null : (
                      <button type="button" className="pd-btn dk-link" onClick={() => edit(slots.filter((_, k) => k !== i))}>
                        {t('d.onb.slotRemove')}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {problems.length ? (
        <ul className="pd-error" style={{ margin: 0, paddingLeft: 18 }}>
          {problems.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {ro ? null : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="pd-btn dk-small" onClick={() => edit([...slots, { id: newId(), label: { fr: '', en: '', de: '', it: '' }, from: '08:00', to: '12:00', weight: 0.5 }])}>
            {t('d.onb.slotAdd')}
          </button>
          {missingShifts.length ? (
            <button
              type="button"
              className="pd-btn dk-small"
              onClick={() => edit([...slots, ...missingShifts.map((sh): SlotType => ({ id: slots.some((s) => s.id === sh.id) ? `${sh.id}-shift` : sh.id, label: { ...sh.name } as Localized, from: sh.start, to: sh.end, weight: 1, shiftId: sh.id }))])}
            >
              {t('d.onb.slotFromShifts', { n: missingShifts.length })}
            </button>
          ) : null}
          {others.length ? (
            <select
              className="pd-select"
              aria-label={t('d.cps.copy')}
              value=""
              onChange={(e) => {
                const from = others.find((x) => x.id === e.target.value);
                // Shift links to shifts this site lacks are dropped (the slot keeps its hours).
                if (from) edit(from.slots!.map((s) => (s.shiftId && !shifts.some((x) => x.id === s.shiftId) ? { ...s, shiftId: undefined, openToAll: undefined } : { ...s })));
              }}
            >
              <option value="">{t('d.cps.copy')}</option>
              {others.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className="pd-btn pri dk-small" disabled={busy || !dirty || problems.length > 0} onClick={save}>
            {t('d.cps.save')}
          </button>
          {error ? <span className="pd-error">{error}</span> : saved ? <span className="pd-k" role="status">{t('d.onb.saved')}</span> : null}
        </div>
      )}
    </section>
  );
}
