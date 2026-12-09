import { Fragment, useEffect, useMemo, useState } from 'react';
import type { Placement, Round, RoundDiff, RoundOverride, RoundPolicy, Tier, TierResult } from '@pareto/parking';
import type { RoundSummary, Simulation } from '@pareto/parking/contract';
import { href, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { TierEditor } from '../components/TierEditor.js';
import { useAction, useCompany, poolNamer, useReadOnly, useRuleEnums, useStaff } from '../lib/data.js';
import { fmtDate, fmtDateTime, fmtNum } from '../lib/format.js';
import { conditionSentence, rankSentence } from '../lib/rules.js';
import { capSentence, visibleRanks } from '../lib/tiers.js';

/** Tier colours in the "where the spaces go" bar: one blue family, darkest first. */
const TIER_COLOURS = ['#1D4ED8', '#3B87E8', '#7CA3D6', '#41618B', '#A9C1E8', '#2B5BB8'];

/** A3: allocation rounds. Without an id: the list; with one: the round, its tiers and results. */
export function Rounds({ id }: { id?: string }) {
  return id ? <RoundView id={id} /> : <RoundList />;
}

function RoundList() {
  const { t, l, lang } = useI18n();
  const list = useRoute('GET /api/rounds', {});
  return (
    <>
      <ScreenHead id="A3" title={t('d.rounds.title')} sub={t('d.rounds.sub')} />
      <Show res={list}>
        {(rounds) => (
          <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('d.rounds.round')}</th>
                  <th>{t('d.rounds.status')}</th>
                  <th>{t('d.rounds.runs')}</th>
                  <th>{t('d.rounds.covers')}</th>
                  <th className="num">{t('d.rounds.spaces')}</th>
                  <th className="num">{t('d.rounds.requests')}</th>
                  <th className="num">{t('d.rounds.granted')}</th>
                  <th className="num">{t('d.rounds.waitlisted')}</th>
                </tr>
              </thead>
              <tbody>
                {rounds.map((r: RoundSummary) => (
                  <tr key={r.id}>
                    <td>
                      <a href={href('rounds', r.id)} style={{ fontWeight: 600 }}>
                        {l(r.name)}
                      </a>
                      <div className="pd-k">{t(`d.kind.${r.kind}`)}</div>
                    </td>
                    <td>
                      <RoundStatus status={r.status} />
                    </td>
                    <td>{fmtDateTime(r.runsAt, lang)}</td>
                    <td>
                      {fmtDate(r.covers.from, lang, 0)} – {fmtDate(r.covers.to, lang, 0)}
                    </td>
                    <td className="num">{fmtNum(r.capacity, lang)}</td>
                    <td className="num">{fmtNum(r.requests, lang)}</td>
                    <td className="num">{r.granted ?? '–'}</td>
                    <td className="num">{r.waitlisted ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </Show>
    </>
  );
}

export function RoundStatus({ status }: { status: Round['status'] }) {
  const { t } = useI18n();
  const look: Record<Round['status'], [string, string]> = {
    open: ['var(--accent-tint)', 'var(--accent-dark)'],
    closed: ['var(--bg-alt)', 'var(--text-muted)'],
    simulated: ['var(--signal-tint)', 'var(--signal)'],
    published: ['var(--success-tint)', 'var(--success)'],
  };
  const [bg, fg] = look[status];
  return (
    <span className="pd-pill" style={{ background: bg, color: fg }}>
      {t(`d.roundStatus.${status}`)}
    </span>
  );
}

function RoundView({ id }: { id: string }) {
  const res = useRoute('GET /api/rounds/:id', { params: { id } });
  return <Show res={res}>{(round) => <RoundBody round={round} />}</Show>;
}

function RoundBody({ round }: { round: Round }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const { names, departments } = useStaff();
  const enums = useRuleEnums(company, departments);
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const poolName = poolNamer(company, (c) => t(`d.pool.${c}`));
  const [sim, setSim] = useState<Simulation | null>(null);
  const [capInput, setCapInput] = useState(String(round.capacity));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<RoundPolicy>(round.policy);
  const [sel, setSel] = useState<number>(() => Math.max(0, round.result?.tiers.findIndex((x) => x.cutOffRank !== null) ?? 0));
  const [compare, setCompare] = useState<RoundDiff | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(round.policy);
  }, [round.policy, editing]);
  // The round changed on the server (tiers saved, override, publish): the simulation shown is stale.
  useEffect(() => setSim(null), [round]);

  const shown: Round = sim?.round ?? round;
  const result = shown.result;
  const policy = editing ? draft : shown.policy;
  const pools = company?.pools.filter((p) => round.carParkIds.includes(p.carParkId)) ?? [];
  const carParks = company?.carParks.filter((c) => round.carParkIds.includes(c.id)) ?? [];
  const requests = result ? result.tiers.reduce((a, x) => a + x.candidates, 0) : null;
  const granted = result ? result.tiers.reduce((a, x) => a + x.granted, 0) : 0;
  const ownPoolIds = new Set(Object.keys(result?.ownPools ?? {}));
  const ownGranted = Object.values(result?.ownPools ?? {}).reduce((a, n) => a + n, 0);

  const simulate = async (body: { capacity?: number; policy?: RoundPolicy }) => {
    const s = await run('POST /api/rounds/:id/simulate', { params: { id: round.id }, body: { ...body, overrides: round.overrides } }, { refresh: false });
    if (s) {
      setSim(s);
      setCompare(s.diff);
    }
  };
  const capacity = Number(capInput) || round.capacity;
  const capChoices = [round.capacity, Math.round(round.capacity * 0.8)];

  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="pd-k">
            A3 · <a href={href('rounds')}>{t('d.rounds.title')}</a> / {l(round.name)}
          </span>
          <h1>
            {l(round.name)}
          </h1>
          <span className="pd-k">
            {carParks.map((c) => c.name).join(', ')} · {t('d.rounds.headline', { n: requests ?? '–', ran: result ? fmtDateTime(result.ranAt, lang) : '–', from: fmtDate(round.covers.from, lang, 0) })} · <RoundStatus status={shown.status} />
            {sim ? <span className="pd-guess" style={{ marginLeft: 6 }}>{t('d.rounds.simShown')}</span> : null}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="pd-k">{t('d.rounds.spaces')}</span>
          {capChoices.map((c, i) => (
            <button key={c} type="button" className="pd-btn" aria-pressed={capacity === c} style={capacity === c ? { background: 'var(--accent-tint)', color: 'var(--accent)', borderColor: 'var(--accent-tint-strong)' } : undefined} onClick={() => setCapInput(String(c))}>
              {i === 0 ? t('d.rounds.capToday', { n: c }) : t('d.rounds.capFewer', { n: c })}
            </button>
          ))}
          <input className="dk-input dk-num" type="number" min={0} aria-label={t('d.rounds.capOther')} value={capInput} onChange={(e) => setCapInput(e.target.value)} />
          <button type="button" className="pd-btn" disabled={busy} onClick={() => simulate({ capacity, ...(editing ? { policy: draft } : {}) })}>
            {t('d.rounds.simulate')}
          </button>
          <button
            type="button"
            className="pd-btn"
            disabled={busy}
            onClick={async () => {
              const d = await run('GET /api/rounds/:id/compare', { params: { id: round.id }, query: { with: round.status === 'published' ? 'published' : 'previous' } }, { refresh: false });
              if (d) setCompare(d);
            }}
          >
            {t('d.rounds.compare')}
          </button>
          {round.status === 'published' ? null : confirm ? (
            <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span className="pd-k">{t('d.rounds.publishSure', { n: granted })}</span>
              <button
                type="button"
                className="pd-btn pri"
                disabled={busy || readOnly}
                onClick={async () => {
                  await run('POST /api/rounds/:id/publish', { params: { id: round.id } });
                  setConfirm(false);
                  setSim(null);
                }}
              >
                {t('d.rounds.publishYes')}
              </button>
              <button type="button" className="pd-btn" onClick={() => setConfirm(false)}>
                {t('d.cancel')}
              </button>
            </span>
          ) : (
            <button type="button" className="pd-btn pri" disabled={busy || readOnly || !result} onClick={() => setConfirm(true)}>
              {t('d.rounds.publish')}
            </button>
          )}
        </div>
      </header>
      {error ? <p className="pd-error">{error}</p> : null}

      {compare ? (
        <section className="pd-card dk-note" aria-live="polite">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <b>{l(compare.summary)}</b>
            <button type="button" className="pd-btn dk-link" onClick={() => setCompare(null)}>
              {t('d.close')}
            </button>
          </div>
          {compare.changed.length ? (
            <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              {compare.changed.slice(0, 12).map((c) => (
                <li key={c.employeeId}>
                  {names[c.employeeId] ?? c.employeeId}: {placementWords(c.before, t)} → {placementWords(c.after, t)}
                </li>
              ))}
              {compare.changed.length > 12 ? <li className="pd-k">{t('d.rounds.more', { n: compare.changed.length - 12 })}</li> : null}
            </ul>
          ) : null}
        </section>
      ) : null}

      {result ? <SpacesBar result={result} policy={shown.policy} ownPoolIds={ownPoolIds} ownGranted={ownGranted} poolName={poolName} /> : <p className="pd-k">{t('d.rounds.noResult')}</p>}

      {editing ? (
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <h2>{t('d.rounds.editTiers')}</h2>
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="pd-btn" disabled={busy} onClick={() => simulate({ capacity, policy: draft })}>
                {t('d.rounds.simTiers')}
              </button>
              <button
                type="button"
                className="pd-btn pri"
                disabled={busy || readOnly}
                onClick={async () => {
                  const r = await run('PUT /api/rounds/:id/policy', { params: { id: round.id }, body: draft });
                  if (r) setEditing(false);
                }}
              >
                {t('d.rounds.saveTiers')}
              </button>
              <button type="button" className="pd-btn" onClick={() => setEditing(false)}>
                {t('d.cancel')}
              </button>
            </span>
          </div>
          <TierEditor policy={draft} onChange={setDraft} pools={pools} poolName={poolName} enums={enums} />
        </section>
      ) : null}

      <div className="dk-split">
        <section className="pd-card" style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 6 }} aria-label={t('d.rounds.tiers')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <h2>{t('d.rounds.tiers')}</h2>
            {editing || readOnly || round.status === 'published' ? null : (
              <button type="button" className="pd-btn" onClick={() => setEditing(true)}>
                {t('d.rounds.editTiers')}
              </button>
            )}
          </div>
          {policy.tiers.map((tier, i) => {
            const tr = result?.tiers.find((x) => x.tierId === tier.id);
            return (
              <button key={tier.id} type="button" className="dk-tier-pick" aria-pressed={sel === i} onClick={() => setSel(i)}>
                <span className="dk-num-badge">{i + 1}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{l(tier.name)}</b>
                  <br />
                  <span className="pd-k">{conditionSentence(tier.who, lang, enumNames(enums))}</span>
                </span>
                <span style={{ whiteSpace: 'nowrap', fontWeight: 600, color: tr?.cutOffRank ? 'var(--accent)' : undefined }}>{tr ? t('d.rounds.ofN', { a: tr.granted, b: tr.candidates }) : '–'}</span>
              </button>
            );
          })}
          <button type="button" className="dk-tier-pick" aria-pressed={sel === policy.tiers.length} onClick={() => setSel(policy.tiers.length)}>
            <span className="dk-num-badge">–</span>
            <span style={{ flex: 1 }}>
              <b>{t('d.rounds.waitlist')}</b>
              <br />
              <span className="pd-k">{t('d.rounds.waitlistWho')}</span>
            </span>
            <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{result ? t('d.rounds.people', { n: result.waitlist.length }) : '–'}</span>
          </button>
          <span className="pd-k" style={{ marginTop: 6 }}>
            {t('d.rounds.fallNote')}
          </span>
        </section>
        <TierDetail
          key={`${sel}-${shown.status}-${result?.ranAt ?? ''}`}
          round={round}
          tier={policy.tiers[sel] ?? null}
          index={sel}
          result={sel < policy.tiers.length ? (result?.tiers.find((x) => x.tierId === policy.tiers[sel]?.id) ?? null) : null}
          waitlist={sel >= policy.tiers.length ? (result?.waitlist ?? []) : null}
          names={names}
          poolName={poolName}
          carParks={carParks}
          readOnly={readOnly || round.status === 'published'}
          enumNames={enumNames(enums)}
          tierName={(tid) => {
            const k = policy.tiers.findIndex((x) => x.id === tid);
            return k < 0 ? tid : `${k + 1}. ${l(policy.tiers[k]!.name)}`;
          }}
        />
      </div>

      <Overrides round={round} names={names} readOnly={readOnly || round.status === 'published'} />
    </>
  );
}

function enumNames(enums: ReturnType<typeof useRuleEnums>): Record<string, string> {
  return Object.fromEntries(Object.values(enums).flatMap((xs) => (xs ?? []).map((o) => [o.value, o.label])));
}

function placementWords(p: Placement | null, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (!p) return t('d.rounds.notIn');
  return p.granted ? t('d.rounds.grantedRank', { rank: p.rank }) : p.tierId ? t('d.rounds.notGrantedRank', { rank: p.rank }) : t('d.rounds.waitRank', { rank: p.rank });
}

/** "Where the N spaces go": granted per tier from the round's capacity, then what is left. */
function SpacesBar({ result, policy, ownPoolIds, ownGranted, poolName }: { result: NonNullable<Round['result']>; policy: RoundPolicy; ownPoolIds: Set<string>; ownGranted: number; poolName(id: string): string }) {
  const { t, l, lang } = useI18n();
  const parts = result.tiers
    .map((tr) => {
      const i = policy.tiers.findIndex((x) => x.id === tr.tierId);
      const n = tr.placements.filter((p) => p.granted && !(p.poolId && ownPoolIds.has(p.poolId))).length;
      return { label: i >= 0 ? `${t('d.rounds.tier')} ${i + 1} ${l(policy.tiers[i]!.name)}` : tr.tierId, n, colour: TIER_COLOURS[Math.max(0, i) % TIER_COLOURS.length]! };
    })
    .filter((p) => p.n > 0);
  const used = parts.reduce((a, p) => a + p.n, 0);
  const left = Math.max(0, result.capacity - used);
  return (
    <section className="pd-card" aria-label={t('d.rounds.whereGo', { n: result.capacity })}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <b>{t('d.rounds.whereGo', { n: fmtNum(result.capacity, lang) })}</b>
        <span className="pd-k">
          {t('d.rounds.waitNote', { n: result.waitlist.length })}
          {ownGranted ? ` · ${t('d.rounds.ownPools', { n: ownGranted, pools: [...ownPoolIds].map(poolName).join(', ') })}` : ''}
        </span>
      </div>
      <div className="pd-bar" style={{ height: 16 }} aria-hidden="true">
        {parts.map((p) => (
          <span key={p.label} style={{ width: `${(p.n / Math.max(1, result.capacity)) * 100}%`, background: p.colour }} />
        ))}
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
        {parts.map((p) => (
          <span key={p.label} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className="dk-swatch" style={{ background: p.colour }} />
            {p.label} <b>{p.n}</b>
          </span>
        ))}
        {left ? (
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className="dk-swatch" style={{ background: 'var(--bg-alt)', border: '1px solid var(--border)' }} />
            {t('d.rounds.left')} <b>{left}</b>
          </span>
        ) : null}
      </div>
    </section>
  );
}

type OverrideAction = RoundOverride['action'];

function TierDetail({
  round,
  tier,
  index,
  result,
  waitlist,
  names,
  poolName,
  carParks,
  readOnly,
  enumNames: en,
  tierName,
}: {
  round: Round;
  tier: Tier | null;
  index: number;
  result: TierResult | null;
  waitlist: Placement[] | null;
  names: Record<string, string>;
  poolName(id: string): string;
  carParks: { id: string; name: string }[];
  readOnly: boolean;
  enumNames: Record<string, string>;
  tierName(id: string): string;
}) {
  const { t, l, lang } = useI18n();
  const [all, setAll] = useState(false);
  const [pending, setPending] = useState<{ employeeId: string; action: OverrideAction; carParkId?: string } | null>(null);
  const [reason, setReason] = useState('');
  const { run, busy, error } = useAction();
  const rows = waitlist ?? result?.placements ?? [];
  const cutOff = result?.cutOffRank ?? null;
  const shownIdx = useMemo(() => visibleRanks(rows.length, cutOff, all), [rows.length, cutOff, all]);
  const overrideOf = new Map(round.overrides.map((o) => [o.employeeId, o]));
  const keyCol = waitlist ? t('d.rounds.from') : tier?.grantAll ? t('d.rounds.key') : tier?.rankedBy[0] ? rankSentence([tier.rankedBy[0]], lang).split(';')[0]!.split(',')[0]! : t('d.rounds.key');

  return (
    <section className="pd-card" style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label={t('d.rounds.tierDetail')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <h2>{tier ? `${index + 1} · ${l(tier.name)}` : t('d.rounds.waitlist')}</h2>
        <span className="pd-k">{result ? t('d.rounds.ofN', { a: result.granted, b: result.candidates }) : waitlist ? t('d.rounds.people', { n: waitlist.length }) : ''}</span>
      </div>
      {tier ? (
        <div className="dk-dl">
          <span className="pd-k">{t('d.tiers.who')}</span>
          <span>{conditionSentence(tier.who, lang, en)}</span>
          <span className="pd-k">{t('d.tiers.ranked')}</span>
          <span>{tier.grantAll ? t('d.tiers.grantAll') : rankSentence(tier.rankedBy, lang)}</span>
          <span className="pd-k">{t('d.tiers.cap')}</span>
          <span>{capSentence(tier, lang)}</span>
          <span className="pd-k">{t('d.tiers.pools')}</span>
          <span>{tier.poolIds.map(poolName).join(' → ') || '–'}</span>
        </div>
      ) : (
        <div className="dk-dl">
          <span className="pd-k">{t('d.tiers.ranked')}</span>
          <span>{rankSentence(round.policy.waitlistRankedBy, lang)}</span>
        </div>
      )}
      {error ? <p className="pd-error">{error}</p> : null}
      {rows.length === 0 ? (
        <p className="pd-k">{t('d.rounds.nobody')}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="pd-table">
            <thead>
              <tr>
                <th className="num">{t('d.rounds.rank')}</th>
                <th>{t('d.col.employee')}</th>
                <th style={{ whiteSpace: 'normal' }}>{keyCol}</th>
                <th>{t('d.rounds.result')}</th>
                <th>{t('d.rounds.note')}</th>
                {readOnly ? null : (
                  <th>
                    <span className="dk-sr">{t('d.rounds.actions')}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shownIdx.map((i, k) => {
                const p = rows[i]!;
                const gap = k > 0 && shownIdx[k - 1] !== i - 1;
                const o = overrideOf.get(p.employeeId);
                const isPending = pending?.employeeId === p.employeeId;
                return (
                  <Fragment key={p.employeeId + i}>
                    {gap ? (
                      <tr>
                        <td colSpan={6} className="pd-k" style={{ textAlign: 'center', padding: 4 }}>
                          ⋯
                        </td>
                      </tr>
                    ) : null}
                    <tr className={cutOff !== null && p.rank === cutOff + 1 && !waitlist ? 'dk-cutoff' : undefined}>
                      <td className="num">{p.rank}</td>
                      <td>
                        <a href={href('requests', p.requestId)} style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {names[p.employeeId] ?? p.employeeId}
                        </a>
                      </td>
                      <td>{waitlist ? (p.tierId ? tierName(p.tierId) : '–') : String(p.key)}</td>
                      <td>
                        <span className="pd-pill" style={p.granted ? { background: 'var(--accent-tint)', color: 'var(--accent)' } : { background: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                          {p.granted ? t('d.rounds.grantedPill') : t('d.rounds.notGrantedPill')}
                        </span>
                        {o ? (
                          <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)', marginLeft: 4 }} title={o.reason}>
                            {t(`d.override.${o.action}`)}
                          </span>
                        ) : null}
                      </td>
                      <td className="pd-k">{[p.note, p.fellFrom?.length ? t('d.rounds.fellFrom', { tiers: p.fellFrom.map(tierName).join(', ') }) : ''].filter(Boolean).join(' · ')}</td>
                      {readOnly ? null : (
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <select
                            className="pd-select dk-small"
                            style={{ maxWidth: 150 }}
                            aria-label={t('d.rounds.overrideFor', { name: names[p.employeeId] ?? p.employeeId })}
                            value=""
                            onChange={(e) => {
                              const [action, cp] = e.target.value.split(':') as [OverrideAction, string | undefined];
                              setPending({ employeeId: p.employeeId, action, ...(cp ? { carParkId: cp } : {}) });
                              setReason('');
                            }}
                          >
                            <option value="">{t('d.rounds.override')}</option>
                            {p.granted ? null : <option value="pinIn">{t('d.override.pinIn')}</option>}
                            {p.granted ? <option value="pinOut">{t('d.override.pinOut')}</option> : null}
                            {carParks
                              .filter((c) => c.id !== p.carParkId)
                              .map((c) => (
                                <option key={c.id} value={`moveCarPark:${c.id}`}>
                                  {t('d.override.moveTo', { name: c.name })}
                                </option>
                              ))}
                          </select>
                        </td>
                      )}
                    </tr>
                    {isPending ? (
                      <tr>
                        <td colSpan={6} style={{ background: 'var(--bg-alt)' }}>
                          <form
                            style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
                            onSubmit={async (e) => {
                              e.preventDefault();
                              const r = await run('POST /api/rounds/:id/overrides', { params: { id: round.id }, body: { employeeId: pending.employeeId, action: pending.action, reason, ...(pending.carParkId ? { carParkId: pending.carParkId } : {}) } });
                              if (r) setPending(null);
                            }}
                          >
                            <b>{t(`d.override.${pending.action}`)}</b>
                            <input className="dk-input" style={{ flex: '1 1 260px' }} required aria-label={t('d.rounds.reason')} placeholder={t('d.rounds.reasonPh')} value={reason} onChange={(e) => setReason(e.target.value)} />
                            <button type="submit" className="pd-btn pri" disabled={busy || !reason.trim()}>
                              {t('d.rounds.keep')}
                            </button>
                            <button type="button" className="pd-btn" onClick={() => setPending(null)}>
                              {t('d.cancel')}
                            </button>
                          </form>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span className="pd-k">
          {waitlist
            ? t('d.rounds.waitFoot')
            : result?.cutOffRank
              ? t('d.rounds.cutFoot', { rank: result.cutOffRank, n: result.candidates - result.granted })
              : result && result.granted === result.candidates
                ? t('d.rounds.allFoot')
                : result && result.granted === 0
                  ? t('d.rounds.noneFoot')
                  : ''}
        </span>
        {shownIdx.length < rows.length ? (
          <button type="button" className="pd-btn dk-link" onClick={() => setAll(true)}>
            {t('d.rounds.showAll', { n: rows.length })}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Overrides({ round, names, readOnly }: { round: Round; names: Record<string, string>; readOnly: boolean }) {
  const { t, lang } = useI18n();
  const { run, busy } = useAction();
  if (round.overrides.length === 0) return null;
  return (
    <section className="pd-card" aria-label={t('d.rounds.overrides')}>
      <h2 style={{ marginBottom: 8 }}>{t('d.rounds.overrides')}</h2>
      <p className="pd-k" style={{ margin: '0 0 8px' }}>
        {t('d.rounds.overridesNote')}
      </p>
      <table className="pd-table">
        <tbody>
          {round.overrides.map((o) => (
            <tr key={o.employeeId}>
              <td style={{ fontWeight: 600 }}>{names[o.employeeId] ?? o.employeeId}</td>
              <td>{t(`d.override.${o.action}`)}</td>
              <td>{o.reason}</td>
              <td className="pd-k">
                {o.by} · {fmtDateTime(o.at, lang)}
              </td>
              <td style={{ textAlign: 'right' }}>
                {readOnly ? null : (
                  <button type="button" className="pd-btn" disabled={busy} onClick={() => run('DELETE /api/rounds/:id/overrides/:employeeId', { params: { id: round.id, employeeId: o.employeeId } })}>
                    {t('d.rounds.removeOverride')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
