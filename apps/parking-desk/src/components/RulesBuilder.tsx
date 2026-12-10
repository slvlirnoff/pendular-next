import { createContext, useContext } from 'react';
import { type Condition, type Rule, type RuleField, type RuleOp } from '@pareto/parking';
import { useI18n } from '@pareto/parking-ui';
import { fmtNum } from '../lib/format.js';
import { FIELD_META, FIELDS_BY_FAMILY, OPS_FOR, conditionSentence, familyOf, fieldLabel, fromRows, isAny, isRule, newRule, opLabel, removeAt, replaceAt, ruleSentence, ruleWords, toRows, withField, withOp, withValue } from '../lib/rules.js';

/** Rule fields the company's HR data lacks (C1, `hiddenRuleFields`); the shell provides it, none hidden by default. */
export const HiddenRuleFields = createContext<ReadonlySet<RuleField>>(new Set());

export type EnumOptions = Partial<Record<RuleField, { value: string; label: string }[]>>;

const FAMILY_LOOK: Record<string, [string, string]> = {
  access: ['var(--accent-tint)', 'var(--accent)'],
  corporate: ['var(--accent-tint)', 'var(--accent-dark)'],
  personal: ['var(--signal-tint)', 'var(--signal)'],
  holding: ['var(--bg-alt)', 'var(--slate)'],
};

export function FamilyPill({ field }: { field: RuleField }) {
  const { lang } = useI18n();
  const fam = familyOf(field);
  const [bg, fg] = FAMILY_LOOK[fam]!;
  return (
    <span className="pd-pill" style={{ background: bg, color: fg, minWidth: 74, textAlign: 'center' }}>
      {ruleWords(lang).family[fam]}
    </span>
  );
}

/**
 * The eligibility rules builder (A5) and the "who" of a tier (A3): every row must hold; a row is
 * one rule or a "one of these" group. Each row says how many employees pass it when the screen
 * gives counts (POST /api/eligibility/count).
 */
export function RulesBuilder({
  value,
  onChange,
  counts,
  enums = {},
  readOnly,
  label,
}: {
  value: Condition | null;
  onChange(c: Condition | null): void;
  counts?: (number | null)[];
  enums?: EnumOptions;
  readOnly?: boolean;
  label?: string;
}) {
  const { t, lang } = useI18n();
  const rows = toRows(value);
  const set = (next: Condition[]) => onChange(fromRows(next));
  return (
    <div className="dk-rules" role="group" aria-label={label ?? t('d.rules.all')}>
      {rows.length === 0 ? <p className="pd-k">{t('d.rules.none')}</p> : null}
      {rows.map((row, i) => (
        <div key={i} className="dk-rule-row">
          {isRule(row) ? (
            <RuleEditor rule={row} onChange={(r) => set(replaceAt(rows, i, r))} enums={enums} readOnly={readOnly} />
          ) : isAny(row) && row.any.every(isRule) ? (
            <AnyGroup rules={row.any as Rule[]} onChange={(rs) => set(replaceAt(rows, i, rs.length === 1 ? rs[0]! : { any: rs }))} enums={enums} readOnly={readOnly} />
          ) : (
            <OtherCondition c={row} />
          )}
          <span className="pd-k dk-count" title={t('d.rules.passTitle')}>
            {counts?.[i] === undefined ? '' : counts[i] === null ? t('d.rules.declared') : t('d.rules.pass', { n: fmtNum(counts[i]!, lang) })}
          </span>
          {readOnly ? null : (
            <button type="button" className="pd-btn dk-icon" aria-label={t('d.rules.remove')} title={t('d.rules.remove')} onClick={() => set(removeAt(rows, i))}>
              ×
            </button>
          )}
        </div>
      ))}
      {readOnly ? null : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="pd-btn" onClick={() => set([...rows, newRule('ptCarRatio')])}>
            {t('d.rules.add')}
          </button>
          <button type="button" className="pd-btn" onClick={() => set([...rows, { any: [newRule('ptCarRatio'), newRule('shiftGapMin')] }])}>
            {t('d.rules.addAny')}
          </button>
        </div>
      )}
    </div>
  );
}

function OtherCondition({ c }: { c: Condition }) {
  const { lang } = useI18n();
  return <span style={{ flex: 1 }}>{conditionSentence(c, lang)}</span>;
}

function AnyGroup({ rules, onChange, enums, readOnly }: { rules: Rule[]; onChange(rs: Rule[]): void; enums: EnumOptions; readOnly?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="dk-any">
      <span className="pd-k">{t('d.rules.oneOf')}</span>
      {rules.map((r, j) => (
        <div key={j} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {j > 0 ? <span className="pd-k" style={{ width: 22 }}>{t('d.rules.or')}</span> : <span style={{ width: 22 }} />}
          <RuleEditor rule={r} onChange={(x) => onChange(replaceAt(rules, j, x))} enums={enums} readOnly={readOnly} inline />
          {/* The × sits right after its own menus, on the same line (it floated at the far right before). */}
          {readOnly || rules.length < 2 ? null : (
            <button type="button" className="pd-btn dk-icon" aria-label={t('d.rules.remove')} title={t('d.rules.remove')} onClick={() => onChange(removeAt(rules, j))}>
              ×
            </button>
          )}
        </div>
      ))}
      {readOnly ? null : (
        <button type="button" className="pd-btn dk-link" onClick={() => onChange([...rules, newRule('ptMin')])}>
          {t('d.rules.addOr')}
        </button>
      )}
    </div>
  );
}

/** One rule: field, operator, value; the sentence under it is what employees and the desk read. */
export function RuleEditor({ rule, onChange, enums, readOnly, inline }: { rule: Rule; onChange(r: Rule): void; enums: EnumOptions; readOnly?: boolean; inline?: boolean }) {
  const { lang, t } = useI18n();
  const meta = FIELD_META[rule.field];
  const opts = enums[rule.field] ?? meta.options?.map((v) => ({ value: v, label: ruleWords(lang).segment[v] ?? v })) ?? [];
  const names = Object.fromEntries(opts.map((o) => [o.value, o.label]));
  const choicesFor = (f: RuleField) => (enums[f] ?? FIELD_META[f].options?.map((v) => ({ value: v })) ?? []).map((o) => o.value);
  const setValue = (v: Rule['value']) => onChange(withValue(rule, v!));
  // C1: HR fields the company does not have (CompanyConfig.hrFields) are not offered.
  const hidden = useContext(HiddenRuleFields);
  if (readOnly)
    return (
      <span style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1 }}>
        <FamilyPill field={rule.field} />
        {ruleSentence(rule, lang, names)}
      </span>
    );
  const num = (v: string) => (v === '' ? 0 : Number(v));
  return (
    <span style={{ display: 'flex', gap: 6, alignItems: 'center', flex: inline ? '0 1 auto' : 1, flexWrap: 'wrap' }} title={ruleSentence(rule, lang, names)}>
      <FamilyPill field={rule.field} />
      <select className="pd-select" aria-label={t('d.rules.field')} value={rule.field} onChange={(e) => onChange(withField(rule, e.target.value as RuleField, choicesFor(e.target.value as RuleField)))}>
        {FIELDS_BY_FAMILY.map((g) => (
          <optgroup key={g.family} label={ruleWords(lang).family[g.family]}>
            {g.fields.filter((f) => !hidden.has(f) || f === rule.field).map((f) => (
              <option key={f} value={f}>
                {fieldLabel(f, lang)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <select className="pd-select" aria-label={t('d.rules.op')} value={rule.op} onChange={(e) => onChange(withOp(rule, e.target.value as RuleOp))}>
        {OPS_FOR[meta.kind].map((op) => (
          <option key={op} value={op}>
            {opLabel(op, lang)}
          </option>
        ))}
      </select>
      {meta.kind === 'number' && rule.op === 'between' && Array.isArray(rule.value) ? (
        <>
          <input className="dk-input dk-num" type="number" step="any" aria-label={t('d.rules.from')} value={String(rule.value[0])} onChange={(e) => setValue([num(e.target.value), Number((rule.value as number[])[1])])} />
          <span className="pd-k">–</span>
          <input className="dk-input dk-num" type="number" step="any" aria-label={t('d.rules.to')} value={String(rule.value[1])} onChange={(e) => setValue([Number((rule.value as number[])[0]), num(e.target.value)])} />
        </>
      ) : meta.kind === 'number' ? (
        <input className="dk-input dk-num" type="number" step="any" aria-label={t('d.rules.value')} value={String(rule.value ?? 0)} onChange={(e) => setValue(num(e.target.value))} />
      ) : meta.kind === 'enum' && (rule.op === 'in' || rule.op === 'notIn') ? (
        <select
          className="pd-select"
          multiple
          aria-label={t('d.rules.value')}
          value={(Array.isArray(rule.value) ? rule.value : []).map(String)}
          onChange={(e) => setValue(Array.from(e.target.selectedOptions).map((o) => o.value))}
          style={{ minHeight: 64 }}
        >
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : meta.kind === 'enum' ? (
        <select className="pd-select" aria-label={t('d.rules.value')} value={String(rule.value ?? '')} onChange={(e) => setValue(e.target.value)}>
          {opts.some((o) => o.value === rule.value) ? null : (
            <option value={String(rule.value ?? '')} disabled>
              {t('d.rules.pickValue')}
            </option>
          )}
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : null}
      {/* N4a: one line per rule; the menus read as the sentence (it shows as the tooltip). */}
    </span>
  );
}
