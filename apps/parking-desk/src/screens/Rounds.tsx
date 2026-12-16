import { Fragment, useEffect, useMemo, useState } from 'react';
import type { Placement, Round, RoundOverride, RoundPolicy, SavedRule, SpacePool, Tier, TierResult } from '@pareto/parking';
import { outcomeCounts, stillWaiting, type EligibilityCount, type PrepublishCheck, type PrepublishItem, type RoundSummary, type Simulation } from '@pareto/parking/contract';
import { CardHead, Crumb, FormActions, href, RowMenu, ScreenHead, Show, TableBox, Tabs, useApi, useI18n, useRoute, type RowAction } from '@pareto/parking-ui';
import type { RequestDetail as Detail } from '@pareto/parking/contract';
import { GrantTermsForm } from '../components/GrantTerms.js';
import { TierEditor } from '../components/TierEditor.js';
import { useAction, useCompany, poolNamer, useReadOnly, useRoWhy, useRuleEnums, useStaff } from '../lib/data.js';
import { ReadOnlyNote } from '../components/ReadOnlyBanner.js';
import { fmtDate, fmtDateTime, fmtDay, fmtNum, fmtPeriod, fmtWhen } from '../lib/format.js';
import { conditionSentence, fieldLabel, rankSentence } from '../lib/rules.js';
import { capSentence, shadowWords, visibleRanks } from '../lib/tiers.js';
import { keyText, noteText } from '../lib/words.js';
import { assignmentParts, drawnIn, generalPurpose, notGivenOf, purposesOf } from '../lib/spaces.js';
import { AssignmentCard } from '../components/AssignmentCard.js';
import { RoundDates } from '../components/RoundDates.js';
import { Campaign, RoundTabs } from './Campaign.js';
import { RoundYears } from './RoundYears.js';
import { TiersStep } from './Onboarding.js';
import { noteParts, policyDiff } from '@pareto/parking';
import './parking.css';

/** Tier colours in the "where the spaces go" bar: one blue family, darkest first. */
const TIER_COLOURS = ['#1D4ED8', '#3B87E8', '#7CA3D6', '#41618B', '#A9C1E8', '#2B5BB8'];

/** The tier number in its bar colour: the tier list is the bar's legend. */
function tierBadge(i: number) {
  const k = i % TIER_COLOURS.length;
  return { background: TIER_COLOURS[k], color: k === 2 || k === 4 ? 'var(--text)' : '#fff' };
}

/** A3: allocation rounds. Without an id: the list; with one: the round, its tiers and results. */
export function Rounds({ id, tab }: { id?: string; tab?: string }) {
  if (id && tab === 'campaign') return <Campaign id={id} />;
  if (id === 'policies') return <PoliciesTab />;
  // Reports review U3 (14 Dec): the yearly rounds side by side.
  if (id === 'years') return <RoundYears />;
  return id ? <RoundView id={id} /> : <RoundList />;
}

/** Rounds · Tier policies (Cyprien 10 Dec): the policies that decide rounds sit with the rounds. */
export function RoundsTabs({ tab }: { tab: 'rounds' | 'policies' | 'years' }) {
  const { t } = useI18n();
  return (
    <Tabs
      label={t('d.rounds.title')}
      value={tab}
      items={[
        { id: 'rounds', label: t('d.rounds.tab.rounds'), href: href('rounds') },
        { id: 'years', label: t('d.rounds.tab.years'), href: href('rounds', 'years') },
        { id: 'policies', label: t('d.rounds.tab.policies'), href: href('rounds', 'policies') },
      ]}
    />
  );
}

function PoliciesTab() {
  const { t } = useI18n();
  const company = useRoute('GET /api/company', {});
  return (
    <>
      <ScreenHead id="A3" title={t('d.rounds.title')} />
      <RoundsTabs tab="policies" />
      <Show res={company}>{(c) => <TiersStep c={c} />}</Show>
    </>
  );
}

function RoundList() {
  const { t, l, lang } = useI18n();
  const list = useRoute('GET /api/rounds', {});
  const company = useCompany();
  const siteName = (id?: string) => (id ? (company?.sites.find((s) => s.id === id)?.name ?? id) : '–');
  return (
    <>
      <ScreenHead id="A3" title={t('d.rounds.title')} sub={t('d.rounds.sub')} />
      <RoundsTabs tab="rounds" />
      <Show res={list}>
        {(rounds) => (
          <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('d.rounds.round')}</th>
                  <th>{t('d.rounds.site')}</th>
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
                    <td>{siteName(r.siteId)}</td>
                    <td>
                      <RoundStatus status={r.status} />
                    </td>
                    <td>{r.kind === 'daily' ? cap(fmtWhen(r.runsAt, lang, t)) : fmtDateTime(r.runsAt, lang)}</td>
                    <td>{r.covers.from === r.covers.to ? fmtDay(r.covers.from, lang) : fmtPeriod(r.covers.from, r.covers.to, lang)}</td>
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
      <p className="pd-k" style={{ margin: 0 }}>
        {t('d.pol.auto')}
      </p>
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
  // Perf H: the one shared staff load (lib/data.ts), not a second pass over every page.
  const { departments, names } = useStaff();
  const enums = useRuleEnums(company, departments);
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const { run, busy, error } = useAction();
  const poolName = poolNamer(company, (c) => t(`d.pool.${c}`));
  const [sim, setSim] = useState<Simulation | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<RoundPolicy>(round.policy);
  const [sel, setSel] = useState<number>(() => Math.max(0, round.result?.tiers.findIndex((x) => x.cutOffRank !== null) ?? 0));
  const [check, setCheck] = useState<PrepublishCheck | null>(null);
  const [anyway, setAnyway] = useState(false);
  /** The answer to "Save tiers" (R5, B3-04): what was saved and what to do next. */
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const published = round.status === 'published';
  const daily = round.kind === 'daily';
  useEffect(() => {
    if (!editing) setDraft(round.policy);
  }, [round.policy, editing]);
  // The round changed on the server (tiers saved, override, publish): the simulation shown is stale.
  useEffect(() => {
    setSim(null);
    setCheck(null);
    if (round.status === 'published') setEditing(false);
  }, [round]);

  const shown: Round = sim?.round ?? round;
  const result = shown.result;
  const policy = editing ? draft : shown.policy;
  const pools = company?.pools.filter((p) => round.carParkIds.includes(p.carParkId)) ?? [];
  const carParks = company?.carParks.filter((c) => round.carParkIds.includes(c.id)) ?? [];
  // The same count as the round list (R4, A1-04): every request in the round, late ones included.
  const summaries = useRoute('GET /api/rounds', {});
  const summary = summaries.state === 'ok' ? summaries.data.find((x) => x.id === round.id) : undefined;
  const requests = summaries.state === 'ok' ? (summary?.requests ?? null) : null;
  // T-006 (Claire): requests made after publication are in the count but not in the tiers; say how many and list them.
  const afterPublish = round.status === 'published' ? (summary?.afterPublish ?? 0) : 0;
  const granted = result ? result.tiers.reduce((a, x) => a + x.granted, 0) : 0;
  const ownPoolIds = new Set(Object.keys(result?.ownPools ?? {}));
  const offersRes = useRoute('GET /api/offers', {});
  const siteIds = [...new Set(carParks.map((c) => (c as { siteId?: string }).siteId).filter((x): x is string => !!x))];
  const tierCounts = useTierCounts(draft, editing, siteIds);
  const savedRules = offersRes.state === 'ok' ? offersRes.data.savedRules : [];
  const savedRuleCounts = useSavedRuleCounts(savedRules, editing, siteIds);
  const ownGranted = Object.values(result?.ownPools ?? {}).reduce((a, n) => a + n, 0);

  const simulate = async (body: { capacity?: number; policy?: RoundPolicy }) => {
    const s = await run('POST /api/rounds/:id/simulate', { params: { id: round.id }, body: { ...body, overrides: round.overrides } }, { refresh: false });
    if (s) setSim(s);
    return s;
  };
  /** Publish step 1: the result on screen must name a simulation (an old stored run is run again), then the check. */
  const preparePublish = async () => {
    setAnyway(false);
    // Run 4 (Claire): a stored run (e.g. the 06:00 one) goes stale once a request changes, and publishing it
    // was refused with "simulation changed" again and again. Publish always starts from a fresh simulation.
    if (!sim || !result?.simulationId) {
      const s = await simulate({ capacity: shown.capacity, ...(editing ? { policy: draft } : {}) });
      if (!s) return;
    }
    const c = await run('GET /api/rounds/:id/prepublish', { params: { id: round.id } }, { refresh: false });
    if (c) setCheck(c);
  };
  const publish = async () => {
    const target = sim?.round ?? round;
    const r = await run('POST /api/rounds/:id/publish', {
      params: { id: round.id },
      body: { simulationId: target.result!.simulationId!, capacity: target.capacity, policy: target.policy, overrides: target.overrides, confirmOpenItems: anyway },
    });
    if (r) {
      setCheck(null);
      setSim(null);
      return;
    }
    // Refused (e.g. a request changed meanwhile): the error stays; the next "Publish" simulates again.
    setSim(null);
    setCheck(null);
  };
  // Cyprien 10 Dec: no "fewer spaces" what-if and no Compare; a simulation runs on today's spaces.
  const capacity = round.capacity;

  return (
    <>
      <ScreenHead
        id="A4"
        crumb={<Crumb items={[{ label: t('d.rounds.title'), href: href('rounds') }, { label: l(round.name) }]} />}
        title={l(round.name)}
        status={<RoundStatus status={shown.status} />}
        sub={
          <>
            {carParks.map((c) => c.name).join(', ')} · {/* Run 5 D-06: a simulation did not run the round: the header keeps "runs 9 Dec, 15:00". */}
            {result && (!sim || published) ? t('d.rounds.headline', { n: requests ?? '–', ran: fmtDateTime(result.ranAt, lang), from: fmtDate(round.covers.from, lang, 0) }) : t('d.rounds.headlineRuns', { n: requests ?? '–', runs: fmtDateTime(round.runsAt, lang), from: fmtDate(round.covers.from, lang, 0) })}
            {afterPublish ? (
              <>
                {' · '}
                <a href={`${href('requests')}?state=all&roundId=${encodeURIComponent(round.id)}`} data-testid="round-after-publish">
                  {t('d.rounds.afterPublish', { n: afterPublish })}
                </a>
              </>
            ) : null}
            {sim ? (
              <>
                {' · '}
                <span className="pd-guess">{t('d.rounds.simShown')}</span>
              </>
            ) : null}
          </>
        }
        actions={
          <>
            <button type="button" className="pd-btn" disabled={busy} onClick={() => simulate({ capacity, ...(editing ? { policy: draft } : {}) })}>
              {t('d.rounds.simulate')}
            </button>
            {published || daily || check || readOnly ? null : (
              <button type="button" className="pd-btn pri" disabled={busy} onClick={preparePublish}>
                {t('d.rounds.publish')}
              </button>
            )}
          </>
        }
      />
      <ReadOnlyNote />
      <RoundTabs round={round} tab="round" />
      {error ? <p className="pd-error">{error}</p> : null}
      {daily ? null : <RoundDates round={round} />}
      {savedNote && !published ? (
        <section className="pd-card dk-note" role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderLeft: '4px solid var(--success)' }}>
          <b>{savedNote}</b>
          <button
            type="button"
            className="pd-btn"
            disabled={busy}
            onClick={async () => {
              if (await simulate({ capacity })) setSavedNote(null);
            }}
          >
            {t('d.rounds.simTiers')}
          </button>
          <button type="button" className="pd-linkbtn" onClick={() => setSavedNote(null)}>
            {t('d.close')}
          </button>
        </section>
      ) : null}

      {published ? (
        <section className="pd-card dk-note" role="status" style={{ borderLeft: '4px solid var(--success)' }}>
          <b>{t('d.rounds.publishedBanner', { at: round.publishedAt ? fmtDateTime(round.publishedAt, lang) : '–' })}</b>
          <div className="pd-k">{t(daily ? 'd.rounds.publishedDaily' : 'd.rounds.publishedNote')}</div>
        </section>
      ) : null}
      {daily ? <DailyInfo round={round} shown={shown} /> : null}
      {check && !published ? (
        <PublishCheck check={check} result={result} names={names} anyway={anyway} setAnyway={setAnyway} busy={busy || readOnly} onPublish={publish} onCancel={() => setCheck(null)} simulated={!!sim} />
      ) : null}


      {result ? <SpacesBar result={result} pools={daily ? [] : (company?.pools ?? [])} policy={shown.policy} ownPoolIds={ownPoolIds} ownGranted={ownGranted} poolName={poolName} released={daily && !result.sources ? Math.max(0, result.capacity - shown.capacity) : 0} daily={daily} carParkName={carParks.map((c) => c.name).join(', ')} /> : <p className="pd-k">{t(daily ? 'd.rounds.noResultDaily' : 'd.rounds.noResult')}</p>}

      {editing ? (
        <section className="pd-card pd-stack" data-testid="round-tiers-edit">
          <CardHead title={t('d.lay.changeTiers')} />
          <TierEditor policy={draft} onChange={setDraft} generalPurpose={generalPurpose(round)} pools={pools} poolName={poolName} enums={enums} counts={tierCounts} savedRules={savedRules} savedRuleCounts={savedRuleCounts} />
          <FormActions onCancel={() => setEditing(false)} cancelLabel={t('d.cancel')} note={JSON.stringify(draft) === JSON.stringify(shown.policy) ? undefined : t('d.of.unsaved')}>
            <button type="button" className="pd-btn" disabled={busy} onClick={() => simulate({ capacity, policy: draft })}>
              {t('d.rounds.simTiers')}
            </button>
            <button
              type="button"
              className="pd-btn pri"
              disabled={busy || readOnly}
              onClick={async () => {
                const r = await run('PUT /api/rounds/:id/policy', { params: { id: round.id }, body: draft });
                if (r) {
                  setEditing(false);
                  setSavedNote(t('d.rounds.tiersSaved', { n: r.policy.tiers.length }));
                }
              }}
            >
              {t('d.rounds.saveTiers')}
            </button>
          </FormActions>
        </section>
      ) : null}

      {!published && !editing ? <PolicyDrift round={round} readOnly={readOnly} /> : null}

      <div className="dk-split">
        <section className="pd-card" style={{ flex: '0 1 300px', display: 'flex', flexDirection: 'column', gap: 6 }} aria-label={t('d.rounds.tiers')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <h2>{t('d.rounds.tiers')}</h2>
            {editing || readOnly || published ? null : (
              <button type="button" className="pd-btn pd-btn-s" data-testid="round-change-tiers" onClick={() => setEditing(true)}>
                {t('d.lay.changeTiers')}
              </button>
            )}
          </div>
          {policy.tiers.map((tier, i) => {
            const tr = result?.tiers.find((x) => x.tierId === tier.id);
            return (
              <button key={tier.id} type="button" className="dk-tier-pick" aria-pressed={sel === i} onClick={() => setSel(i)}>
                <span className="dk-num-badge" style={result ? tierBadge(i) : undefined}>{i + 1}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{l(tier.name)}</b>
                  <br />
                  <span className="pd-k">{conditionSentence(tier.who, lang, enumNames(enums))}</span>
                </span>
                <span style={{ whiteSpace: 'nowrap', fontWeight: 600, color: tr?.cutOffRank ? 'var(--accent)' : undefined }} title={result && (!tr || tr.granted === 0) ? emptyTierWhy(tier, tr ?? null, t) : undefined}>
                  {tr ? t('d.rounds.ofN', { a: tr.granted, b: tr.candidates }) : result ? t('d.rounds.ofN', { a: 0, b: 0 }) : '–'}
                </span>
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
            <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{result ? t('d.rounds.people', { n: stillWaiting(result.waitlist) }) : '–'}</span>
          </button>
          {result?.late?.length ? (
            <button type="button" className="dk-tier-pick" aria-pressed={sel === policy.tiers.length + 1} onClick={() => setSel(policy.tiers.length + 1)}>
              <span className="dk-num-badge">+</span>
              <span style={{ flex: 1 }}>
                <b>{t('d.rounds.late')}</b>
                <br />
                <span className="pd-k">{t('d.rounds.lateWho')}</span>
              </span>
              <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{t('d.rounds.people', { n: result.late.length })}</span>
            </button>
          ) : null}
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
          waitlist={sel > policy.tiers.length ? (result?.late ?? []) : sel === policy.tiers.length ? (result?.waitlist ?? []) : null}
          late={sel > policy.tiers.length}
          names={names}
          poolName={poolName}
          carParks={carParks}
          readOnly={readOnly || published}
          canGrant={!readOnly && !daily}
          pools={pools}
          allPools={company?.pools ?? []}
          lottery={result?.lottery}
          fullResult={result}
          carParkName={(cid) => company?.carParks.find((c) => c.id === cid)?.name ?? cid}
          enumNames={enumNames(enums)}
          tierName={(tid) => {
            const k = policy.tiers.findIndex((x) => x.id === tid);
            return k < 0 ? tid : `${k + 1}. ${l(policy.tiers[k]!.name)}`;
          }}
          shadow={shadowWords(policy, sel, l, t)}
        />
      </div>

      {result ? <AssignmentCard result={result} policy={shown.policy} names={names} carParkName={(cid) => company?.carParks.find((c) => c.id === cid)?.name ?? cid} /> : null}

      <Overrides round={round} names={names} readOnly={readOnly || published} displaced={displacedByPins(result, round.overrides)} />
    </>
  );
}

/**
 * R5 (N-02): who loses a space because of the desk's pins: for each person pinned in and granted,
 * the next one in line (tiers in order, then rank) who is not granted and not pinned out.
 */
export function displacedByPins(result: Pick<NonNullable<Round['result']>, 'tiers'> | null | undefined, overrides: RoundOverride[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!result) return out;
  const all = result.tiers.flatMap((x) => x.placements);
  const pinned = overrides.filter((o) => o.action === 'pinIn' && all.some((p) => p.employeeId === o.employeeId && p.granted)).map((o) => o.employeeId);
  const pinnedOut = new Set(overrides.filter((o) => o.action !== 'pinIn').map((o) => o.employeeId));
  const next = all.filter((p) => !p.granted && !pinnedOut.has(p.employeeId) && !pinned.includes(p.employeeId));
  pinned.forEach((id, i) => {
    const lost = next[i];
    if (lost) out.set(lost.employeeId, id);
  });
  return out;
}

function enumNames(enums: ReturnType<typeof useRuleEnums>): Record<string, string> {
  return Object.fromEntries(Object.values(enums).flatMap((xs) => (xs ?? []).map((o) => [o.value, o.label])));
}

/** "Where the N spaces go": granted per tier from the round's capacity, then what is left. */
function SpacesBar({ result, pools, policy, ownPoolIds, ownGranted, poolName, released, daily, carParkName }: { result: NonNullable<Round['result']>; pools: SpacePool[]; policy: RoundPolicy; ownPoolIds: Set<string>; ownGranted: number; poolName(id: string): string; released: number; daily?: boolean; carParkName: string }) {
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
  const notGiven = notGivenOf(left, result.tiers.flatMap((tr) => tr.placements), pools);
  // Run 5 D-06: a daily round says why spaces stay free while people wait, and why more people than spaces are granted.
  const waiting = stillWaiting(result.waitlist);
  const noSlot = result.waitlist.filter((p) => noteParts(p.note).some((x) => x.key === 'noSlot')).length;
  const people = result.tiers.reduce((a, tr) => a + tr.granted, 0);
  const why = daily
    ? [
        notGiven.other && !waiting ? t('d.r3.rounds.nobodyElse', { n: notGiven.other }) : null,
        notGiven.other && noSlot ? t('d.r3.rounds.slotFull', { w: noSlot, n: notGiven.other }) : null,
        notGiven.other && waiting && !noSlot ? t('d.r3.rounds.leftOther', { n: notGiven.other }) : null,
        people > result.capacity ? t('d.r3.rounds.halves', { people, spaces: result.capacity }) : null,
      ].filter((x): x is string => !!x)
    : [];
  return (
    <section className="pd-card" aria-label={t('d.rounds.whereGo', { n: result.capacity })}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <b>{t('d.b4.rounds.bar', { n: fmtNum(result.capacity, lang) })}</b>
        <span className="pd-k">
          {notGiven.kept.map((k) => `${t(`d.rounds.keptFree.${k.feature}`, { n: k.n })} · `).join('')}
          {notGiven.other && !daily ? `${t('d.rounds.notGiven', { n: notGiven.other })} · ` : ''}
          {released ? `${t('d.rounds.releasedNote', { pool: fmtNum(result.capacity - released, lang), n: released })} · ` : ''}
          {t('d.rounds.waitNote', { n: stillWaiting(result.waitlist) })}
          {result.late?.length ? ` · ${t('d.rounds.lateNote', { n: result.late.length })}` : ''}
          {ownGranted && !daily ? ` · ${t('d.rounds.ownPools', { n: ownGranted, pools: [...ownPoolIds].map(poolName).join(', ') })}` : ''}
        </span>
      </div>
      {why.length ? (
        <ul className="pd-k" style={{ margin: '0 0 8px', paddingLeft: 18 }} data-testid="round-why">
          {why.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      <div className="pd-bar" style={{ height: 16 }} aria-hidden="true">
        {parts.map((p) => (
          <span key={p.label} style={{ width: `${(p.n / Math.max(1, result.capacity)) * 100}%`, background: p.colour }} />
        ))}
      </div>
      <SegmentsLeft result={result} carParkName={carParkName} />
    </section>
  );
}

/**
 * R6 (N-13, D-06): a daily round that left spaces while people wait: per time of day, what is free
 * and what is full, so the reason shows (the waiting people asked for a full time).
 */
function SegmentsLeft({ result, carParkName }: { result: NonNullable<Round['result']>; carParkName: string }) {
  const { t } = useI18n();
  const segs = result.segments ?? [];
  if (!segs.some((x) => x.free > 0) || !stillWaiting(result.waitlist)) return null;
  return (
    <div data-testid="segments-left" style={{ marginTop: 8 }}>
      <b>
        {t('d.r6.daily.unused')} · {carParkName}
      </b>
      <div className="pd-k">{t('d.r6.daily.unusedNote')}</div>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
        {segs.map((x) => {
          const [from = '', to = ''] = x.seg.split('-');
          return <li key={x.seg}>{x.free > 0 ? t('d.r6.daily.segFree', { from, to, n: x.free }) : t('d.r6.daily.segFull', { from, to, w: x.waiting })}</li>;
        })}
      </ul>
    </div>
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
  canGrant,
  enumNames: en,
  tierName,
  late,
  pools,
  allPools,
  lottery,
  carParkName,
  shadow,
  fullResult,
}: {
  /** The whole simulation shown (R5: who a pin pushes out may sit in a later tier). */
  fullResult?: Round['result'] | null;
  allPools: import('@pareto/parking').SpacePool[];
  lottery?: NonNullable<Round['result']>['lottery'];
  carParkName(id: string): string;
  /** "Nobody reaches this tier" when an earlier tier takes everyone (R5). */
  shadow?: string | null;
  late?: boolean;
  pools: { id: string; carParkId: string }[];
  round: Round;
  tier: Tier | null;
  index: number;
  result: TierResult | null;
  waitlist: Placement[] | null;
  names: Record<string, string>;
  poolName(id: string): string;
  carParks: { id: string; name: string }[];
  readOnly: boolean;
  /** The desk user may decide requests. */
  canGrant: boolean;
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
  const poolCarPark = new Map(pools.map((p) => [p.id, p.carParkId]));
  const carParkOf = (p: Placement) => p.carParkId ?? (p.poolId ? poolCarPark.get(p.poolId) : undefined);
  const [open, setOpen] = useState<string | null>(null);
  const drawn = drawnIn(lottery, tier?.id ?? null);
  const displaced = displacedByPins(fullResult ?? null, round.overrides);
  // N3: the space column shows exceptions only: the car park when the round has several, and flags.
  const manyParks = carParks.length > 1;
  const spaceShown = (p: Placement) => !!p.granted && !!p.assigned && (manyParks || !!p.assigned.space || assignmentParts(p.assigned, carParkName, t).flags.length > 0);
  const showSpace = !waitlist && rows.some(spaceShown);
  const [granting, setGranting] = useState<Placement | null>(null);
  const cols = 6;
  const rowActions = (p: Placement): RowAction[] => {
    const name = names[p.employeeId] ?? p.employeeId;
    const pick = (action: OverrideAction, carParkId?: string) => () => {
      setGranting(null);
      setPending({ employeeId: p.employeeId, action, ...(carParkId ? { carParkId } : {}) });
      setReason('');
      // R5 (N-02): the form opens under the row; bring it into view and focus the reason.
      setTimeout(() => {
        const el = document.getElementById(`override-${p.employeeId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        (el?.querySelector('input') as HTMLInputElement | null)?.focus();
      }, 50);
    };
    const out: RowAction[] = [];
    if (!readOnly) {
      if (!p.granted) out.push({ label: t('d.override.pinIn'), onClick: pick('pinIn') });
      if (p.granted) out.push({ label: t('d.override.pinOut'), onClick: pick('pinOut') });
      if (manyParks) for (const c of carParks.filter((c) => c.id !== carParkOf(p))) out.push({ label: t('d.override.moveTo', { name: c.name }), onClick: pick('moveCarPark', c.id) });
    }
    // The desk's override outside the round (it was "Other decision" on the request page): a grant now, with its terms.
    // R5 (N-02): late requests too (they wait for no round).
    if (!p.granted && canGrant) out.push({ label: t('d.b4.rounds.grantOutside'), onClick: () => { setPending(null); setGranting(p); setTimeout(() => document.getElementById('grant-outside')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50); } });
    out.push({ label: t('d.b4.rounds.openRequest', { name }), href: href('requests', p.requestId) });
    return out;
  };
  const replacing = pending ? overrideOf.get(pending.employeeId) : undefined;
  const keyCol = waitlist ? t('d.rounds.from') : tier?.grantAll ? t('d.rounds.key') : tier?.rankedBy[0] ? rankSentence([tier.rankedBy[0]], lang).split(';')[0]!.split(',')[0]! : t('d.rounds.key');

  return (
    <section className="pd-card" style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label={t('d.rounds.tierDetail')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <h2>{tier ? `${index + 1} · ${l(tier.name)}` : late ? t('d.rounds.late') : t('d.rounds.waitlist')}</h2>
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
          <span>{purposesOf(tier, generalPurpose(round), allPools).map((x) => t(`d.k4.draws.${x}`)).join(' → ')}</span>
          {lottery && drawn.size ? (
            <>
              <span className="pd-k">{t('d.k4.tieBreak')}</span>
              <span>{t('d.k4.lotterySeed', { seed: lottery.seed, n: drawn.size })}</span>
            </>
          ) : null}
        </div>
      ) : late ? (
        <p className="pd-k" style={{ margin: 0 }}>
          {t('d.rounds.lateExplain', { closes: fmtDateTime(round.closesAt, lang) })}
        </p>
      ) : (
        <div className="dk-dl">
          <span className="pd-k">{t('d.tiers.ranked')}</span>
          <span>{rankSentence(round.policy.waitlistRankedBy, lang)}</span>
        </div>
      )}
      {tier && shadow ? (
        <p className="dk-note" role="note" style={{ margin: 0, borderLeft: '4px solid var(--signal)' }}>
          {shadow}
        </p>
      ) : null}
      {tier && result && result.granted === 0 && !shadow ? <p className="dk-note pd-k" style={{ margin: 0 }}>{emptyTierWhy(tier, result, t)}</p> : null}
      {error ? <p className="pd-error">{error}</p> : null}
      {rows.length === 0 ? (
        tier && ((result && result.granted === 0) || shadow) ? null : <p className="pd-k">{tier && !result ? emptyTierWhy(tier, null, t) : t('d.rounds.nobody')}</p>
      ) : (
        <TableBox>
          <table className="pd-table pd-datatable">
            <thead>
              <tr>
                <th className="num">{t('d.rounds.rank')}</th>
                <th>{t('d.col.employee')}</th>
                <th>
                  <div style={{ maxWidth: 80, whiteSpace: 'normal' }}>{keyCol}</div>
                </th>
                <th>{t('d.rounds.result')}</th>
                <th>{t('d.rounds.note')}</th>
                <th className="pd-col-actions">
                  <span className="dk-sr">{t('d.rounds.actions')}</span>
                </th>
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
                        <td colSpan={cols} className="pd-k" style={{ textAlign: 'center', padding: 4 }}>
                          ⋯
                        </td>
                      </tr>
                    ) : null}
                    <tr className={cutOff !== null && p.rank === cutOff + 1 && !waitlist ? 'dk-cutoff' : undefined}>
                      <td className="num">{p.rank}</td>
                      <td>
                        <a href={href('people', p.employeeId)} style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {names[p.employeeId] ?? p.employeeId}
                        </a>
                      </td>
                      <td>
                        {late ? (
                          fmtDateTime(String(p.key), lang)
                        ) : waitlist ? (
                          p.tierId ? tierName(p.tierId) : '–'
                        ) : p.score ? (
                          <button type="button" className="pd-linkbtn" aria-expanded={open === p.employeeId} title={scoreTitle(p, lang)} onClick={() => setOpen(open === p.employeeId ? null : p.employeeId)}>
                            {keyText(p.key, lang)} ▾
                          </button>
                        ) : (
                          keyText(p.key, lang)
                        )}
                      </td>
                      <td>
                        <span className="pd-pill" title={l(p.sentence)} style={p.granted ? { background: 'var(--accent-tint)', color: 'var(--accent)' } : { background: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                          {p.granted ? t('d.rounds.grantedPill') : t('d.rounds.notGrantedPill')}
                        </span>
                        {o ? ' ' : null}
                        {o ? (
                          <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)', marginLeft: 4 }} title={o.reason}>
                            {t(`d.override.${o.action}`)}
                          </span>
                        ) : null}
                        {/* N3: the space only when it is an exception (several car parks, a named space, a flag). */}
                        {showSpace && spaceShown(p) ? (
                          <div style={{ marginTop: 4 }}>
                            <SpaceCell p={p} carParkName={carParkName} showPark={manyParks} />
                          </div>
                        ) : null}
                      </td>
                      <td className="pd-k">
                        <div style={{ maxWidth: 150, whiteSpace: 'normal' }}>
                        {drawn.has(p.employeeId) ? (
                          <span className="pd-pill" style={{ background: 'var(--bg-alt)', color: 'var(--text)', marginRight: 4 }} title={t('d.k4.drawnTitle', { seed: lottery?.seed ?? 0 })}>
                            {t('d.k4.drawn', { seed: lottery?.seed ?? 0 })}
                          </span>
                        ) : null}
                        {[p.note === 'late' ? t('d.rounds.lateTag') : noteText(p.note, t, names), p.fellFrom?.length ? t('d.rounds.fellFrom', { tiers: p.fellFrom.map(tierName).join(', ') }) : '', displaced.has(p.employeeId) ? t('d.r5.lostToPin', { name: names[displaced.get(p.employeeId)!] ?? displaced.get(p.employeeId)! }) : ''].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="pd-col-actions">
                        <RowMenu actions={rowActions(p)} label={t('d.rounds.overrideFor', { name: names[p.employeeId] ?? p.employeeId })} />
                      </td>
                    </tr>
                    {open === p.employeeId && p.score ? (
                      <tr>
                        <td colSpan={cols} style={{ background: 'var(--bg-alt)' }}>
                          <ScoreParts p={p} />
                        </td>
                      </tr>
                    ) : null}
                    {isPending ? (
                      <tr id={`override-${p.employeeId}`}>
                        <td colSpan={cols} style={{ background: 'var(--bg-alt)' }}>
                          <form
                            style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
                            onSubmit={async (e) => {
                              e.preventDefault();
                              const r = await run('POST /api/rounds/:id/overrides', { params: { id: round.id }, body: { employeeId: pending.employeeId, action: pending.action, reason, ...(pending.carParkId ? { carParkId: pending.carParkId } : {}) } });
                              if (r) setPending(null);
                            }}
                          >
                            <b>{t(`d.override.${pending.action}`)}</b>
                            {replacing ? (
                              <span className="pd-k" role="alert" style={{ flexBasis: '100%', color: 'var(--signal)' }}>
                                {t('d.rounds.replaces', { what: t(`d.override.${replacing.action}`), reason: replacing.reason })}
                              </span>
                            ) : null}
                            <input className="dk-input" style={{ flex: '1 1 260px' }} required aria-label={t('d.rounds.reason')} placeholder={t('d.rounds.reasonPh')} value={reason} onChange={(e) => setReason(e.target.value)} />
                            <button type="submit" className="pd-btn pri" disabled={busy || !reason.trim()}>
                              {replacing ? t('d.rounds.replaceKeep') : t('d.rounds.keep')}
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
        </TableBox>
      )}
      {granting ? (
        // Under the table, not in a row: the form would widen the table's columns.
        <div id="grant-outside" className="dk-note" style={{ borderLeft: '4px solid var(--accent)' }}>
          <GrantOutside key={granting.requestId} requestId={granting.requestId} name={names[granting.employeeId] ?? granting.employeeId} onClose={() => setGranting(null)} />
        </div>
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span className="pd-k">
          {late
            ? t('d.rounds.lateFoot')
            : waitlist
            ? t('d.rounds.waitFoot')
            : result?.cutOffRank
              ? t('d.rounds.cutFoot', { rank: result.cutOffRank, n: result.candidates - result.granted })
              : result && result.candidates > 0 && result.granted === result.candidates
                ? t('d.rounds.allFoot')
                : result && result.candidates > 0 && result.granted === 0
                  ? t('d.rounds.noneFoot')
                  : ''}
        </span>
        {shownIdx.length < rows.length ? (
          <button type="button" className="pd-linkbtn" onClick={() => setAll(true)}>
            {t('d.rounds.showAll', { n: rows.length })}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Overrides({ round, names, readOnly, displaced }: { round: Round; names: Record<string, string>; readOnly: boolean; displaced: Map<string, string> }) {
  const { t, lang } = useI18n();
  const { run, busy } = useAction();
  // R5 (N-02): the desk user's name, not their id.
  const users = useRoute('GET /api/demo/users', {});
  const deskName = (id: string) => (users.state === 'ok' ? users.data.desk.find((u) => u.id === id)?.name : undefined) ?? id;
  const lostTo = new Map([...displaced].map(([lost, pinned]) => [pinned, lost]));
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
              <td>
                {o.reason}
                {lostTo.has(o.employeeId) ? (
                  <div className="pd-k" data-testid="pin-displaces">
                    {t('d.r5.pinTakes', { name: names[lostTo.get(o.employeeId)!] ?? lostTo.get(o.employeeId)! })}
                  </div>
                ) : null}
              </td>
              <td className="pd-k">
                {deskName(o.by)} · {fmtDateTime(o.at, lang)}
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

type TFn = (k: string, v?: Record<string, string | number>) => string;

/** Why a tier placed nobody (B3-04). */
function emptyTierWhy(tier: Tier, tr: TierResult | null, t: TFn): string {
  if (tier.poolIds.length === 0 && !tier.poolPurposes?.length) return t('d.rounds.whyNoPool');
  // Not run or simulated yet: say so, not "nobody meets the rule" (Claire: tier 1 empty until Simulate).
  if (!tr) return t('d.rounds.whyNotRun');
  if (tr.candidates === 0) return t('d.rounds.whyNoOne');
  return t('d.rounds.whyNoSpace', { n: tr.candidates });
}

function scoreTitle(p: Placement, lang: Parameters<typeof fieldLabel>[1]): string {
  return (p.score?.parts ?? []).map((x) => `${fieldLabel(x.field, lang)}: ${fmtNum(x.points, lang)} / ${fmtNum(x.max, lang)}`).join('\n');
}

/** The parts of a weighted score, so a cut-off by 0.2 points can be explained (B3-03). */
function ScoreParts({ p }: { p: Placement }) {
  const { t, lang } = useI18n();
  if (!p.score) return null;
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
      <b>{t('d.rounds.scoreTotal', { n: fmtNum(p.score.total, lang) })}</b>
      {p.score.parts.map((x) => (
        <span key={x.field} className="pd-k">
          {fieldLabel(x.field, lang)}: <b style={{ color: 'var(--text)' }}>{fmtNum(x.points, lang)}</b> / {fmtNum(x.max, lang)}
        </span>
      ))}
    </div>
  );
}

/** A daily round: the day it covers, when the clock runs it, where its spaces come from (A4-04, B3-07). */
function DailyInfo({ round, shown }: { round: Round; shown: Round }) {
  const { t, lang } = useI18n();
  const released = shown.result ? Math.max(0, shown.result.capacity - shown.capacity) : null;
  return (
    <section className="pd-card dk-note" aria-label={t('d.rounds.dailyTitle')}>
      <b>{t('d.rounds.dailyCovers', { day: fmtDay(round.covers.from, lang) })}</b>
      <div className="pd-k">
        {round.status === 'published' ? t('d.rounds.dailyRan', { at: fmtWhen(round.runsAt, lang, t) }) : t('d.rounds.dailyRuns', { at: fmtWhen(round.runsAt, lang, t) })}
      </div>
      <div className="pd-k">
        {released === null
          ? t('d.rounds.dailySpacesBefore', { pool: shown.capacity })
          : shown.result?.sources
            ? t('d.r3.rounds.dailySources', { ...shown.result.sources, total: shown.result.capacity })
            : t('d.rounds.dailySpaces', { pool: shown.capacity, n: released, total: shown.capacity + released })}
      </div>
    </section>
  );
}

/** First letter up: "today at 15:00" opening a table cell. */
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const KIND_ORDER: PrepublishItem['kind'][] = ['openAppeal', 'carpoolPending', 'proofToCheck', 'addressToFix', 'notInRound', 'lateRequest'];

/** Publish step 2 (A1-05, B3-06): what to clear first, who is told, and that it cannot be undone. */
function PublishCheck({
  check,
  result,
  names,
  anyway,
  setAnyway,
  busy,
  simulated,
  onPublish,
  onCancel,
}: {
  check: PrepublishCheck;
  result: Round['result'];
  names: Record<string, string>;
  anyway: boolean;
  setAnyway(v: boolean): void;
  busy: boolean;
  simulated: boolean;
  onPublish(): void;
  onCancel(): void;
}) {
  const { t, lang } = useI18n();
  // Granted and waitlisted from the result on screen (a simulation can differ from the stored run); refused from the check.
  const shownCounts = outcomeCounts(result, []);
  const told = { granted: shownCounts.granted, waitlisted: shownCounts.waitlisted, refused: check.notifies.refused };
  const open = check.items.length;
  return (
    <section className="pd-card" aria-label={t('d.rounds.checkTitle')} style={{ display: 'flex', flexDirection: 'column', gap: 10, borderLeft: `4px solid ${open ? 'var(--signal)' : 'var(--success)'}` }}>
      <h2>{t('d.rounds.checkTitle')}</h2>
      <p className="pd-k" style={{ margin: 0 }}>
        {t(simulated ? 'd.rounds.checkSim' : 'd.rounds.checkStored', { date: result?.ranAt ? fmtDateTime(result.ranAt, lang) : '–', n: told.granted + told.waitlisted + told.refused })}
      </p>
      {open === 0 ? (
        <p style={{ margin: 0 }}>{t('d.rounds.checkClear')}</p>
      ) : (
        <>
          <p style={{ margin: 0 }}>{t('d.rounds.checkOpen', { n: open })}</p>
          {KIND_ORDER.filter((k) => check.counts[k] > 0).map((k) => (
            <div key={k}>
              <b>
                {t(`d.rounds.check.${k}`)} ({check.counts[k]})
              </b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {check.items
                  .filter((i) => i.kind === k)
                  .map((i) => (
                    <li key={i.kind + i.requestId}>
                      <a href={href('people', i.employee.id)} style={{ fontWeight: 600 }}>
                        {names[i.employee.id] ?? i.employee.name}
                      </a>{' '}
                      {/* R1 (D-07b): the request by what it says, not its id. */}
                      <span className="pd-k">
                        · <a href={href('requests', i.requestId)}>{t(i.text.key, i.text.params)}</a>
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </>
      )}
      {check.leavers?.length ? (
        <div>
          <b>
            {t('d.leave.inRound', { n: check.leavers.length })}
          </b>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {check.leavers.map((x) => (
              <li key={x.requestId}>
                <a href={href('people', x.employee.id)} style={{ fontWeight: 600 }}>
                  {names[x.employee.id] ?? x.employee.name}
                </a>{' '}
                <span className="pd-k">· {t('d.leave.lastDay', { day: fmtDate(x.lastDay, lang, 0) })}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {check.addresses?.length ? (
        <div data-testid="prepublish-addresses">
          <b>{t('d.r1.addresses', { n: check.addresses.length })}</b>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {check.addresses.map((x) => (
              <li key={x.requestId}>
                <a href={href('people', x.employee.id)} style={{ fontWeight: 600 }}>
                  {names[x.employee.id] ?? x.employee.name}
                </a>{' '}
                <span className="pd-k">· {t(`d.r1.addr.${x.why}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {check.outside ? (
        <div data-testid="prepublish-outside">
          <b>{t('d.r6.outside', { n: check.outside.granted + check.outside.refused })}</b>{' '}
          <span className="pd-k">· {t('d.r6.outsideNote', check.outside)}</span>
        </div>
      ) : null}
      {check.late ? (
        <div role="note" data-testid="prepublish-late" style={{ borderLeft: '4px solid var(--signal)', paddingLeft: 10 }}>
          <b>{t('d.r6.lateStart', { today: fmtDate(check.late.today, lang, 0), from: fmtDate(check.late.periodFrom, lang, 0) })}</b>
          <div className="pd-k">{t('d.r6.lateStartNote')}</div>
        </div>
      ) : null}
      {check.assignment ? (
        <div role="note" style={{ borderLeft: '4px solid var(--signal)', paddingLeft: 10 }}>
          <b>{t('d.k4.checkSpaces')}</b>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {check.assignment.text.map((x) => (
              <li key={x.key}>{t(x.key, x.params)}</li>
            ))}
          </ul>
          <span className="pd-k">{t('d.k4.checkSpacesNote')}</span>
        </div>
      ) : null}
      <div className="dk-dl">
        <span className="pd-k">{t('d.rounds.told')}</span>
        <span>{t('d.rounds.toldCounts', told)}</span>
      </div>
      <p style={{ margin: 0, fontWeight: 600 }}>{t('d.rounds.noUndo')}</p>
      {open ? (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} />
          {t('d.rounds.anyway', { n: open })}
        </label>
      ) : null}
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="pd-btn pri" disabled={busy || (open > 0 && !anyway)} onClick={onPublish}>
          {t('d.rounds.publishYes', { n: told.granted })}
        </button>
        <button type="button" className="pd-btn" onClick={onCancel}>
          {t('d.cancel')}
        </button>
      </span>
    </section>
  );
}

/** How many people each saved rule matches now, for the tier editor's picker (R5). */
function useSavedRuleCounts(rules: SavedRule[], on: boolean, siteIds?: string[]): Record<string, number | null> {
  const { client } = useApi();
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const key = JSON.stringify([rules.map((r) => r.id), siteIds ?? []]);
  useEffect(() => {
    if (!on || !rules.length) return;
    let live = true;
    Promise.all(rules.map((r) => client.call('POST /api/eligibility/count', { body: { condition: r.condition, ...(siteIds?.length ? { siteIds } : {}) } }).then((c) => c.eligible, () => null))).then(
      (ns) => live && setCounts(Object.fromEntries(rules.map((r, i) => [r.id, ns[i] ?? null]))),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client, on]);
  return counts;
}

/** Live "n pass" per tier and per rule (B3-04): asks the API again 400 ms after the last edit. */
function useTierCounts(policy: RoundPolicy, on: boolean, siteIds?: string[]): (EligibilityCount | null)[] {
  const { client } = useApi();
  const [counts, setCounts] = useState<(EligibilityCount | null)[]>([]);
  const key = JSON.stringify([policy.tiers.map((x) => x.who), siteIds ?? []]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const timer = setTimeout(() => {
      Promise.all(
        policy.tiers.map((x) => client.call('POST /api/eligibility/count', { body: { condition: x.who, ...(siteIds?.length ? { siteIds } : {}) } }).catch(() => null)),
      ).then((r) => live && setCounts(r));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client, on]);
  return counts;
}

/** K4: the space a granted person got: car park and space, features, and how their wishes fared. */
function SpaceCell({ p, carParkName, showPark }: { p: Placement; carParkName(id: string): string; showPark: boolean }) {
  const { t } = useI18n();
  if (!p.granted || !p.assigned) return <span className="pd-k">–</span>;
  const { space, flags } = assignmentParts(p.assigned, carParkName, t);
  const tone = { ok: ['var(--success-tint)', 'var(--success)'], warn: ['var(--signal-tint)', 'var(--signal)'], info: ['var(--accent-tint)', 'var(--accent)'] } as const;
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
      {showPark || p.assigned.space ? <span style={{ whiteSpace: 'nowrap' }}>{showPark ? space : space.split(' · ').slice(1).join(' · ')}</span> : null}
      {flags.map((f) => (
        <span key={f.key} className="pd-pill" style={{ background: tone[f.tone][0], color: tone[f.tone][1] }}>
          {t(f.key)}
        </span>
      ))}
    </span>
  );
}

/**
 * N3: a grant outside the round, from the results row menu (it was "Other decision" on the request
 * page): the request's grant terms form (car park, dates, review, condition, preview) with a reason.
 */
function GrantOutside({ requestId, name, onClose }: { requestId: string; name: string; onClose(): void }) {
  const { t } = useI18n();
  const { client } = useApi();
  const [d, setD] = useState<Detail | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    client.call('GET /api/requests/:id', { params: { id: requestId } }).then((x) => live && setD(x), () => live && setD(null));
    return () => {
      live = false;
    };
  }, [client, requestId]);
  if (done)
    return (
      <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>{done.join(' ')}</b>
        <button type="button" className="pd-linkbtn" onClick={onClose}>
          {t('d.close')}
        </button>
      </div>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-label={t('d.b4.rounds.grantOutsideFor', { name })}>
      <span className="pd-k">{t('d.b4.rounds.grantOutsideNote')}</span>
      <label className="dk-field" style={{ maxWidth: 560 }}>
        <span className="pd-k">{t('d.task.reason', { name })}</span>
        <input className="dk-input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {d ? <GrantTermsForm d={d} reason={reason} onSaved={setDone} onBack={onClose} /> : <span className="pd-k">…</span>}
    </div>
  );
}

const KEPT_KEY = 'pd.desk.round.kept';

/** A short fingerprint of a text (not for security): which version of a round's tiers was kept. */
function hashOf(x: string): string {
  let h = 5381;
  for (let i = 0; i < x.length; i++) h = ((h << 5) + h + x.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Company configuration review (Cyprien 10 Dec): a round whose tiers differ from its tier policy
 * asks whether they go into the policy (the next rounds start from it) or stay with this round.
 * "Keep" is remembered per round in this browser; the note comes back if the tiers change again.
 */
function PolicyDrift({ round, readOnly }: { round: Round; readOnly: boolean }) {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/round-policies', {});
  const { run, busy, error } = useAction();
  const [done, setDone] = useState<string | null>(null);
  const lib = res.state === 'ok' ? res.data.find((p) => p.id === round.policy.id) : undefined;
  const diff = lib ? policyDiff(round.policy, lib) : null;
  const stamp = `${round.id}:${hashOf(JSON.stringify(round.policy))}`;
  const [kept, setKept] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(KEPT_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  if (done) return <p className="pd-k" role="status">{done}</p>;
  if (!lib || !diff || kept.includes(stamp)) return null;
  const what = [
    diff.added.length ? t('d.pol.added', { n: diff.added.length }) : '',
    diff.removed.length ? t('d.pol.removed', { n: diff.removed.length }) : '',
    diff.changed.length ? t('d.pol.changed', { n: diff.changed.length }) : '',
    diff.other ? t('d.pol.other') : '',
  ]
    .filter(Boolean)
    .join(', ');
  const keep = () => {
    const next = [...kept, stamp].slice(-50);
    setKept(next);
    try {
      localStorage.setItem(KEPT_KEY, JSON.stringify(next));
    } catch {
      /* private mode: asked again next time */
    }
    setDone(t('d.pol.kept'));
  };
  const save = async () => {
    // The policy keeps its own name, seed and round settings; the round's tiers and ranking go in.
    const body: RoundPolicy = { ...lib, tiers: round.policy.tiers, waitlistRankedBy: round.policy.waitlistRankedBy, renewalTier: round.policy.renewalTier, departmentFloorPct: round.policy.departmentFloorPct, ...(round.policy.tieBreak ? { tieBreak: round.policy.tieBreak } : {}) };
    if (await run('PUT /api/round-policies/:id', { params: { id: lib.id }, body })) setDone(t('d.pol.savedTo'));
  };
  return (
    <section className="pd-card dk-note" role="note" data-testid="policy-drift" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span>{t('d.pol.differs', { policy: l(lib.name), what })}</span>
      {readOnly ? null : (
        <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="pd-btn pri" disabled={busy} onClick={save}>
            {t('d.pol.saveTo', { policy: l(lib.name) })}
          </button>
          <button type="button" className="pd-btn" disabled={busy} onClick={keep}>
            {t('d.pol.keep')}
          </button>
        </span>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}
