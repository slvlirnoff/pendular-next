/**
 * JM task 2 (O9, O10, O11, Cyprien 15 Dec 2026): a business or operations request type (work day, new place, taxi,
 * other request) in one short form: open or closed, names and texts, sites, car parks (work day), who may ask, and
 * an other request's fixed fields. No round, tier, quota or payroll: these go to a cost centre, not the salary.
 */
import { useState } from 'react';
import type { Lang, Offer, OfferCategory, OfferType, RequestField } from '@pareto/parking';
import { REQUEST_FIELDS, REQUEST_TYPES, requestFieldsOf, slugOf, TYPES_OF_CATEGORY, withKindDefaults } from '@pareto/parking/contract';
import { FormActions, href, LANGS, Notice, useI18n } from '@pareto/parking-ui';
import { RulesBuilder } from '../components/RulesBuilder.js';
import { useAction, useCompany, useRuleEnums, useStaff } from '../lib/data.js';
import { setLocalized } from '../lib/rules.js';

type Draft = Omit<Offer, 'id'> & { id?: string };

export function RequestTypeEditor({ offer, category, base, readOnly }: { offer: Offer | null; category: OfferCategory; base: string[]; readOnly: boolean }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const { departments } = useStaff();
  const enums = useRuleEnums(company, departments);
  const { run, busy, error } = useAction();
  const types = TYPES_OF_CATEGORY[category].filter((x) => REQUEST_TYPES.includes(x));
  const kindCtx = { carParks: company?.carParks ?? [], pools: company?.pools ?? [] };
  const blank = (type: OfferType): Draft =>
    withKindDefaults(
      { type, name: { fr: '' }, description: { fr: '' }, siteIds: company?.sites.map((s) => s.id) ?? [], carParkIds: [], eligibility: null, process: 'deskReview', calendar: { period: 'oneOff' }, documents: [], declaredFields: [], active: true, ...(type === 'genericRequest' ? { category, requestFields: requestFieldsOf({}) } : {}) },
      type,
      kindCtx,
    );
  const [o, setO] = useState<Draft>(() => offer ?? blank(types[0]!));
  const [saved, setSaved] = useState<string | null>(null);
  const [textLang, setTextLang] = useState<Lang>(lang);
  const set = (patch: Partial<Offer>) => {
    setO((x) => ({ ...x, ...patch }));
    setSaved(null);
  };
  const toggle = <T,>(xs: T[], x: T, on: boolean): T[] => (on ? [...xs, x] : xs.filter((y) => y !== x));
  const sites = company?.sites ?? [];
  const parks = (company?.carParks ?? []).filter((c) => o.siteIds.includes(c.siteId));
  const dirty = !offer || JSON.stringify(offer) !== JSON.stringify(o);
  const ok = !!o.name.fr?.trim() && o.siteIds.length > 0 && (o.type !== 'workDay' || o.carParkIds.length > 0);
  const save = async () => {
    const { id, ...body } = o;
    const r = id ? await run('PUT /api/offers/:id', { params: { id }, body: { ...body, id } as Offer }) : await run('POST /api/offers', { body });
    if (r) {
      setSaved(t('d.saved'));
      if (!id || r.id !== id) location.hash = href(...base, r.id);
    }
  };
  return (
    <form
      className="pd-card pd-stack dk-grow"
      data-testid="request-type-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset className="dk-fieldset pd-stack" disabled={readOnly || busy}>
        <label className="pd-row pd-check">
          <input type="checkbox" checked={o.active} onChange={(e) => set({ active: e.target.checked })} />
          {t('d.offers.active')}
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.type')}</span>
          {offer ? (
            <span>{t(`d.offerType.${o.type}`)}</span>
          ) : (
            <select className="pd-select" value={o.type} onChange={(e) => setO({ ...blank(e.target.value as OfferType), name: o.name, description: o.description })}>
              {types.map((x) => (
                <option key={x} value={x}>
                  {t(`d.offerType.${x}`)}
                </option>
              ))}
            </select>
          )}
          <span className="pd-k">{t(`d.rt.how.${o.type}`)}</span>
        </label>
        <span className="pd-seg" role="group" aria-label={t('c.lang')}>
          {LANGS.map((x) => (
            <button key={x} type="button" aria-pressed={x === textLang} onClick={() => setTextLang(x)}>
              {x.toUpperCase()}
              {o.name[x] ? '' : ' ·'}
            </button>
          ))}
        </span>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.name', { lang: textLang.toUpperCase() })}</span>
          <input className="dk-input" required={textLang === 'fr'} value={o.name[textLang] ?? ''} placeholder={textLang === 'fr' ? '' : o.name.fr} onChange={(e) => set({ name: setLocalized(o.name, textLang, e.target.value) })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.description', { lang: textLang.toUpperCase() })}</span>
          <textarea className="dk-input" rows={3} value={o.description[textLang] ?? ''} placeholder={textLang === 'fr' ? '' : o.description.fr} onChange={(e) => set({ description: setLocalized(o.description, textLang, e.target.value) })} />
        </label>
        <fieldset className="dk-fieldset pd-stack pd-stack-1">
          <legend className="pd-k">{t('d.offers.sites')}</legend>
          {sites.map((x) => (
            <label key={x.id} className="pd-row pd-check">
              <input type="checkbox" checked={o.siteIds.includes(x.id)} onChange={(e) => set({ siteIds: toggle(o.siteIds, x.id, e.target.checked) })} />
              {x.name}
            </label>
          ))}
        </fieldset>
        {o.type === 'workDay' ? (
          <fieldset className="dk-fieldset pd-stack pd-stack-1">
            <legend className="pd-k">{t('d.offers.carParks')}</legend>
            {parks.map((c) => (
              <label key={c.id} className="pd-row pd-check">
                <input type="checkbox" checked={o.carParkIds.includes(c.id)} onChange={(e) => set({ carParkIds: toggle(o.carParkIds, c.id, e.target.checked) })} />
                {c.name}
              </label>
            ))}
            <span className="pd-k">{t('d.rt.workDayParks')}</span>
          </fieldset>
        ) : null}
        {o.type === 'genericRequest' ? (
          <fieldset className="dk-fieldset pd-stack pd-stack-1">
            <legend className="pd-k">{t('d.rt.fields')}</legend>
            {/* An empty list means the default set, so the last field stays on. */}
            {REQUEST_FIELDS.map((f: RequestField) => (
              <label key={f} className="pd-row pd-check">
                <input type="checkbox" checked={requestFieldsOf(o).includes(f)} disabled={requestFieldsOf(o).length === 1 && requestFieldsOf(o).includes(f)} onChange={(e) => set({ requestFields: toggle(requestFieldsOf(o), f, e.target.checked) })} />
                {t(`d.rt.field.${f}`)}
              </label>
            ))}
          </fieldset>
        ) : null}
        <RulesBuilder value={o.eligibility} onChange={(c) => set({ eligibility: c })} enums={enums} readOnly={readOnly} label={t('d.offers.eligibility')} />
      </fieldset>
      {saved ? <Notice tone="info">{saved}</Notice> : null}
      {readOnly ? null : (
        <FormActions note={error ? <span className="pd-error">{error}</span> : offer ? null : <span className="pd-k">{o.name.en || o.name.fr ? `${slugOf(o.name.en || o.name.fr || '', 'offer')}` : ''}</span>}>
          <button type="submit" className="pd-btn pri" disabled={busy || !ok || !dirty} data-testid="request-type-save">
            {t('d.save')}
          </button>
        </FormActions>
      )}
      {offer ? <p className="pd-k pd-m0">{l(offer.name)} · {offer.id}</p> : null}
    </form>
  );
}
