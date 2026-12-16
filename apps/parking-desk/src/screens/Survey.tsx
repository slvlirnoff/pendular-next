/**
 * A21 Commute survey (SV4, SV6, Cyprien 14 Dec 2026): the desk sets up the yearly campaign
 * (audience, dates, reminders, reward, measures, up to 5 company questions from the bank or its
 * own), launches and closes it, follows the answers per site and department, reads the results
 * (views as totals, the people who asked to be contacted by name) and draws the prize winners.
 * The offers that need the usual week first are picked here too.
 */
import { useState } from 'react';
import type { SurveyCampaignView, SurveysView } from '@pareto/parking/contract';
import type { Localized, SurveyCampaign, SurveyMeasure, SurveyQuestion, SurveyResults } from '@pareto/parking';
import { CardHead, DateField, FormActions, href, ListCard, Notice, Panel, RowMenu, ScreenHead, Show, StatTile, StatTiles, Tabs, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction } from '../lib/data.js';
import { useCanWrite } from '../lib/roles.js';
import { fmtDate } from '../lib/format.js';

const TABS = ['progress', 'results', 'setup'] as const;
type Tab = (typeof TABS)[number];
const LANGS = ['fr', 'en', 'de', 'it'] as const;
const MAX_QUESTIONS = 5;

export function SurveyScreen({ year, tab }: { year?: string; tab?: string }) {
  const res = useRoute('GET /api/surveys', {});
  return <Show res={res}>{(v) => <SurveyBody v={v} year={year ? Number(year) : undefined} tab={tab as Tab | undefined} />}</Show>;
}

function SurveyBody({ v, year, tab }: { v: SurveysView; year?: number; tab?: Tab }) {
  const { t, lang } = useI18n();
  const write = useCanWrite('survey');
  const { run, busy, error } = useAction();
  const years = [...new Set([...v.campaigns.map((c) => c.campaign.year), v.draft.year])].sort((a, b) => b - a);
  const y = year ?? v.campaigns.find((c) => c.state === 'open')?.campaign.year ?? v.campaigns[0]?.campaign.year ?? v.draft.year;
  const cv = v.campaigns.find((c) => c.campaign.year === y) ?? null;
  const on: Tab = tab ?? (cv && cv.state !== 'draft' ? 'progress' : 'setup');
  const c = cv?.campaign;
  const state = cv?.state ?? 'none';
  const canDraw = !!c && c.reward.kind === 'draw' && state === 'closed' && !c.draw;
  const go = (p: 'launch' | 'close' | 'draw') => run(`POST /api/surveys/:year/${p}` as 'POST /api/surveys/:year/launch', { params: { year: String(y) } });
  return (
    <>
      <ScreenHead
        id="A21"
        title={t('d.sv.title', { year: y })}
        status={<span className="pd-pill">{t(`d.sv.state.${state}`)}</span>}
        sub={c ? t('d.sv.window', { from: fmtDate(c.opensOn, lang), to: fmtDate(c.closesOn, lang) }) : t('d.sv.noneYet')}
        actions={
          <>
            {years.length > 1 ? (
              <select className="pd-select" aria-label={t('d.sv.year')} value={y} onChange={(e) => (location.hash = href('survey', e.target.value, on))}>
                {years.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            ) : null}
            {write && state === 'draft' ? (
              <button className="pd-btn pri" disabled={busy} onClick={() => void go('launch')}>
                {t('d.sv.launch')}
              </button>
            ) : null}
            {write && (state === 'open' || state === 'scheduled') ? (
              <button className="pd-btn" disabled={busy} onClick={() => void go('close')}>
                {t('d.sv.close')}
              </button>
            ) : null}
            {write && canDraw ? (
              <button className="pd-btn pri" disabled={busy} onClick={() => void go('draw')}>
                {t('d.sv.draw')}
              </button>
            ) : null}
          </>
        }
      />
      <Tabs label={t('d.sv.title', { year: y })} value={on} items={TABS.map((x) => ({ id: x, label: t(`d.sv.tab.${x}`), href: href('survey', String(y), x), disabled: x !== 'setup' && !cv }))} />
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {on === 'progress' && cv ? <Progress cv={cv} /> : null}
      {on === 'results' && cv ? <Results year={y} cv={cv} /> : null}
      {on === 'setup' ? <Setup v={v} year={y} cv={cv} write={write} /> : null}
    </>
  );
}

// --- progress --------------------------------------------------------------------------------

function Progress({ cv }: { cv: SurveyCampaignView }) {
  const { t, lang } = useI18n();
  const p = cv.progress;
  const c = cv.campaign;
  const sites = useRoute('GET /api/company', {});
  const siteName = (id: string) => (sites.state === 'ok' ? sites.data.sites.find((s) => s.id === id)?.name : undefined) ?? id;
  return (
    <div className="pd-stack">
      <StatTiles>
        <StatTile label={t('d.sv.answered')} value={`${p.answered} / ${p.staff}`} sub={t('d.sv.pctOf', { pct: p.pct, target: c.targetPct })} tone={p.pct >= c.targetPct ? 'ok' : undefined} />
        <StatTile label={t('d.sv.nextReminder')} value={cv.nextReminder ? fmtDate(cv.nextReminder.on, lang) : '–'} sub={cv.nextReminder ? t('d.sv.reminderPeople', { n: cv.nextReminder.people }) : t('d.sv.noReminder')} />
        <StatTile label={t('d.sv.reward')} value={t(`d.sv.rewardKind.${c.reward.kind}`)} sub={c.draw ? t('d.sv.drawn', { n: c.draw.winners.length, date: fmtDate(c.draw.at.slice(0, 10), lang) }) : undefined} />
      </StatTiles>
      {p.low.length ? <Notice tone="warn">{t('d.sv.low', { groups: p.low.join(', ') })}</Notice> : null}
      <ListCard title={t('d.sv.bySite')} count={p.bySite.length}>
        <CountTable rows={p.bySite.map((r) => ({ key: r.siteId, label: siteName(r.siteId), ...r }))} />
      </ListCard>
      <ListCard title={t('d.sv.byDept')} count={p.byDepartment.length}>
        <CountTable rows={p.byDepartment.map((r) => ({ key: r.department, label: r.department, ...r }))} low={p.low} />
      </ListCard>
    </div>
  );
}

function CountTable({ rows, low }: { rows: { key: string; label: string; staff: number; answered: number; pct: number }[]; low?: string[] }) {
  const { t } = useI18n();
  return (
    <table className="pd-table">
      <thead>
        <tr>
          <th>{t('d.sv.group')}</th>
          <th className="num">{t('d.sv.staff')}</th>
          <th className="num">{t('d.sv.answered')}</th>
          <th className="num">%</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>
              {r.label}
              {low?.includes(r.key) ? <span className="pd-k"> · {t('d.sv.lowOne')}</span> : null}
            </td>
            <td className="num">{r.staff}</td>
            <td className="num">{r.answered}</td>
            <td className="num">{r.pct}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// --- results ---------------------------------------------------------------------------------

function Results({ year, cv }: { year: number; cv: SurveyCampaignView }) {
  const res = useRoute('GET /api/surveys/:year/results', { params: { year: String(year) } });
  return <Show res={res}>{(r) => <ResultsBody r={r} cv={cv} />}</Show>;
}

function Bars({ title, rows, note }: { title: string; rows: { label: string; value: number; text: string }[]; note?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="pd-card pd-stack">
      <CardHead title={title} note={note} />
      <table className="pd-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              <td className="dk-sv-bar">
                <meter min={0} max={max} value={r.value} aria-label={r.label} />
              </td>
              <td className="num">{r.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ResultsBody({ r, cv }: { r: SurveyResults; cv: SurveyCampaignView }) {
  const { t, l } = useI18n();
  const mode = (m: string) => t(`d.sv.mode.${m}`);
  const people = (n: number) => t('d.sv.people', { n });
  const knownName = (id: string) => t(`d.sv.known.${id}`);
  return (
    <div className="pd-stack">
      {cv.state === 'open' ? <Notice>{t('d.sv.stillOpen', { n: r.progress.answered })}</Notice> : null}
      <Bars title={t('d.sv.weekSplit', { n: r.progress.answered })} rows={r.week.map((w) => ({ label: mode(w.mode), value: w.days, text: `${w.pct} %` }))} note={r.weekBefore ? t('d.sv.weekBefore', { pct: r.weekBefore.find((w) => w.mode === 'carAlone')?.pct ?? 0 }) : undefined} />
      {r.winter.people ? <Bars title={t('d.sv.winter', { n: r.winter.people })} rows={r.winter.byMode.map((w) => ({ label: mode(w.mode), value: w.people, text: people(w.people) }))} /> : null}
      {r.car.people ? (
        <Bars
          title={t('d.sv.car', { n: r.car.people, occ: r.car.occupantsAvg ?? '–' })}
          rows={r.car.fuel.map((f) => ({ label: t(`d.sv.fuel.${f.fuel}`), value: f.people, text: people(f.people) }))}
        />
      ) : null}
      <Bars title={t('d.sv.satisfaction', { avg: r.satisfaction.avg ?? '–', n: r.satisfaction.people })} rows={r.satisfaction.byScore.map((s) => ({ label: String(s.score), value: s.people, text: people(s.people) }))} />
      {r.barriers.length ? <Bars title={t('d.sv.barriers')} rows={r.barriers.map((b) => ({ label: t(`d.sv.barrier.${b.choice}`) === `d.sv.barrier.${b.choice}` ? b.choice : t(`d.sv.barrier.${b.choice}`), value: b.people, text: people(b.people) }))} /> : null}
      {r.willingness.length ? (
        <ListCard title={t('d.sv.willingness')} count={r.willingness.length}>
          <table className="pd-table">
            <thead>
              <tr>
                <th>{t('d.sv.alternative')}</th>
                <th>{t('d.sv.lever')}</th>
                <th className="num">{t('d.sv.yes')}</th>
                <th className="num">{t('d.sv.maybe')}</th>
                <th className="num">{t('d.sv.no')}</th>
              </tr>
            </thead>
            <tbody>
              {r.willingness.map((w) => (
                <tr key={`${w.alternative}|${w.lever}`}>
                  <td>{mode(w.alternative)}</td>
                  <td>{t(`d.sv.leverName.${w.lever}`)}</td>
                  <td className="num">{w.yes}</td>
                  <td className="num">{w.maybe}</td>
                  <td className="num">{w.no}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ListCard>
      ) : null}
      {r.known.length ? <Bars title={t('d.sv.knownTitle')} rows={r.known.map((k) => ({ label: knownName(k.id), value: k.people, text: `${k.pct} %` }))} /> : null}
      {r.questions.map((q) => (
        <section key={q.id} className="pd-card pd-stack">
          <CardHead title={l(q.text)} note={people(q.people)} />
          {q.choices ? (
            <table className="pd-table">
              <tbody>
                {q.choices.map((ch, i) => (
                  <tr key={i}>
                    <td>{l(ch.choice)}</td>
                    <td className="num">{ch.people}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {q.kind === 'scale' ? <span>{t('d.sv.avg', { avg: q.avg ?? '–' })}</span> : null}
          {q.texts?.length ? (
            <ul className="pd-stack">
              {q.texts.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
      {r.contact.map((ct) => (
        <ListCard key={ct.kind} title={t(`d.sv.contact.${ct.kind}`)} count={ct.rows.length}>
          {ct.rows.length ? (
            <table className="pd-table">
              <tbody>
                {ct.rows.map((p) => (
                  <tr key={p.employeeId}>
                    <td>
                      <a href={href('people', p.employeeId)}>{p.name}</a>
                    </td>
                    <td>{p.siteId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="pd-k pd-pad">{t('d.sv.contactNone')}</p>
          )}
        </ListCard>
      ))}
      {r.comments.length ? (
        <ListCard title={t('d.sv.comments')} count={r.comments.length}>
          <ul className="pd-pad pd-stack">
            {r.comments.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </ListCard>
      ) : null}
      <p className="pd-k">{t('d.sv.viewsNote')}</p>
    </div>
  );
}

// --- setup -----------------------------------------------------------------------------------

type Draft = Pick<SurveyCampaign, 'opensOn' | 'closesOn' | 'reminders' | 'reward' | 'questions' | 'measures' | 'targetPct'> & { siteIds: string[] };

function draftOf(c: SurveyCampaign): Draft {
  return { opensOn: c.opensOn, closesOn: c.closesOn, reminders: c.reminders, reward: c.reward, questions: c.questions, measures: c.measures, targetPct: c.targetPct, siteIds: c.siteIds ?? [] };
}

function Setup({ v, year, cv, write }: { v: SurveysView; year: number; cv: SurveyCampaignView | null; write: boolean }) {
  const { t, l } = useI18n();
  const base = cv?.campaign ?? { ...v.draft, year };
  const [d, setD] = useState<Draft>(() => draftOf(base));
  const [asking, setAsking] = useState(false);
  const { run, busy, error } = useAction();
  const sites = useRoute('GET /api/company', {});
  const locked = cv?.state === 'closed' || !write;
  const open = cv?.state === 'open';
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const save = () => {
    const { siteIds, ...rest } = d;
    void run('PUT /api/surveys/:year', { params: { year: String(year) }, body: { ...rest, ...(siteIds.length ? { siteIds } : { siteIds: [] }) } });
  };
  const prize = d.reward.kind === 'draw' ? d.reward : null;
  return (
    <div className="pd-stack">
      {!cv ? <Notice>{t('d.sv.newNote')}</Notice> : null}
      {open ? <Notice>{t('d.sv.openNote')}</Notice> : null}
      <section className="pd-card pd-stack">
        <CardHead title={t('d.sv.campaign')} />
        <div className="pd-row">
          <label className="dk-field">
            <span className="pd-k">{t('d.sv.opensOn')}</span>
            <DateField className="dk-input" disabled={locked} value={d.opensOn} onChange={(e) => set({ opensOn: e.target.value })} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.sv.closesOn')}</span>
            <DateField className="dk-input" disabled={locked} value={d.closesOn} min={d.opensOn} onChange={(e) => set({ closesOn: e.target.value })} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.sv.target')}</span>
            <input className="dk-input" type="number" min={0} max={100} disabled={locked} value={d.targetPct} onChange={(e) => set({ targetPct: Number(e.target.value) })} />
          </label>
        </div>
        <fieldset className="pd-stack" disabled={locked}>
          <legend className="pd-k">{t('d.sv.audience')}</legend>
          <div className="pd-row">
            {(sites.state === 'ok' ? sites.data.sites : []).map((s) => (
              <label key={s.id} className="pd-row">
                <input type="checkbox" checked={!d.siteIds.length || d.siteIds.includes(s.id)} onChange={(e) => {
                  const all = sites.state === 'ok' ? sites.data.sites.map((x) => x.id) : [];
                  const cur = d.siteIds.length ? d.siteIds : all;
                  const next = e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id);
                  set({ siteIds: next.length === all.length ? [] : next });
                }} />
                <span>{s.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="pd-row">
          <label className="dk-field">
            <span className="pd-k">{t('d.sv.remindAfter')}</span>
            <input className="dk-input" disabled={locked} value={d.reminders.afterDays.join(', ')} onChange={(e) => set({ reminders: { ...d.reminders, afterDays: e.target.value.split(/[ ,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0) } })} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.sv.remindBefore')}</span>
            <input className="dk-input" type="number" min={0} disabled={locked} value={d.reminders.beforeCloseDays ?? 0} onChange={(e) => set({ reminders: { ...d.reminders, ...(Number(e.target.value) > 0 ? { beforeCloseDays: Number(e.target.value) } : { beforeCloseDays: undefined }) } })} />
          </label>
        </div>
        <fieldset className="pd-stack" disabled={locked}>
          <legend className="pd-k">{t('d.sv.reward')}</legend>
          <div className="pd-row">
            {(['none', 'draw'] as const).map((k) => (
              <label key={k} className="pd-row">
                <input type="radio" name="reward" checked={d.reward.kind === k} onChange={() => set({ reward: k === 'none' ? { kind: 'none' } : { kind: 'draw', prize: { fr: '', en: '' }, winners: 3 } })} />
                <span>{t(`d.sv.rewardKind.${k}`)}</span>
              </label>
            ))}
          </div>
          {prize ? (
            <div className="pd-row">
              {LANGS.map((lg) => (
                <label key={lg} className="dk-field">
                  <span className="pd-k">{t('d.sv.prize', { lang: lg.toUpperCase() })}</span>
                  <input className="dk-input" value={prize.prize[lg] ?? ''} onChange={(e) => set({ reward: { ...prize, prize: { ...prize.prize, [lg]: e.target.value } } })} />
                </label>
              ))}
              <label className="dk-field">
                <span className="pd-k">{t('d.sv.winners')}</span>
                <input className="dk-input" type="number" min={1} value={prize.winners} onChange={(e) => set({ reward: { ...prize, winners: Number(e.target.value) } })} />
              </label>
            </div>
          ) : null}
        </fieldset>
        <fieldset className="pd-stack" disabled={locked}>
          <legend className="pd-k">{t('d.sv.measures')}</legend>
          {v.measures.map((m: SurveyMeasure) => (
            <label key={m} className="pd-row">
              <input type="checkbox" checked={d.measures.includes(m)} onChange={(e) => set({ measures: e.target.checked ? [...d.measures, m] : d.measures.filter((x) => x !== m) })} />
              <span>{t(`d.sv.leverName.${m}`)}</span>
            </label>
          ))}
        </fieldset>
      </section>
      <ListCard
        title={t('d.sv.questions')}
        count={d.questions.length}
        actions={!locked && !open && d.questions.length < MAX_QUESTIONS ? <button className="pd-btn pd-btn-s" onClick={() => setAsking(true)}>{t('d.sv.addQuestion')}</button> : null}
      >
        {d.questions.length ? (
          <table className="pd-table">
            <thead>
              <tr>
                <th>{t('d.sv.question')}</th>
                <th>{t('d.sv.kind')}</th>
                <th>{t('d.sv.asked')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.questions.map((q) => (
                <tr key={q.id}>
                  <td>{l(q.text)}</td>
                  <td>{t(`d.sv.qkind.${q.kind}`)}</td>
                  <td>{typeof q.ask === 'object' ? (sites.state === 'ok' ? sites.data.sites.find((s) => s.id === (q.ask as { siteId: string }).siteId)?.name : '') : t(`d.sv.ask.${q.ask}`)}</td>
                  <td>{!locked && !open ? <RowMenu label={l(q.text)} actions={[{ label: t('d.sv.remove'), onClick: () => set({ questions: d.questions.filter((x) => x.id !== q.id) }) }]} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="pd-k pd-pad">{t('d.sv.noQuestions')}</p>
        )}
      </ListCard>
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {!locked ? (
        <FormActions>
          <button className="pd-btn pri" disabled={busy} onClick={save}>
            {cv ? t('d.sv.save') : t('d.sv.create')}
          </button>
        </FormActions>
      ) : null}
      <RequiredOffers v={v} write={write} />
      {asking ? <QuestionPanel v={v} sites={sites.state === 'ok' ? sites.data.sites : []} onClose={() => setAsking(false)} onAdd={(q) => (set({ questions: [...d.questions, q] }), setAsking(false))} /> : null}
    </div>
  );
}

function RequiredOffers({ v, write }: { v: SurveysView; write: boolean }) {
  const { t, l } = useI18n();
  const [ids, setIds] = useState(() => v.offers.filter((o) => o.requiresSurvey).map((o) => o.offerId));
  const { run, busy } = useAction();
  return (
    <section className="pd-card pd-stack">
      <CardHead title={t('d.sv.required')} note={t('d.sv.requiredNote')} />
      {v.allOffers ? <Notice>{t('d.sv.requiredAll')}</Notice> : null}
      {v.offers.map((o) => (
        <label key={o.offerId} className="pd-row">
          <input type="checkbox" disabled={!write} checked={ids.includes(o.offerId)} onChange={(e) => setIds(e.target.checked ? [...ids, o.offerId] : ids.filter((x) => x !== o.offerId))} />
          <span>{l(o.name)}</span>
        </label>
      ))}
      {write ? (
        <FormActions>
          <button className="pd-btn" disabled={busy} onClick={() => void run('PUT /api/surveys/required', { body: { offerIds: ids } })}>
            {t('d.sv.save')}
          </button>
        </FormActions>
      ) : null}
    </section>
  );
}

function QuestionPanel({ v, sites, onClose, onAdd }: { v: SurveysView; sites: { id: string; name: string }[]; onClose(): void; onAdd(q: SurveyQuestion): void }) {
  const { t, l } = useI18n();
  const [from, setFrom] = useState<string>('own');
  const [text, setText] = useState<Localized>({ fr: '', en: '' });
  const [kind, setKind] = useState<SurveyQuestion['kind']>('one');
  const [choices, setChoices] = useState('');
  const [ask, setAsk] = useState<string>('all');
  const bank = v.bank.find((b) => b.bankId === from);
  const askOf = (a: string): SurveyQuestion['ask'] => (a === 'all' || a === 'carDay' || a === 'ptDay' ? a : { siteId: a });
  const add = () => {
    const id = `q-${Date.now().toString(36)}`;
    if (bank) {
      const { bankId, ...q } = bank;
      onAdd({ ...q, id, bankId, ask: askOf(ask) });
      return;
    }
    const lines = choices.split('\n').map((x) => x.trim()).filter(Boolean);
    onAdd({ id, text, kind, ask: askOf(ask), ...(kind === 'one' || kind === 'many' ? { choices: lines.map((x) => ({ fr: x, en: x })) } : {}) });
  };
  const ok = bank || ((text.fr || text.en) && (kind === 'text' || kind === 'scale' || choices.split('\n').filter((x) => x.trim()).length >= 2));
  return (
    <Panel
      title={t('d.sv.addQuestion')}
      onClose={onClose}
      footer={
        <FormActions onCancel={onClose}>
          <button className="pd-btn pri" disabled={!ok} onClick={add}>
            {t('d.sv.add')}
          </button>
        </FormActions>
      }
    >
      <div className="pd-stack">
        <label className="dk-field">
          <span className="pd-k">{t('d.sv.from')}</span>
          <select className="pd-select" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="own">{t('d.sv.own')}</option>
            {v.bank.map((b) => (
              <option key={b.bankId} value={b.bankId}>
                {l(b.text)}
              </option>
            ))}
          </select>
        </label>
        {bank ? (
          <p className="pd-k">{bank.choices ? bank.choices.map((c) => l(c)).join(' · ') : t(`d.sv.qkind.${bank.kind}`)}</p>
        ) : (
          <>
            {LANGS.map((lg) => (
              <label key={lg} className="dk-field">
                <span className="pd-k">{t('d.sv.qText', { lang: lg.toUpperCase() })}</span>
                <input className="dk-input" value={text[lg] ?? ''} onChange={(e) => setText({ ...text, [lg]: e.target.value })} />
              </label>
            ))}
            <label className="dk-field">
              <span className="pd-k">{t('d.sv.kind')}</span>
              <select className="pd-select" value={kind} onChange={(e) => setKind(e.target.value as SurveyQuestion['kind'])}>
                {(['one', 'many', 'scale', 'text'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`d.sv.qkind.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            {kind === 'one' || kind === 'many' ? (
              <label className="dk-field">
                <span className="pd-k">{t('d.sv.choices')}</span>
                <textarea className="dk-input" rows={4} value={choices} onChange={(e) => setChoices(e.target.value)} />
              </label>
            ) : null}
          </>
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.sv.asked')}</span>
          <select className="pd-select" value={ask} onChange={(e) => setAsk(e.target.value)}>
            {(['all', 'carDay', 'ptDay'] as const).map((a) => (
              <option key={a} value={a}>
                {t(`d.sv.ask.${a}`)}
              </option>
            ))}
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Panel>
  );
}
