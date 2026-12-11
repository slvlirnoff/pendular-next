import { useState } from 'react';
import { companyConfigOf, slotListProblems, type CarPark, type Localized, type SlotType } from '@pareto/parking';
import type { CarParkInput, CompanySetup } from '@pareto/parking/contract';
import { CardHead, DataTable, FormActions, LANGS, Panel, TimeField, useI18n } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { useConfirm } from './ReasonPrompt.js';

/**
 * The slots a car park sells (Cyprien 10 Dec: slots belong to the car park, not the company). A slot
 * either has its own hours or is linked to a shift of the car park's site, and then takes the shift's
 * hours; a shift slot is for that shift's workers unless "open to everyone" is ticked.
 * Layout round 2 (M2, option A): a read list; Add a slot and a row's Change open a side panel, and each
 * change is saved on its own.
 */
export function CarParkSlots({ c, park }: { c: CompanySetup; park: CarPark }) {
  const { t, l } = useI18n();
  const ro = useReadOnly();
  const confirm = useConfirm();
  const company = companyConfigOf(c.company).slotTypes;
  const slots: SlotType[] = (park.slots?.length ? park.slots : company.filter((s) => !s.carParkIds || s.carParkIds.includes(park.id))).map((s) => ({ ...s, label: { ...s.label } }));
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const { run, error } = useAction();
  const site = c.sites.find((s) => s.id === park.siteId);
  const shifts = site?.shifts ?? [];
  const hoursOf = (s: SlotType) => {
    const sh = s.shiftId ? shifts.find((x) => x.id === s.shiftId) : undefined;
    return sh ? { from: sh.start, to: sh.end } : { from: s.from, to: s.to };
  };
  const missingShifts = shifts.filter((sh) => !slots.some((s) => s.shiftId === sh.id));
  const others = c.carParks.filter((x) => x.id !== park.id && x.slots?.length);
  const persist = (next: SlotType[]) => saveSlots(run, c, park, next, hoursOf);
  const remove = async (i: number) => {
    if (!(await confirm({ title: t('d.cps.removeQ', { name: l(slots[i]!.label) }), go: t('d.onb.slotRemove') }))) return;
    await persist(slots.filter((_, k) => k !== i));
  };
  return (
    <section className="pd-stack pd-stack-2" aria-label={t('d.cps.title')} onClick={(e) => e.stopPropagation()}>
      <CardHead title={t('d.cps.title')}>
        {ro ? null : (
          <>
            {missingShifts.length ? (
              <button type="button" className="pd-btn pd-btn-s" onClick={() => void persist([...slots, ...missingShifts.map((sh): SlotType => ({ id: slots.some((s) => s.id === sh.id) ? `${sh.id}-shift` : sh.id, label: { ...sh.name } as Localized, from: sh.start, to: sh.end, weight: 1, shiftId: sh.id }))])}>
                {t('d.onb.slotFromShifts', { n: missingShifts.length })}
              </button>
            ) : null}
            {others.length ? (
              <select
                className="pd-select pd-select-s"
                aria-label={t('d.cps.copy')}
                value=""
                onChange={async (e) => {
                  const from = others.find((x) => x.id === e.target.value);
                  if (!from || !(await confirm({ title: t('d.cps.copyQ', { from: from.name }), go: t('d.cps.copyGo') }))) return;
                  // Shift links to shifts this site lacks are dropped (the slot keeps its hours).
                  await persist(from.slots!.map((s) => (s.shiftId && !shifts.some((x) => x.id === s.shiftId) ? { ...s, shiftId: undefined, openToAll: undefined } : { ...s })));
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
            <button type="button" className="pd-btn pd-btn-s" onClick={() => setEditing('new')}>
              {t('d.onb.slotAdd')}
            </button>
          </>
        )}
      </CardHead>
      <DataTable
        rows={slots.map((s, i) => ({ s, i }))}
        rowKey={(x) => `${x.i}-${x.s.id}`}
        columns={[
          { key: 'label', head: t('d.onb.slotLabel'), cell: ({ s }) => l(s.label) || s.id },
          { key: 'shift', head: t('d.onb.slotShift'), cell: ({ s }) => (s.shiftId ? l(shifts.find((x) => x.id === s.shiftId)?.name) || s.shiftId : <span className="pd-k">{t('d.cps.noShift')}</span>) },
          {
            key: 'hours',
            head: t('d.cps.hours'),
            nowrap: true,
            cell: ({ s }) => {
              const h = hoursOf(s);
              return (
                <>
                  {h.from}–{h.to}
                  {h.to <= h.from ? <span className="pd-k"> {t('d.onb.slotNextDay')}</span> : null}
                </>
              );
            },
          },
          { key: 'weight', head: t('d.onb.slotWeight'), num: true, cell: ({ s }) => s.weight },
          { key: 'who', head: t('d.cps.who'), cell: ({ s }) => (s.shiftId && !s.openToAll ? t('d.cps.shiftOnly') : t('d.cps.everyone')) },
        ]}
        {...(ro
          ? {}
          : {
              actions: ({ s, i }: { s: SlotType; i: number }) => [
                { label: t('d.lay.change'), onClick: () => setEditing(i) },
                ...(s.id === 'full' ? [] : [{ label: t('d.onb.slotRemove'), danger: true, onClick: () => void remove(i) }]),
              ],
            })}
      />
      {error ? <p className="pd-error pd-m0">{error}</p> : null}
      {editing !== null ? <SlotForm c={c} park={park} slots={slots} index={editing === 'new' ? null : editing} shifts={shifts} hoursOf={hoursOf} onDone={() => setEditing(null)} /> : null}
    </section>
  );
}

type Run = ReturnType<typeof useAction>['run'];

async function saveSlots(run: Run, c: CompanySetup, park: CarPark, slots: SlotType[], hoursOf: (s: SlotType) => { from: string; to: string }): Promise<boolean> {
  const pools = c.pools.filter((p) => p.carParkId === park.id).map(({ id: _id, carParkId: _cp, ...rest }) => rest);
  const { id: _id, ...rest } = park;
  // Linked slots keep the shift's hours, so a later change of the shift follows.
  const body: CarParkInput = { ...rest, slots: slots.map((s) => ({ ...s, ...hoursOf(s) })).map(({ carParkIds: _c, ...s }) => s), pools };
  return !!(await run('PUT /api/carparks/:id', { params: { id: park.id }, body }));
}

function SlotForm({ c, park, slots, index, shifts, hoursOf, onDone }: { c: CompanySetup; park: CarPark; slots: SlotType[]; index: number | null; shifts: NonNullable<CompanySetup['sites'][number]['shifts']>; hoursOf(s: SlotType): { from: string; to: string }; onDone(): void }) {
  const { t, l } = useI18n();
  const { run, busy, error } = useAction();
  const [s, setS] = useState<SlotType>(() => {
    if (index !== null) return { ...slots[index]!, label: { ...slots[index]!.label } };
    let n = slots.length + 1;
    while (slots.some((x) => x.id === `slot${n}`)) n++;
    return { id: `slot${n}`, label: { fr: '', en: '', de: '', it: '' }, from: '08:00', to: '12:00', weight: 0.5 };
  });
  const set = (p: Partial<SlotType>) => setS((x) => ({ ...x, ...p }));
  const next = index === null ? [...slots, s] : slots.map((x, k) => (k === index ? s : x));
  const problems = slotListProblems(
    next.map((x) => ({ ...x, ...hoursOf(x) })),
    [park],
  );
  const h = hoursOf(s);
  const save = async () => {
    if (await saveSlots(run, c, park, next, hoursOf)) onDone();
  };
  return (
    <Panel
      title={index === null ? t('d.onb.slotAdd') : t('d.cps.change')}
      sub={park.name}
      onClose={onDone}
      testId="slot-form"
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : problems.length ? <span className="pd-error">{problems.join('; ')}</span> : null}>
          <button type="submit" form="slot-form" className="pd-btn pri" disabled={busy || problems.length > 0 || !l(s.label).trim()}>
            {t('d.onb.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="slot-form"
        className="pd-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="dk-grid2">
          {LANGS.map((lg) => (
            <label key={lg} className="dk-field">
              <span className="pd-k">{t('d.cps.nameIn', { lang: lg.toUpperCase() })}</span>
              <input className="dk-input" value={s.label[lg] ?? ''} placeholder={lg === 'fr' ? '' : s.label.fr} onChange={(e) => set({ label: { ...s.label, [lg]: e.target.value } as Localized })} />
            </label>
          ))}
        </div>
        <label className="dk-field">
          <span className="pd-k">{t('d.onb.slotShift')}</span>
          <select className="pd-select" value={s.shiftId ?? ''} disabled={s.id === 'full'} onChange={(e) => set(e.target.value ? { shiftId: e.target.value } : { shiftId: undefined, openToAll: undefined })}>
            <option value="">{t('d.cps.noShift')}</option>
            {shifts.map((sh) => (
              <option key={sh.id} value={sh.id}>
                {l(sh.name)}
              </option>
            ))}
          </select>
        </label>
        {s.shiftId ? (
          <span className="pd-k">
            {t('d.cps.hours')}: {h.from}–{h.to} {t('d.cps.fromShift')}
          </span>
        ) : (
          <div className="dk-grid2">
            <label className="dk-field">
              <span className="pd-k">{t('d.onb.slotFrom')}</span>
              <TimeField className="dk-input" value={s.from} onChange={(e) => set({ from: e.target.value })} />
            </label>
            <label className="dk-field">
              <span className="pd-k">{t('d.onb.slotTo')}</span>
              <TimeField className="dk-input" value={s.to} onChange={(e) => set({ to: e.target.value })} />
            </label>
          </div>
        )}
        {h.to <= h.from ? <span className="pd-k">{t('d.onb.slotNextDay')}</span> : null}
        <label className="dk-field">
          <span className="pd-k">{t('d.onb.slotWeight')}</span>
          <input className="dk-input" type="number" min={0.05} max={2} step={0.05} value={s.weight} onChange={(e) => set({ weight: Number(e.target.value) })} />
        </label>
        {s.shiftId ? (
          <label className="pd-row pd-check">
            <input type="checkbox" checked={!!s.openToAll} onChange={(e) => set({ openToAll: e.target.checked || undefined })} />
            {t('d.cps.openToAll')}
          </label>
        ) : null}
      </form>
    </Panel>
  );
}
