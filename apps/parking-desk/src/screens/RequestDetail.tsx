import { useAskReason } from '../components/ReasonPrompt.js';
import { CrewOfPerson } from '../components/CrewCard.js';
import { AuditTrail } from '../components/AuditTrail.js';
import { ContactLinks, phoneLine } from '../components/ContactLinks.js';
import { AUDIT_REASON_HEADER, contactOf } from '@pareto/parking/contract';
import { assignmentParts } from '../lib/spaces.js';
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { DeskAction, DocumentKind, Employee, LatLon, Localized, OfferType, ParkingRequest, Proof, Site } from '@pareto/parking';
import { isPermitOffer, REQUEST_TYPES, type AddressText, type RequestDetail as Detail } from '@pareto/parking/contract';
import type { CommuteMode } from '@pareto/parking/fixtures';
import { DEMO_DATES } from '@pareto/parking/fixtures';
import { PersonName } from '../components/InboxM5.js';
import { Crumb, DataAge, rememberedCompany, formatChf, href, Notice, ScreenHead, Show, StatusChip, useApi, useI18n, useRoute, DateField, Segmented } from '@pareto/parking-ui';
import { useAction, useCompany, useDeskNames, useNames, useReadOnly, useRoWhy } from '../lib/data.js';
import { ReadOnlyNote } from '../components/ReadOnlyBanner.js';
import { fmtDate, fmtDateLong, fmtDateTime, fmtNum, fmtTime, toMin } from '../lib/format.js';
import { CorrectAddress } from '../components/CorrectAddress.js';
import { addressLine } from '../components/AddressChanges.js';
import { actionHint, appealSentence, askedLine, cardOrder, needsConfirm, needsReason, OTHER_DECISIONS, shownDetail, tr, type ActionContext, type CardId, type SavedDecision } from '../lib/task.js';
import { fieldLabel } from '../lib/rules.js';
import { arriveBy, paretoLink, pathsLink } from '../lib/paths.js';
import { historyText, keyText, noteText } from '../lib/words.js';
import { DocSelect, ReasonPill } from './Inbox.js';
import { Facts, factsProofs, ProofViewer } from '../components/ProofViewer.js';
import { PtConnections } from '../components/PtConnections.js';
import { DeskNote } from '../components/DeskNote.js';
import { DeskMessages } from '../components/DeskMessages.js';
import { companyConfigOf, slotFor, withPlaceSlots } from '@pareto/parking';
import { arrivalsIn, certificateCover, certifiedPeriod, fmtRatio, homeGap, isTemporaryOffer, ptCarRatioOf, ptConnectionsOf, ptWindowOf, stayDays } from '@pareto/parking';
import { GrantTermsForm } from '../components/GrantTerms.js';
import { GrantActions } from '../components/GrantActions.js';
import { say } from '../lib/person.js';

const MODES: CommuteMode[] = ['car', 'pt', 'parkRail', 'ebike', 'bike', 'walk'];

/** A2: one request: the task it needs (what was asked, why, what to check, the actions that fit), then the evidence. */
export function RequestDetail({ id }: { id: string }) {
  const res = useRoute('GET /api/requests/:id', { params: { id } });
  // The Saved message outlives the reload that follows a decision.
  // Sim run 5 (T-001): until the reload lands, the page shows the request as the decision saved it.
  const [saved, setSaved] = useState<SavedDecision | null>(null);
  return (
    <Show res={res}>
      {(data) => {
        const d = shownDetail(data, saved);
        return <DetailBody d={d} saved={saved?.id === id ? saved.lines : null} onSaved={(lines, request) => setSaved({ id, lines, ...(request ? { request } : {}), base: data })} />;
      }}
    </Show>
  );
}

function DetailBody({ d, saved, onSaved }: { d: Detail; saved: string[] | null; onSaved(lines: string[], request?: Detail['request']): void }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const names = useNames();
  const deskNames = useDeskNames();
  const offers = useRoute('GET /api/offers', {});
  const offerName = (oid: string) => (offers.state === 'ok' ? l(offers.data.offers.find((o) => o.id === oid)?.name) || oid : oid);
  const { request: r, employee: e } = d;
  const site = company?.sites.find((s) => s.id === e.siteId);
  const shift = site?.shifts.find((s) => s.id === e.workPattern.shiftId);
  const carPark = company?.carParks.find((c) => c.id === r.carParkId);
  const reason0 = r.inbox[0];
  // Perf H: the request carries its round (d.round); the round list is the fallback for an older API.
  const round = useRoute('GET /api/rounds', {}, { skip: !!d.round || !r.roundId });
  const roundRow = d.round ?? (r.roundId && round.state === 'ok' ? round.data.find((x) => x.id === r.roundId) : undefined);
  const roundName = roundRow ? l(roundRow.name) : r.roundId;
  const inOpenRound = !!roundRow && roundRow.status !== 'published';
  const cards: Record<CardId, ReactNode> = {
    proofs: <Declared key="proofs" d={d} />,
    appeal: r.appeal ? (
      <section key="appeal" className="pd-card">
        <h2 style={{ marginBottom: 8 }}>{t('d.request.appeal')}</h2>
        <p style={{ margin: 0, lineHeight: 1.5 }}>“{r.appeal.text}”</p>
        {r.appeal.proofs.length ? <ProofList proofs={r.appeal.proofs} /> : null}
        {/* 11 Dec: the address check of a waiting appeal is in the task box above. */}
      </section>
    ) : null,
    placement: d.placement && d.request.roundId ? <PlacementCard key="placement" d={d} roundId={d.request.roundId} /> : null,
    evidence: <Evidence key="evidence" d={d} site={site} />,
    // N2: one commute table (the Pareto table said the same four modes); Pareto opens from the evidence card.
    pareto: null,
    paths: <PathsCheck key="paths" e={e} site={site} commute={d.commute} />,
  };

  return (
    <>
      <ScreenHead
        id="A2"
        crumb={<Crumb items={[{ label: t('d.rq.title'), href: href('requests') }, { label: r.id }]} />}
        title={`${e.firstName} ${e.lastName} · ${l(d.offer.name)}`}
        status={<StatusChip status={r.status} label={t(`d.status.${r.status}`)} />}
        sub={
          <>
            <PersonName id={e.id} name={`${e.firstName} ${e.lastName}`} />
            {' · '}
            {[
              reason0 ? t(`d.reason.${reason0}`) : null,
              t('d.request.asked', { date: fmtDate(r.createdAt, lang, 0) }),
              r.appeal ? t('d.request.appealSent', { date: fmtDate(r.appeal.at, lang) }) : null,
              roundName ? t('d.request.inRound', { round: roundName }) : null,
              r.dueOn ? t('d.request.due', { date: fmtDate(r.dueOn, lang) }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </>
        }
      />

      <Steps d={d} roundName={roundName} />
      <TaskCard d={d} carParkName={carPark?.name} inOpenRound={inOpenRound} saved={saved} onSaved={onSaved} />
      <DeskMessages d={d} />

      <div className="dk-split">
        <div style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <PersonBlock d={d} />
          <History d={d} names={names} deskNames={deskNames} offerName={offerName} />
        </div>

        <div style={{ flex: '2 1 460px', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <Asked d={d} />
          <DeskNote kind="request" id={r.id} name={e.firstName} />
          {r.crewId || d.offer.type === 'carpool' ? <CrewOfPerson employeeId={e.id} /> : null}
          {cardOrder(reason0).map((c) => cards[c])}
        </div>
      </div>
    </>
  );
}

/**
 * N2 (Cyprien): the person block as the person page shows it: a few facts, then Active (with the
 * grant actions) and Open requests, this request marked. Replaces the Employee card, History's
 * "Other requests" and the separate "What X holds" card.
 */
function PersonBlock({ d }: { d: Detail }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const e = d.employee;
  const r = d.request;
  const pv = useRoute('GET /api/desk/people/:id', { params: { id: e.id } });
  const readOnly = useReadOnly();
  const site = company?.sites.find((s) => s.id === e.siteId);
  const shift = site?.shifts.find((s) => s.id === e.workPattern.shiftId);
  const plates = (e.vehicles ?? []).map((v) => v.plate);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="request-person">
      <h2 style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {t('d.request.employee')}
        <ContactLinks employeeId={e.id} name={`${e.firstName} ${e.lastName}`} contact={contactOf(e)} requestId={r.id} />
      </h2>
      <div className="dk-dl">
        {e.email || phoneLine(contactOf(e), t) ? (
          <>
            <span className="pd-k">{t('d.dash.contact')}</span>
            <span>{[e.email, phoneLine(contactOf(e), t)].filter(Boolean).join(' · ')}</span>
          </>
        ) : null}
        <span className="pd-k">{t('d.request.dept')}</span>
        <span>
          {e.department}, {site?.name ?? e.siteId} <span className="pd-k">({e.costCentre})</span>
        </span>
        <span className="pd-k">{t('d.request.pattern')}</span>
        <span>
          {shift ? `${l(shift.name)} · ` : ''}
          {e.workPattern.weekdays.map((w) => t(`d.wd.${w}`)).join(' ')} · {e.workPattern.start}–{e.workPattern.end} · {e.contractPct}%
        </span>
        <span className="pd-k">{t('d.request.home')}</span>
        <span>
          {e.home.address}, {e.home.postcode} {e.home.town}{' '}
          {e.home.quality === 'exact' || e.home.quality === 'street' ? null : (
            <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
              {t(`d.quality.${e.home.quality}`)}
            </span>
          )}
        </span>
        {e.vehicles?.length || r.plate ? (
          <>
            <span className="pd-k">{t('d.k4.vehicles')}</span>
            <span>
              {(e.vehicles ?? []).map((v) => `${v.plate} (${t(`d.k4.vk.${v.kind}`)}${v.seats ? `, ${t('d.k4.seatsN', { n: v.seats })}` : ''})`).join(', ')}
              {r.plate && !plates.includes(r.plate) ? `${plates.length ? ', ' : ''}${r.plate}` : ''}
            </span>
          </>
        ) : null}
        {e.carpool?.optedIn ? (
          <>
            <span className="pd-k">{t('d.k4.carpoolProfile')}</span>
            <span>{t('d.k4.optedIn', { role: t(`d.k4.role.${e.carpool.role}`) })}</span>
          </>
        ) : null}
      </div>
      <Show res={pv}>
        {(v) => {
          const holds = [...v.holds, ...(v.coming ?? [])];
          return (
            <>
              <div>
                <h3 style={{ fontSize: 13, margin: '0 0 6px' }}>{t('d.person.holds')}</h3>
                {holds.length === 0 ? <p className="pd-k" style={{ margin: 0 }}>{t('d.person.holdsNone')}</p> : null}
                <ul className="dk-person-list">
                  {holds.map((h) => (
                    <li key={h.grant.id} style={{ flexWrap: 'wrap' }}>
                      <span>
                        <a href={href('grants', h.grant.id)} style={{ fontWeight: 600 }}>
                          {l(h.offer.name)}
                        </a>
                        <span className="pd-k" style={{ display: 'block' }}>
                          {say(t, lang, h.line)}
                        </span>
                      </span>
                      {h.actions.length && !readOnly ? (
                        <details style={{ flexBasis: '100%' }}>
                          <summary style={{ cursor: 'pointer' }}>{t('d.p3.changeGrant')}</summary>
                          <GrantActions grantId={h.grant.id} firstName={e.firstName} />
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 style={{ fontSize: 13, margin: '0 0 6px' }}>{t('d.person.waits')}</h3>
                {v.waits.length === 0 ? <p className="pd-k" style={{ margin: 0 }}>{t('d.person.waitsNone')}</p> : null}
                <ul className="dk-person-list">
                  {v.waits.map((w) => (
                    <li key={w.request.id} className={w.request.id === r.id ? 'dk-this-req' : undefined}>
                      <span>
                        <b>{l(w.offer.name)}</b>{' '}
                        {w.request.id === r.id ? (
                          <span className="pd-pill">{t('d.b3.req.this')}</span>
                        ) : (
                          <a className="pd-k dk-nowrap" href={href('requests', w.request.id)}>
                            {w.request.id}
                          </a>
                        )}
                        <span className="pd-k" style={{ display: 'block' }}>
                          {say(t, lang, w.line)}
                        </span>
                      </span>
                      {w.place ? <span className="pd-pill">{t('d.person.place', { place: w.place })}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          );
        }}
      </Show>
    </section>
  );
}

/**
 * 11 Dec (Cyprien): what the desk reads to decide an appeal, in the task box: the decision appealed
 * against with the desk's own reason, the appeal (text, documents, the address it states with the
 * one on record and the check), and the steps so far. No scrolling to History or the Appeal card.
 */
function AppealSummary({ d, withProofs }: { d: Detail; withProofs: boolean }) {
  const { t, l, lang } = useI18n();
  const names = useNames();
  const deskNames = useDeskNames();
  const r = d.request;
  const a = r.appeal!;
  const who = (by: string) => (by === 'system' ? t('d.request.system') : deskNames[by] ?? names[by] ?? by);
  const pending = useRoute('GET /api/desk/address-changes', { query: { status: 'pending' } });
  const stated = pending.state === 'ok' ? pending.data.find((x) => x.employeeId === r.employeeId && x.kind === 'correction' && x.appealOf === r.id) : undefined;
  // The decision appealed against: the desk's end or move of the permit, else the last decision before the appeal.
  const decided = [...r.history].reverse().find((h) => h.at <= a.at && h.kind !== 'appealed' && (h.kind === 'decided' || h.action));
  const before = r.history.filter((h) => h.at <= a.at);
  const change = a.grant ? [...d.holdings, ...(d.coming ?? [])].find((g) => g.id === a.grant!.id)?.changes?.find((c) => c.at === a.grant!.changeAt) : undefined;
  return (
    <div className="dk-note pd-stack pd-stack-2" data-testid="appeal-summary">
      <div className="dk-dl">
        <span className="pd-k">{t('d.ap.against')}</span>
        <span className="pd-stack pd-stack-1" data-testid="request-decision">
          {a.grant ? (
            <b>{t(a.grant.action === 'end' ? 'd.ap.grantEnd' : 'd.ap.grantMove', { date: fmtDate(a.grant.changeAt, lang, 0) })}</b>
          ) : r.decision ? (
            <b>
              {t('d.request.lastDecision', { outcome: t(`d.status.${r.decision.outcome}`) })} · {fmtDate(r.decision.at, lang, 0)} · {who(r.decision.by)}
            </b>
          ) : null}
          {a.grant ? (
            change ? <span>{tr(t, change.text)}</span> : null
          ) : r.decision?.reason ? (
            <span>{t('d.ap.deskWrote', { text: r.decision.reason })}</span>
          ) : decided?.text ? (
            <span>{t('d.ap.deskWrote', { text: decided.text })}</span>
          ) : null}
          {r.decision && !a.grant ? (
            <span className="pd-k">
              {t('d.confirm.reads', { name: d.employee.firstName })} <q>{l(r.decision.sentence)}</q>
            </span>
          ) : null}
        </span>
        <span className="pd-k">{t('d.ap.appeal')}</span>
        <span className="pd-stack pd-stack-1">
          <span>
            <span className="pd-k">{fmtDate(a.at, lang, 0)}</span> “{a.text}”
          </span>
          {withProofs && a.proofs.length ? <ProofList proofs={a.proofs} /> : null}
          {!withProofs && a.proofs.length ? <span className="pd-k">{t('d.ap.proofsBeside', { n: a.proofs.length })}</span> : null}
          {stated ? null : <AppealAddress d={d} />}
        </span>
        {stated ? (
          <>
            <span className="pd-k">{t('d.ap.address')}</span>
            <span className="pd-stack pd-stack-1" data-testid="appeal-stated-address">
              <span>{t('d.ap.statedAddr', { address: addressLine(stated.requested) })}</span>
              <span className="pd-k">{t('d.ap.onRecord', { address: addressLine(d.employee.home) })}</span>
              {stated.note ? <span className="pd-k">“{stated.note}”</span> : null}
              {/* The round and the rules read the address on record: upholding first would rank the old home. */}
              <span className="pd-error" data-testid="appeal-address-first">{t('d.ap.addressFirst')}</span>
              <AppealAddress d={d} check />
            </span>
          </>
        ) : null}
        {before.length > 1 ? (
          <>
            <span className="pd-k">{t('d.ap.steps')}</span>
            <ol className="dk-history">
              {before.map((h, i) => (
                <li key={i}>
                  <span className="pd-k">{fmtDate(h.at, lang, 0)}</span> {h.action ? t(`d.act.${h.action}`) : t(`d.event.${h.kind}`)} · {who(h.by)}
                  {historyText(h, t, l) ? <span className="pd-k"> · {historyText(h, t, l)}</span> : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The task card shows the full proof viewer (T11) when checking a document is the task. */
function viewerInTask(d: Detail): boolean {
  const reasons = d.task?.reasons ?? [];
  const hasProofs = d.request.proofs.length > 0 || (d.request.appeal?.proofs.length ?? 0) > 0;
  return hasProofs && (reasons.includes('proofToCheck') || reasons.includes('spotCheck') || reasons.includes('appeal'));
}

/** Proofs with what the desk checks: the file, the amount, the document's date and period. */
/** AG5: the appeal says the home on record is wrong; the desk corrects it here and the request is reviewed with the corrected home. */
function AppealAddress({ d, forAppeal = true, check = false }: { d: Detail; forAppeal?: boolean; check?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const e = d.employee;
  return (
    <div style={{ marginTop: 10 }}>
      <button type="button" className="pd-btn" onClick={() => setOpen(true)} data-testid="appeal-address">
        {t(forAppeal && !check ? 'd.ag.appealButton' : 'd.ac2.check')}
      </button>
      {open ? <CorrectAddress employeeId={e.id} name={`${e.firstName} ${e.lastName}`} home={e.home} {...(forAppeal ? { appealOf: d.request.id } : {})} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function ProofList({ proofs }: { proofs: Proof[] }) {
  const { t, lang } = useI18n();
  const { user } = useApi();
  // A plain link sends no X-Demo-User header: the API takes the demo user from ?as= (T11).
  const link = (u: string) => (u.startsWith('/api/') ? `${u}?as=${encodeURIComponent(user)}${rememberedCompany() ? `&company=${encodeURIComponent(rememberedCompany()!)}` : ''}` : u);
  const ask = useAskReason();
  // A5 (Q11): a proof of a person with no open request needs a reason; asked, then the file opens with it.
  const openWithReason = (e: MouseEvent, url: string) => {
    if (!url.startsWith('/api/')) return;
    e.preventDefault();
    const w = window.open('', '_blank');
    const show = async (r: Response) => {
      if (!r.ok) return w?.close();
      if (w) w.location.href = URL.createObjectURL(await r.blob());
    };
    void fetch(url).then(async (r) => {
      if (r.status === 400 && ((await r.clone().json().catch(() => null)) as { error?: string } | null)?.error === 'reasonRequired') {
        const reason = await ask();
        if (!reason) return w?.close();
        return show(await fetch(url, { headers: { [AUDIT_REASON_HEADER]: encodeURIComponent(reason) } }));
      }
      return show(r);
    });
  };
  return (
    <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {proofs.map((p) => (
        <li key={p.id}>
          {t(`d.doc.${p.kind}`)}: {p.fileUrl ? <a href={link(p.fileUrl)} target="_blank" rel="noreferrer" onClick={(e) => openWithReason(e, link(p.fileUrl!))}>{p.fileName}</a> : <span title={t('d.task.noFile')}>{p.fileName}</span>}{' '}
          <span className="pd-k">
            {[
              fmtDate(p.uploadedAt, lang),
              p.amountChf !== undefined ? `${t('d.task.amount')} ${formatChf(p.amountChf, lang)}` : null,
              p.documentDate ? t('d.task.docDate', { date: fmtDate(p.documentDate, lang, 0) }) : null,
              p.coversPeriod ? t('d.task.covers', { from: fmtDate(p.coversPeriod.from, lang, 0), to: fmtDate(p.coversPeriod.to, lang, 0) }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>{' '}
          {p.checkedAt ? (
            <span className="pd-pill" style={{ background: p.ok ? 'var(--success-tint)' : 'var(--signal-tint)', color: p.ok ? 'var(--success)' : 'var(--signal)' }}>
              {p.ok ? t('d.request.proofOk') : t('d.request.proofBad')}
            </span>
          ) : (
            <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
              {t('d.request.proofToCheck')}
            </span>
          )}
          {p.checkNote ? <div className="pd-k">{p.checkNote}</div> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Cyprien, 11 Dec: what the person asked for, as they filled the form: the days or period, the
 * slot (half day, shift), the car park, the charger box, preferred car parks, a need, the plate.
 * An EV or PHEV driver who ticked nothing is said so: the round puts them on a charger first
 * among those granted.
 */
function Asked({ d }: { d: Detail }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const r = d.request;
  const e = d.employee;
  const cpName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;
  const rows: [string, string][] = [[t('d.ask.offer'), l(d.offer.name)]];
  if (r.dates?.length) rows.push([t('d.ask.days'), r.dates.map((x) => fmtDate(x, lang)).join(', ')]);
  if (r.period) rows.push([t('d.ask.period'), `${fmtDate(r.period.from, lang)} – ${fmtDate(r.period.to, lang)}`]);
  if (r.dates?.length && (r.slotId || r.part)) {
    const config = company ? withPlaceSlots(companyConfigOf(company.company), company) : null;
    const slot = config ? slotFor(config, r) : null;
    rows.push([t('d.ask.slot'), slot ? `${l(slot.label)} (${slot.from}–${slot.to})` : t(`d.part.${r.part ?? 'full'}`)]);
  }
  if (r.carParkId) rows.push([t('d.ask.carPark'), cpName(r.carParkId)]);
  if (r.wishes?.carParkPrefs?.length) rows.push([t('d.ask.prefs'), r.wishes.carParkPrefs.map(cpName).join(' → ')]);
  const evCar = (e.vehicles ?? []).some((v) => v.kind === 'ev' || v.kind === 'phev');
  if (r.wishes?.ev || evCar || d.offer.type === 'occasional') rows.push([t('d.ask.charger'), r.wishes?.ev ? t('d.ask.chargerYes') : evCar ? t('d.ask.chargerEvCar') : t('d.no')]);
  if (r.needs?.reducedMobility) rows.push([t('d.ask.need'), t('d.k4.needRm')]);
  if (r.plate) rows.push([t('d.ask.plate'), r.plate]);
  if (r.pairRelease) rows.push([t('d.ask.pair'), t('d.yes')]);
  return (
    <section className="pd-card" data-testid="request-asked">
      <h2>{t('d.ask.title')}</h2>
      <div className="dk-dl">
        {rows.map(([k, v]) => (
          <FragmentPair key={k} k={k} v={v} />
        ))}
      </div>
    </section>
  );
}

function Declared({ d }: { d: Detail }) {
  const { t, lang } = useI18n();
  const r = d.request;
  const dec = { ...d.employee.declared, ...r.declared };
  const rows: [string, string][] = [];
  if (dec.reducedMobility !== undefined) rows.push([t('d.request.reducedMobility'), dec.reducedMobility ? t('d.yes') : t('d.no')]);
  if (dec.dependants !== undefined) rows.push([t('d.request.dependants'), String(dec.dependants)]);
  if (dec.businessCarUse !== undefined) rows.push([t('d.request.businessCar'), dec.businessCarUse ? t('d.yes') : t('d.no')]);
  const readOnly = useReadOnly();
  if (rows.length === 0 && (viewerInTask(d) || (r.proofs.length === 0 && !r.appeal?.proofs.length))) return null;
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 10 }}>{t('d.request.declared')}</h2>
      {rows.length ? (
        <div className="dk-dl" style={{ marginBottom: r.proofs.length ? 10 : 0 }}>
          {rows.map(([k, v]) => (
            <FragmentPair key={k} k={k} v={v} />
          ))}
        </div>
      ) : null}
      {viewerInTask(d) ? null : r.proofs.length || r.appeal?.proofs.length ? <ProofViewer request={r} offer={d.offer} readOnly={readOnly} fareChf={d.commute?.modes.pt?.yearlyChf} /> : null}
    </section>
  );
}

function FragmentPair({ k, v }: { k: string; v: string }) {
  return (
    <>
      <span className="pd-k">{k}</span>
      <span>{v}</span>
    </>
  );
}

/** The commute record: car, PT, P+Rail, bikes side by side, with the figures rules use. */
function Evidence({ d, site }: { d: Detail; site: Site | undefined }) {
  const { t, lang } = useI18n();
  const c = d.commute;
  const e = d.employee;
  if (!c) return <section className="pd-card pd-k">{t('d.request.noCommute')}</section>;
  const arrive = arriveBy(e, site);
  const ptLate = c.firstPtArrival && e.workPattern.shiftId ? toMin(c.firstPtArrival) > toMin(arrive) : false;
  // The way home (PR 212): the shift rule and the ratio read it too, so the desk sees it here.
  const end = (e.workPattern.shiftId ? site?.shifts.find((x) => x.id === e.workPattern.shiftId)?.end : undefined) ?? e.workPattern.end;
  const showHome = c.ptHome !== undefined && !(c.ptHome === null && c.modes.walk);
  const homeLate = !!e.workPattern.shiftId && (homeGap(c, end) ?? 0) > 0;
  const best = Math.min(...MODES.map((m) => c.modes[m]?.minutes ?? Infinity));
  return (
    <section className="pd-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <h2 style={{ marginBottom: 4 }}>{t('d.request.evidence', { time: arrive })}</h2>
        <a href={paretoLink(e, site, c.arrivalWindow, lang) ?? 'https://pareto.pathworkstech.ch/'} target="_blank" rel="noreferrer" className="pd-k" data-testid="open-pareto">
          {t('d.request.openPareto')}
        </a>
      </div>
      <div className="pd-k" style={{ marginBottom: 8 }}>
        {t('d.request.evidenceSub', { from: c.arrivalWindow.from, to: c.arrivalWindow.to })}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.request.option')}</th>
              <th className="num">{t('d.request.doorToDoor')}</th>
              <th className="num">{t('d.request.changes')}</th>
              <th className="num">{t('d.request.km')}</th>
              <th className="num">{t('d.request.costYear')}</th>
              <th className="num">{t('d.request.co2Year')}</th>
              <th>{t('d.request.note')}</th>
            </tr>
          </thead>
          <tbody>
            {MODES.map((m) => {
              const f = c.modes[m];
              if (!f) return null;
              const late = m === 'pt' && ptLate;
              const note =
                m === 'pt' && c.firstPtArrival
                  ? t('d.request.firstPt', { time: c.firstPtArrival })
                  : m === 'parkRail' && c.parkRail
                    ? t('d.request.prVia', { station: c.parkRail.station, min: c.parkRail.driveMin })
                    : m === 'bike' || m === 'ebike'
                      ? t('d.request.climb', { m: c.bikeClimbM })
                      : '';
              return (
                <tr key={m} style={late ? { background: 'var(--signal-tint)' } : undefined}>
                  <td style={{ fontWeight: 600 }}>{t(`d.mode.${m}`)}</td>
                  <td className="num" style={f.minutes === best ? { fontWeight: 700 } : undefined}>
                    {late ? t('d.request.noneBefore', { time: arrive }) : `${f.minutes} min`}
                  </td>
                  <td className="num">{m === 'pt' || m === 'parkRail' ? f.changes : ''}</td>
                  <td className="num">{fmtNum(f.km, lang, f.km < 10 ? 1 : 0)}</td>
                  <td className="num">{formatChf(f.yearlyChf, lang)}</td>
                  <td className="num">{fmtNum(f.co2KgPerYear, lang)} kg</td>
                  <td className="pd-k">{note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="dk-facts">
        <span>
          {fieldLabel('ptCarRatio', lang)} <b>{fmtRatio(ptCarRatioOf(c) ?? c.ptCarRatio, lang, 2)}</b>
        </span>
        <span>
          {fieldLabel('homeKm', lang)} <b>{fmtNum(c.homeKm, lang, 1)} km</b>
        </span>
        <span>
          {t('d.request.segment')} <b>{t(`d.segment.${c.segment}`)}</b>
        </span>
        <PtConnections commute={c} />
        {e.workPattern.shiftId && c.firstPtArrival ? (
          <span style={ptLate ? { color: 'var(--signal)' } : undefined}>
            {t('d.request.shiftGap', { start: e.workPattern.start, first: c.firstPtArrival })}
          </span>
        ) : null}
        {showHome ? (
          <span data-testid="request-pt-home" style={homeLate ? { color: 'var(--signal)' } : undefined}>
            {c.ptHome ? t('d.person.ptHome', { time: c.ptHome.departure, min: c.ptHome.minutes }) : t('d.person.ptHomeNone', { time: end })}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** The trips of the counting window (all of them, as counted); without a window or none in it, the first four. */
function tripsShown<T extends { arrival: string }>(trips: T[], commute: Detail['commute']): T[] {
  const w = commute ? ptWindowOf(commute) : null;
  if (!w) return trips.slice(0, 4);
  const keep = new Set(arrivalsIn(trips.map((x) => fmtTime(x.arrival, 'fr')), w));
  const inWindow = trips.filter((x) => keep.has(fmtTime(x.arrival, 'fr')));
  return inWindow.length ? inWindow : trips.slice(0, 4);
}

/** Paths trips on a chosen date, arriving by the person's start; a link opens the full trip in Paths. */
function PathsCheck({ e, site, commute }: { e: Employee; site: Site | undefined; commute: Detail['commute'] }) {
  const roWhy = useRoWhy();
  const { t, lang } = useI18n();
  const [date, setDate] = useState(DEMO_DATES[1]!);
  const arrive = arriveBy(e, site);
  const res = useRoute('GET /api/employees/:id/trips', { params: { id: e.id }, query: { date } });
  const link = pathsLink(e, site, date, arrive, lang);
  return (
    <section className="pd-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <h2>{t('d.request.paths', { time: arrive })}</h2>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label className="pd-k" htmlFor="paths-day">
            {t('d.request.date')}
          </label>
          <DateField id="paths-day" className="dk-input" value={date} onChange={(x) => x.target.value && setDate(x.target.value)} />
          {link ? (
            <a className="pd-btn" href={link} target="_blank" rel="noreferrer">
              {t('d.request.openPaths')}
            </a>
          ) : null}
        </span>
      </div>
      <Show res={res}>
        {(a) =>
          !a || a.trips.length === 0 ? (
            <>
              {a ? <p className="pd-k" style={{ marginBottom: 4 }}>{t('d.request.noTripsFound', { date: fmtDate(date, lang) })}</p> : null}
              <DataAge employeeId={e.id} what={['trips']} dates={[date]} data={a} disabledWhy={roWhy} />
            </>
          ) : (
            <>
            <DataAge employeeId={e.id} what={['trips']} dates={[date]} data={a} style={{ margin: '6px 0' }} disabledWhy={roWhy} />
            {(() => {
              // The same window and rule as the record's "N PT connections" (C2), so the two compare.
              const w = commute ? ptWindowOf(commute) : null;
              if (!w) return null;
              const times = a.trips.filter((x) => x.legs.some((l) => l.line)).map((x) => fmtTime(x.arrival, 'fr'));
              const n = arrivalsIn(times, w).length;
              // The answer may start inside the window (an older saved answer, or Paths had no earlier page): then it is a floor.
              const start = toMin(w.to) - w.minutes;
              const full = times.some((x) => toMin(x) <= start);
              const rec = ptConnectionsOf(commute);
              return (
                <p className="pd-k" style={{ margin: '0 0 6px' }}>
                  {t(full ? 'd.pt.onDay' : 'd.pt.onDayAtLeast', { date: fmtDate(date, lang), n, from: w.from, to: w.to })}
                  {rec && !rec.estimated && rec.count !== n ? ` · ${t('d.pt.recordDiffers', { n: rec.count })}` : ''}
                </p>
              );
            })()}
            <ul className="dk-trips">
              {tripsShown(a.trips, commute).map((trip) => {
                const late = toMin(fmtTime(trip.arrival, 'fr')) > toMin(arrive);
                return (
                  <li key={trip.id}>
                    <b>
                      {fmtTime(trip.departure, lang)} → {fmtTime(trip.arrival, lang)}
                    </b>{' '}
                    <span className="pd-k">
                      {trip.durationMin} min · {t('d.request.changesN', { n: trip.changes })}
                    </span>{' '}
                    <span>
                      {trip.legs
                        .filter((x) => x.line)
                        .map((x) => `${x.line!.name} ${x.from.name} ${fmtTime(x.departure, lang)}`)
                        .join(' · ')}
                    </span>
                    {late ? (
                      <span className="pd-pill" style={{ marginLeft: 6, background: 'var(--signal-tint)', color: 'var(--signal)' }}>
                        {t('d.request.late')}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            </>
          )
        }
      </Show>
    </section>
  );
}

/** Where the round put the request: tier, rank, the key it was ranked on, and the score parts if any. */
function PlacementCard({ d, roundId }: { d: Detail; roundId: string }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const p = d.placement;
  // Perf H: tier names and cut-offs come with the request (d.round); the whole round only from an older API.
  const round = useRoute('GET /api/rounds/:id', { params: { id: roundId } }, { skip: !!d.round });
  if (!p) return null;
  const tiers: { id: string; name: Localized }[] = d.round ? d.round.tiers : round.state === 'ok' ? round.data.policy.tiers : [];
  const tierIdx = tiers.findIndex((x) => x.id === p.tierId);
  const tr: { cutOffRank: number | null } | undefined = d.round ? d.round.tiers.find((x) => x.id === p.tierId) : round.state === 'ok' ? round.data.result?.tiers.find((x) => x.tierId === p.tierId) : undefined;
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 8 }}>
        {p.tierId ? t('d.request.placedTier', { n: tierIdx + 1, name: tierIdx >= 0 ? l(tiers[tierIdx]!.name) : p.tierId, rank: p.rank }) : t('d.request.placedWait', { rank: p.rank })}
      </h2>
      <p style={{ margin: '0 0 8px' }}>{l(p.sentence)}</p>
      {/* Sim run 3 (Claire: "still said rang 4"): a later desk decision overtook the round's placement. */}
      {d.request.decision && d.request.decision.by !== 'system' && d.request.decision.outcome !== 'needsCheck' && (d.request.decision.outcome === 'granted') !== p.granted ? (
        <p className="dk-note dk-s3-overtaken" data-testid="placement-overtaken">
          {t('d.s3.placementThen', { status: t(`d.status.${d.request.status}`), date: fmtDate(d.request.decision.at, lang, 0) })}
        </p>
      ) : null}
      <div className="dk-facts">
        <span>
          {t('d.request.key')} <b>{keyText(p.key, lang)}</b>
        </span>
        {tr?.cutOffRank ? (
          <span>
            {t('d.request.cutOff')} <b>{tr.cutOffRank}</b>
          </span>
        ) : null}
        {p.fellFrom?.length ? <span>{t('d.rounds.fellFrom', { tiers: p.fellFrom.map((id) => l(tiers.find((x) => x.id === id)?.name) || id).join(', ') })}</span> : null}
        {p.note ? <span>{noteText(p.note, t)}</span> : null}
        {d.round?.drawn ? <span data-testid="placement-lottery">{t('d.r5.tieDrawn', { seed: d.round.drawn.seed })}</span> : null}
        {p.granted && p.assigned ? (
          <span>
            {t('d.k4.space')}{' '}
            <b>
              {(() => {
                const a = assignmentParts(p.assigned, (cid) => company?.carParks.find((c) => c.id === cid)?.name ?? cid, t);
                return [a.space, ...a.flags.map((f) => t(f.key))].join(' · ');
              })()}
            </b>
          </span>
        ) : null}
        {d.request.roundId ? <a href={href('rounds', d.request.roundId)}>{t('d.request.openRound')}</a> : null}
      </div>
      {p.score ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          <b>{t('d.request.score', { n: fmtNum(p.score.total, lang) })}</b>
          {p.score.parts.map((x) => (
            <div key={x.field} style={{ display: 'grid', gridTemplateColumns: '200px 1fr 70px', gap: 10, alignItems: 'center' }}>
              <span>{fieldLabel(x.field, lang)}</span>
              <span className="pd-bar" style={{ height: 8 }}>
                <span style={{ width: `${(x.points / Math.max(1, x.max)) * 100}%`, background: 'var(--accent)' }} />
              </span>
              <span style={{ textAlign: 'right' }}>
                {x.points} / {x.max}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function History({ d, names, deskNames, offerName }: { d: Detail; names: Record<string, string>; deskNames: Record<string, string>; offerName(id: string): string }) {
  const { t, l, lang } = useI18n();
  const who = (by: string) => (by === 'system' ? t('d.request.system') : deskNames[by] ?? names[by] ?? by);
  return (
    <section className="pd-card">
      <h2 style={{ marginBottom: 8 }}>{t('d.request.history')}</h2>
      <ol className="dk-history">
        {d.request.history.map((h, i) => (
          <li key={i}>
            <span className="pd-k">{fmtDateTime(h.at, lang)}</span> {h.action ? t(`d.act.${h.action}`) : t(`d.event.${h.kind}`)}
            {h.status && t(`d.status.${h.status}`) !== (h.action ? t(`d.act.${h.action}`) : t(`d.event.${h.kind}`)) ? ` (${t(`d.status.${h.status}`)})` : ''} · {who(h.by)}
            {historyText(h, t, l) ? <div className="pd-k">{historyText(h, t, l)}</div> : null}
          </li>
        ))}
      </ol>
      {/* R2 (run 5 A-10): one History card; the audit log's lines (this request and its grants) on demand. */}
      <AuditTrail kind="request" id={d.request.id} />
    </section>
  );
}

/**
 * Where the request is (Q7, Cyprien 10 Dec 2026): asked, then the round or the desk's check, the
 * decision, and the grant it gave. Done steps in the accent, the current one outlined.
 */
function Steps({ d, roundName }: { d: Detail; roundName: string | undefined }) {
  const { t, lang } = useI18n();
  const r = d.request;
  const closed = r.status === 'cancelled' || r.status === 'expired';
  const decided = r.status === 'granted' || r.status === 'refused';
  const steps: { k: string; label: string; sub?: ReactNode; state: 'done' | 'now' | 'todo' }[] = [
    { k: 'asked', label: t('d.rq.step.asked'), sub: fmtDate(r.createdAt, lang, 0), state: 'done' },
    {
      k: 'middle',
      label: r.roundId ? t('d.rq.step.round') : t('d.rq.step.check'),
      ...(roundName ? { sub: roundName } : {}),
      state: decided || closed || r.status === 'waitlisted' ? 'done' : 'now',
    },
    {
      k: 'decision',
      label: closed ? t(`d.status.${r.status}`) : r.status === 'waitlisted' ? t('d.status.waitlisted') : decided ? t(`d.status.${r.status}`) : t('d.rq.step.decision'),
      ...(r.decision && r.decision.outcome !== 'needsCheck' ? { sub: fmtDate(r.decision.at, lang, 0) } : {}),
      state: decided || closed ? 'done' : r.status === 'waitlisted' ? 'now' : 'todo',
    },
  ];
  if (r.status !== 'refused' && !closed)
    steps.push({
      k: 'grant',
      label: t('d.gr.col.grant'),
      ...(r.grantIds?.length
        ? {
            sub: r.grantIds.map((g, i) => (
              <span key={g}>
                {i ? ', ' : ''}
                <a href={href('grants', g)}>{g}</a>
              </span>
            )),
          }
        : {}),
      state: r.grantIds?.length ? 'done' : 'todo',
    });
  return (
    <ol className="dk-steps" aria-label={t('d.rq.steps')} data-testid="request-steps">
      {steps.map((s) => (
        <li key={s.k} className={`dk-step dk-step-${s.state}`}>
          <b>{s.label}</b>
          {s.sub ? <span className="pd-k">{s.sub}</span> : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * The task card on top of A2: what was asked, why it is here, what to check, and only the
 * actions that fit the reason; the older four decisions wait behind "Other decision". A request
 * with nothing to do shows only those.
 */
function TaskCard({ d, carParkName, inOpenRound, saved, onSaved }: { d: Detail; carParkName: string | undefined; inOpenRound: boolean; saved: string[] | null; onSaved(lines: string[], request?: Detail['request']): void }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const readOnly = useReadOnly();
  const roWhy = useRoWhy();
  const inbox = useRoute('GET /api/desk/inbox', {});
  const { run, busy, error } = useAction();
  const [reason, setReason] = useState('');
  const [doc, setDoc] = useState<DocumentKind>(d.offer.documents[0] ?? 'other');
  // R1: only waiting days can be ticked; a decided day keeps its decision (A5-02).
  const waitingDays = new Set((d.task?.quotaDays ?? []).filter((q) => (q.state ?? 'waiting') === 'waiting').map((q) => q.date));
  const [ticked, setDays] = useState<Set<string>>(waitingDays);
  const days = new Set([...ticked].filter((x) => waitingDays.has(x)));
  // I7: the most people waiting for a space on one of the days picked.
  const waitingPicked = Math.max(0, ...(d.task?.quotaDays ?? []).filter((q) => days.has(q.date)).map((q) => q.waiting ?? 0));
  const r = d.request;
  const task = d.task;
  // P4: a quota increase is granted (all or fewer days) or refused.
  const qi = r.kind === 'quotaIncrease' ? r.quotaIncrease : undefined;
  const [give, setGive] = useState<number>(qi?.askedPerMonth ?? 0);
  const cpName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;
  const ctx: ActionContext = { inOpenRound, permitOffer: isPermitOffer(d.offer), offer: d.offer, ...(r.appeal?.grant && !r.appeal.outcome ? { grantAppeal: true } : {}), ...(task ? { task } : {}), ...(carParkName ? { carParkName } : task?.appealCapacity?.carParkId ? { carParkName: cpName(task.appealCapacity.carParkId) } : {}) };
  const next = inbox.state === 'ok' ? inbox.data.items.find((i) => i.requestId !== r.id) : undefined;
  // Sim run 3 (Claire: "the button went grey with no message"): the Saved note comes into view.
  const savedRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (saved) savedRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [saved]);

  /** Appeal decisions wait for a second click (R5, A1-09): what the employee reads and what follows. */
  type Extra = { days?: string[]; location?: LatLon; address?: AddressText; grantedPerMonth?: number; terms?: { from?: string; to?: string }; waitlistAt?: 'top' | 'ranked' | 'end'; taxi?: { company: string; reference?: string }; costChf?: number };
  // JM task 2: a taxi's company and fare, an other request's cost, a new place's point go with the decision.
  const [typeIn, setTypeIn] = useState({ company: '', reference: '', cost: '', lat: '', lon: '' });
  const chfIn = Number(typeIn.cost.replace(',', '.'));
  const costOk = typeIn.cost.trim() !== '' && Number.isFinite(chfIn) && chfIn >= 0;
  const point = typeIn.lat.trim() && typeIn.lon.trim() ? { lat: Number(typeIn.lat.replace(',', '.')), lon: Number(typeIn.lon.replace(',', '.')) } : null;
  const pointOk = !point || (Number.isFinite(point.lat) && Number.isFinite(point.lon) && Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180);
  const typeExtra = (a: DeskAction): Extra | undefined =>
    a === 'taxiBooked' ? { taxi: { company: typeIn.company.trim(), ...(typeIn.reference.trim() ? { reference: typeIn.reference.trim() } : {}) } }
    : a === 'taxiDone' ? { costChf: chfIn }
    : a === 'grant' && d.offer.type === 'genericRequest' && costOk ? { costChf: chfIn }
    : a === 'grant' && d.offer.type === 'placeRequest' && point && pointOk ? { location: point }
    : undefined;
  const typeBlocked = (a: DeskAction): boolean => (a === 'taxiBooked' && !typeIn.company.trim()) || (a === 'taxiDone' && !costOk) || (a === 'grant' && d.offer.type === 'placeRequest' && (!pointOk || (!r.placeAsk?.location && !point)));
  // Cyprien 13 Dec: a request made after its yearly round (a joiner, someone who moved) goes on the waitlist where the desk picks.
  const [waitAt, setWaitAt] = useState<'top' | 'ranked' | 'end'>('end');
  const lateYearly = !!r.late && !!r.roundId && d.offer.type === 'yearlyPermit';
  const [confirming, setConfirming] = useState<{ a: DeskAction; extra: Extra } | null>(null);
  // P3: a grant over a period opens the terms form (car park, space, dates, review, condition, preview).
  const [terms, setTerms] = useState(false);
  const withTerms = !r.dates?.length && d.offer.type !== 'carpool' && !REQUEST_TYPES.includes(d.offer.type) && r.kind !== 'quotaIncrease' && r.kind !== 'suspension';
  // R1 (D-16): an offer the desk decides (deskReview) gets a plain Grant: the dates asked, cut to what the
  // certificate covers when it covers less; an extension keeps the same grant and space. Terms stay one click away.
  const certified = withTerms && d.offer.process === 'deskReview' && r.period ? certifiedPeriod(r.proofs, r.period) : null;
  const plain = certified ? { terms: certified.cut ? (r.extendsGrantId ? { to: certified.to } : { from: certified.from, to: certified.to }) : undefined, hint: r.extendsGrantId ? t('d.p3.grantExtend', { to: fmtDate(certified.to, lang, 0) }) : t(certified.cut ? 'd.p3.grantCut' : 'd.p3.grantAsked', { from: fmtDate(certified.from, lang, 0), to: fmtDate(certified.to, lang, 0) }) } : null;
  const ask = (a: DeskAction, extra: Extra = {}) =>
    a === 'grant' && plain ? decide(a, plain.terms ? { ...extra, terms: plain.terms } : extra) : a === 'grant' && withTerms ? (setConfirming(null), setTerms(true)) : needsConfirm(a) ? setConfirming({ a, extra }) : decide(a, extra);
  // The document content typed beside the decision is saved with it (Cyprien 10 Dec: one flow, no second Save).
  const savers = useRef(new Map<string, () => Promise<boolean>>());
  const factsList = viewerInTask(d) ? factsProofs(r) : [];
  const binders = useMemo(
    () =>
      Object.fromEntries(
        factsList.map((p) => [
          p.id,
          (save: (() => Promise<boolean>) | null) => {
            if (save) savers.current.set(p.id, save);
            else savers.current.delete(p.id);
          },
        ]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [factsList.map((p) => p.id).join()],
  );
  const decide = async (decision: DeskAction, extra: Extra = {}) => {
    setConfirming(null);
    for (const save of [...savers.current.values()]) if (!(await save())) return;
    const res = await run('POST /api/desk/decide', { body: { requestIds: [r.id], decision, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(decision === 'askDocument' ? { document: doc } : {}), ...extra } });
    if (res) {
      onSaved([...(res.done ?? []).map((x) => tr(t, x.text)), ...res.rejected.map((x) => x.why)], res.updated.find((x) => x.id === r.id));
      setReason('');
    }
  };
  const button = (a: DeskAction, primary: boolean, extra?: Extra, disabled = false) => {
    const hint = a === 'grant' && plain ? { key: 'd.p3.plain', params: {} } : actionHint(a, ctx);
    const blocked = needsReason(a, r) && !reason.trim();
    // Layout round 2 (R2): a read-only role sees the facts, not buttons it cannot use.
    if (readOnly) return null;
    if (a === 'waitlist' && lateYearly && !extra) extra = { waitlistAt: waitAt };
    return (
      <div key={a} className="dk-action">
        {a === 'waitlist' && lateYearly ? (
          <Segmented size="s" label={t('d.wl.at')} value={waitAt} onChange={(v) => setWaitAt(v as 'top' | 'ranked' | 'end')} items={(['top', 'ranked', 'end'] as const).map((id) => ({ id, label: t(`d.wl.at.${id}`) }))} />
        ) : null}
        <button type="button" className={`pd-btn${primary ? ' pri' : ''}`} disabled={busy || readOnly || blocked || disabled} title={roWhy ?? (blocked ? t('d.request.needReason') : undefined)} onClick={() => void ask(a, extra)}>
          {a === 'grant' && r.kind === 'suspension' ? t('d.p9.grantLeave') : a === 'grant' && plain ? t('d.act.grant') : a === 'grant' && withTerms ? t('d.p3.terms') : a === 'grant' && carParkName && !qi ? t('d.request.grantAt', { name: carParkName }) : t(`d.act.${a}`)}
        </button>
        {/* The document picker under its button, so every button of the row sits on one line. */}
        {a === 'askDocument' ? <DocSelect value={doc} onChange={setDoc} disabled={readOnly} /> : null}
        {a === 'grant' && plain ? (
          <button type="button" className="pd-btn" disabled={busy || readOnly} title={roWhy} onClick={() => (setConfirming(null), setTerms(true))}>
            {t('d.p3.terms')}
          </button>
        ) : null}
        {hint ? (
          <span className="pd-k dk-action-hint">
            {a === 'grant' && plain ? plain.hint : t(hint.key, hint.params)}
            {needsReason(a, r) ? ` · ${t('d.task.reasonNeeded')}` : ''}
          </span>
        ) : null}
      </div>
    );
  };
  const expected = task?.expectedActions ?? [];
  const primary = expected.filter((a) => a !== 'fixAddress' && a !== 'allowOverQuota' && a !== 'refuseDays');
  const other = qi || r.kind === 'suspension' ? [] : OTHER_DECISIONS.filter((a) => !expected.includes(a));
  const undecided = r.status === 'submitted' || r.status === 'needsCheck' || r.status === 'waitlisted';
  const reasonBox = readOnly ? null : (
    <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="pd-k">{t('d.task.reason', { name: d.employee.firstName })}</span>
      <textarea className="dk-input" rows={2} value={reason} placeholder={roWhy ?? t('d.request.reasonPh')} title={roWhy} onChange={(e) => setReason(e.target.value)} disabled={readOnly} />
    </label>
  );
  // N2: the document beside the decision, so "Proof valid" stays in view.
  const viewer = viewerInTask(d);
  // 11 Dec (Cyprien): an appeal is decided from one box: what was decided and why, the appeal, the address it states.
  const pendingAppeal = !!r.appeal && !r.appeal.outcome && r.inbox.includes('appeal');

  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 12, borderLeft: task ? '4px solid var(--accent)' : undefined }} aria-labelledby="task">
      <h2 id="task">{task ? t('d.task.title', { reason: task.reasons.map((x) => t(`d.reason.${x}`)).join(', ') }) : undecided ? t('d.task.decision') : t('d.rq.decision')}</h2>
      <ReadOnlyNote />
      {pendingAppeal ? <AppealSummary d={d} withProofs={!viewer} /> : null}
      <div className={viewer ? 'dk-task-split' : 'dk-task-plain'}>
      {viewer ? (
        <div className="dk-task-proof">
          <ProofViewer request={r} offer={d.offer} readOnly={readOnly} factsApart />
        </div>
      ) : null}
      <div className="dk-task-side">
      {task ? (
        <>
          <div className="dk-dl">
            <span className="pd-k">{t('d.task.asked')}</span>
            <span>{askedLine(task.asked, t, lang, cpName, (n) => formatChf(n, lang))}</span>
            {/* A waiting appeal's text is in the box above. */}
            {pendingAppeal && task.reasons.every((x) => x === 'appeal') ? null : (
              <>
                <span className="pd-k">{t('d.task.why')}</span>
                <span>{tr(t, task.whyText)}</span>
              </>
            )}
          </div>
          <div>
            <b>{t('d.task.check')}</b>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {task.whatToCheck.map((c) => (
                <li key={c.key}>{tr(t, c)}</li>
              ))}
            </ul>
          </div>
          {factsList.length ? (
            <div className="dk-task-facts" data-testid="task-facts">
              <b>{t('d.proof.reads')}</b>
              {factsList.map((p) => (
                <div key={p.id}>
                  {factsList.length > 1 ? <span className="pd-k">{t(`d.doc.${p.kind}`)} · {p.fileName}</span> : null}
                  <Facts requestId={r.id} proof={p} offer={d.offer} readOnly={readOnly} bind={binders[p.id]} fareChf={d.commute?.modes.pt?.yearlyChf} />
                </div>
              ))}
              {readOnly ? null : <span className="pd-k">{t('d.proof.savedWith')}</span>}
            </div>
          ) : null}
          {isTemporaryOffer(d.offer) && r.period ? <StayCheck r={r} d={d} /> : null}
          {task.appealCapacity ? (
            <p className="dk-note" style={{ margin: 0 }}>
              {/* C2: what upholding gives follows the offer, with its figures (reserve spaces free, waitlist place). */}
              {(() => {
                const h = actionHint('upholdAppeal', ctx);
                return h ? <b>{t('d.task.upholdGives', { what: t(h.key, h.params) })}</b> : null;
              })()}
            </p>
          ) : null}
          {task.quotaDays?.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <table className="pd-table" style={{ maxWidth: 560 }}>
                <thead>
                  <tr>
                    <th style={{ width: 32 }} />
                    <th>{t('d.task.quotaDay')}</th>
                    <th>{t('d.task.quotaState')}</th>
                    <th className="num">{t('d.task.quotaUsed')}</th>
                    <th className="num">{t('d.task.quotaFree')}</th>
                    <th className="num">{t('d.task.quotaWaiting')}</th>
                  </tr>
                </thead>
                <tbody>
                  {task.quotaDays.map((q) => (
                    <tr key={q.date}>
                      <td>
                        {waitingDays.has(q.date) ? (
                          <input
                            type="checkbox"
                            aria-label={t('d.task.quotaPick', { date: fmtDate(q.date, lang) })}
                            checked={days.has(q.date)}
                            onChange={(e) => {
                              const n = new Set(days);
                              if (e.target.checked) n.add(q.date);
                              else n.delete(q.date);
                              setDays(n);
                            }}
                          />
                        ) : null}
                      </td>
                      <td>{fmtDateLong(q.date, lang)}</td>
                      <td>
                        <QuotaDayState q={q} />
                      </td>
                      <td className="num" style={q.used >= q.limit ? { color: 'var(--signal)', fontWeight: 600 } : undefined}>
                        {q.used} / {q.limit}
                      </td>
                      <td className="num" style={q.free === 0 ? { color: 'var(--signal)', fontWeight: 600 } : undefined}>
                        {q.free}
                      </td>
                      <td className="num">{q.waiting ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {waitingPicked > 0 ? <Notice tone="warn">{t('d.task.quotaWaitNote', { n: waitingPicked })}</Notice> : null}
              {reasonBox}
              <div className="dk-actions">
                {button('allowOverQuota', true, { days: [...days] }, days.size === 0)}
                {button('refuseDays', false, { days: [...days] }, days.size === 0)}
              </div>
              {days.size === 0 ? <span className="pd-k">{t('d.task.quotaNone')}</span> : null}
              {waitingDays.size < task.quotaDays.length ? <span className="pd-k">{t('d.task.quotaOnlyWaiting')}</span> : null}
            </div>
          ) : null}
          {expected.includes('fixAddress') ? <AppealAddress d={d} forAppeal={false} /> : null}
          {r.kind === 'suspension' && r.suspension ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="suspension-ask">
              <b>{t('d.p9.leaveTitle')}</b>
              <span>{t('d.p9.leaveLine', { from: fmtDate(r.suspension.from, lang), to: fmtDate(r.suspension.to, lang), reason: r.suspension.reason })}</span>
              <span className="pd-k" style={{ fontSize: 12 }}>{t('d.p9.leaveHint')}</span>
            </div>
          ) : null}
          {qi && r.status === 'needsCheck' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <b>{t('d.qi.title')}</b>
              <span>{t('d.qi.line', { current: qi.currentPerMonth, asked: qi.askedPerMonth, from: fmtDate(qi.period.from, lang), to: fmtDate(qi.period.to, lang) })}</span>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className="pd-k">{t('d.qi.give')}</span>
                <input className="dk-input" type="number" min={qi.currentPerMonth + 1} max={qi.askedPerMonth} value={give} disabled={readOnly} onChange={(e) => setGive(Number(e.target.value))} style={{ width: 80 }} />
              </label>
              <span className="pd-k" style={{ fontSize: 12 }}>{t('d.qi.giveHint')}</span>
            </div>
          ) : null}
          {primary.length ? (
            <>
              {task.quotaDays?.length || !primary.some((a) => needsReason(a, r)) ? null : reasonBox}
              <TypeInputs r={r} type={d.offer.type} actions={primary} value={typeIn} onChange={setTypeIn} readOnly={readOnly} />
              <div className="dk-actions">{primary.map((a, i) => button(a, i === 0, qi && a === 'grant' && give !== qi.askedPerMonth ? { grantedPerMonth: give } : typeExtra(a), (!!qi && a === 'grant' && !(give > qi.currentPerMonth && give <= qi.askedPerMonth)) || typeBlocked(a)))}</div>
            </>
          ) : null}
        </>
      ) : undecided && !other.length ? (
        // R5 (N-02): never "nothing left to do" above the "Other decision" buttons.
        <p className="pd-k" style={{ margin: 0 }}>
          {t('d.task.none')}
        </p>
      ) : null}
      {r.decision && !pendingAppeal ? (
        <p className="dk-note" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="request-decision">
          <b>
            {t('d.request.lastDecision', { outcome: t(`d.status.${r.decision.outcome}`) })} · {fmtDate(r.decision.at, lang, 0)}
          </b>
          {/* The decision's sentence is what the person reads (in their words), so it is quoted as theirs. */}
          <span>
            {t('d.confirm.reads', { name: d.employee.firstName })} <q>{l(r.decision.sentence)}</q>
          </span>
          {r.decision.outcome !== 'needsCheck' ? <DecisionReason r={r} name={d.employee.firstName} readOnly={readOnly} /> : null}
        </p>
      ) : null}
      {/* Q7 (Cyprien 10 Dec): nothing to press on a decided request; later changes go through its grant. */}
      {!undecided && !task ? (
        <p style={{ margin: 0 }} data-testid="request-via-grant">
          {r.grantIds?.length ? (
            <>
              {t('d.rq.viaGrant')}{' '}
              {r.grantIds.map((g, i) => {
                // R1 (D-16): the grant by what it is and its dates, not its id.
                const x = [...d.holdings, ...(d.coming ?? [])].find((y) => y.id === g);
                return (
                  <span key={g}>
                    {i ? ', ' : ''}
                    <a href={href('grants', g)}>{x ? `${l(d.offer.name)}, ${fmtDate(x.from, lang, 0)} – ${fmtDate(x.endedOn ?? x.to, lang, 0)}` : t('d.rq.theGrant')}</a>
                  </span>
                );
              })}
            </>
          ) : (
            <span className="pd-k">{t('d.rq.closedNoGrant')}</span>
          )}
        </p>
      ) : null}
      {undecided && other.length ? (
        <details open={!task}>
          <summary style={{ cursor: 'pointer' }}>{t('d.task.other')}</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {task && (primary.some((a) => needsReason(a, r)) || task.quotaDays?.length) ? null : reasonBox}
            <div className="dk-actions">{other.map((a) => button(a, false))}</div>
          </div>
        </details>
      ) : null}

      {terms ? (
        <GrantTermsForm
          d={d}
          reason={reason}
          onBack={() => setTerms(false)}
          onSaved={(lines) => {
            setTerms(false);
            setReason('');
            onSaved(lines);
          }}
        />
      ) : null}
      {confirming ? (
        <div className="dk-note" role="alertdialog" aria-labelledby="confirm-q" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderLeft: '4px solid var(--accent)' }}>
          <b id="confirm-q">{t(`d.confirm.${confirming.a}`, { name: d.employee.firstName })}</b>
          {(() => {
            const h = actionHint(confirming.a, ctx);
            return h ? <span>{t(h.key, h.params)}</span> : null;
          })()}
          <span>
            {t('d.confirm.reads', { name: d.employee.firstName })} <q>{l(appealSentence(confirming.a, d, task?.appealCapacity?.reserveFree ?? 0, ctx.carParkName, task?.appealCapacity?.carParkId, inOpenRound))}</q>
            {reason.trim() ? (
              <>
                {' '}
                {t('d.confirm.wrote')} <q>{reason.trim()}</q>
              </>
            ) : null}
          </span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="pd-btn pri" disabled={busy || readOnly} onClick={() => void decide(confirming.a, confirming.extra)}>
              {t(`d.confirm.${confirming.a}.yes`)}
            </button>
            <button type="button" className="pd-btn" onClick={() => setConfirming(null)}>
              {t('d.confirm.back')}
            </button>
          </span>
        </div>
      ) : null}
      {busy ? (
        <p className="dk-note dk-s3-flush" role="status" data-testid="task-saving">
          {t('d.s3.saving')}
        </p>
      ) : null}
      {saved ? (
        <div ref={savedRef} className="dk-note" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="task-saved">
          <b>{t('d.saved')}</b>
          {saved.map((x, i) => (
            <span key={i}>{x}</span>
          ))}
          {/* Sim run 3: the status after the reload, so "it worked" reads on the spot. */}
          <span className="pd-k">{t('d.s3.savedStatus', { status: t(`d.status.${r.status}`) })}</span>
          <span>
            {next ? <a href={href('requests', next.requestId)}>{t('d.task.next', { name: next.employee.name })}</a> : null}
            {next ? ' · ' : ''}
            <a href={href('inbox')}>{t('d.request.back')}</a>
          </span>
        </div>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
      </div>
      </div>
    </section>
  );
}

/**
 * Sim run 3 (Claire, R-01146: "audit" for client visits): the reason the person reads, and a small
 * "Correct the reason" for its wording; the decision stays (the API keeps both wordings in the
 * history and the audit log).
 */
function DecisionReason({ r, name, readOnly }: { r: Detail['request']; name: string; readOnly: boolean }) {
  const { t } = useI18n();
  const { run, busy, error } = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(r.decision?.reason ?? '');
  const [done, setDone] = useState(false);
  const save = async () => {
    const res = await run('PUT /api/requests/:id/decision/reason', { params: { id: r.id }, body: { reason: text.trim() } });
    if (res) (setOpen(false), setDone(true));
  };
  return (
    <span className="pd-stack pd-stack-1" data-testid="decision-reason">
      <span>
        {t('d.s3.reason', { name })} {r.decision?.reason ? <q>{r.decision.reason}</q> : <span className="pd-k">{t('d.s3.reasonNone')}</span>}{' '}
        {readOnly || open ? null : (
          <button type="button" className="pd-linkbtn" onClick={() => (setText(r.decision?.reason ?? ''), setOpen(true), setDone(false))} data-testid="reason-fix">
            {t('d.s3.reasonFix')}
          </button>
        )}
      </span>
      {open ? (
        <span className="pd-stack pd-stack-1">
          <textarea className="dk-input" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} aria-label={t('d.s3.reasonFix')} />
          <span className="pd-k">{t('d.s3.reasonFixHint', { name })}</span>
          <span className="pd-row">
            <button type="button" className="pd-btn pri" disabled={busy || !text.trim() || text.trim() === (r.decision?.reason ?? '')} onClick={() => void save()} data-testid="reason-save">
              {t('d.s3.reasonSave')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setOpen(false)}>
              {t('d.cancel')}
            </button>
          </span>
          {busy ? <span role="status" className="pd-k">{t('d.s3.saving')}</span> : null}
        </span>
      ) : null}
      {done ? <span role="status">{t('d.s3.reasonSaved')}</span> : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </span>
  );
}

/** R1: one quota day's decision, with who and when once decided. */
function QuotaDayState({ q }: { q: NonNullable<NonNullable<Detail['task']>['quotaDays']>[number] }) {
  const { t, lang } = useI18n();
  const deskNames = useDeskNames();
  const state = q.state ?? 'waiting';
  const by = q.by ? (deskNames[q.by] ?? q.by) : undefined;
  const color = state === 'allowed' ? 'var(--accent)' : state === 'refused' ? 'var(--signal)' : undefined;
  return (
    <span style={{ display: 'flex', flexDirection: 'column' }}>
      <b style={color ? { color } : undefined}>{t(`d.task.quota.${state}`)}</b>
      {by && q.at ? <span className="pd-k">{t('d.task.quota.byWhen', { by, when: fmtDateTime(q.at, lang) })}</span> : null}
      {q.reason ? <span className="pd-k">{q.reason}</span> : null}
    </span>
  );
}


/**
 * B6 (Y3): a temporary stay: the dates asked against the offer's longest stay, and whether the
 * certificate covers them (the desk types the dates it covers in the facts above).
 */
function StayCheck({ r, d }: { r: Detail['request']; d: Detail }) {
  const { t, lang } = useI18n();
  const p = r.period!;
  const day = (x: string) => dayY(x, lang);
  const cover = certificateCover(r.proofs, p);
  const extended = r.extendsGrantId ? [...d.holdings, ...(d.coming ?? [])].find((g) => g.id === r.extendsGrantId) : undefined;
  return (
    <div className="dk-note" data-testid="stay-check" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <b>{t('d.b6.stay', { from: day(p.from), to: day(p.to), n: stayDays(p), max: d.offer.maxStayDays ?? 0 })}</b>
      {extended ? <span>{t('d.b6.extends', { day: day(extended.endedOn ?? extended.to) })}</span> : null}
      {cover.state === 'covers' ? <span>{t('d.b6.covers', { from: day(cover.covers!.from), to: day(cover.covers!.to) })}</span> : null}
      {cover.state === 'partial' ? (
        <span className="pd-error">
          {t('d.b6.partial', { from: day(cover.covers!.from), to: day(cover.covers!.to), days: cover.uncovered!.map((u) => (u.from === u.to ? day(u.from) : t('d.b6.span', { from: day(u.from), to: day(u.to) }))).join(', ') })}
        </span>
      ) : null}
      {cover.state === 'unknown' ? <span className="pd-k">{t('d.b6.unknown')}</span> : null}
      {cover.state === 'none' ? <span className="pd-error">{t('d.b6.none')}</span> : null}
    </div>
  );
}

/** B6: "Mon 14 Dec 2026": a stay often crosses a year. */
export const dayY = (d: string, lang: Parameters<typeof fmtDateLong>[1]): string =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(`${lang}-CH`, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(/,/g, '');

/** JM task 2: what a work day, new place, taxi or other request asks, and the fields its desk step needs. */
function TypeInputs({ r, type, actions, value, onChange, readOnly }: { r: ParkingRequest; type: OfferType; actions: DeskAction[]; value: { company: string; reference: string; cost: string; lat: string; lon: string }; onChange(v: { company: string; reference: string; cost: string; lat: string; lon: string }): void; readOnly: boolean }) {
  const { t, lang } = useI18n();
  const set = (patch: Partial<typeof value>) => onChange({ ...value, ...patch });
  const field = (k: keyof typeof value, label: string, decimal = false) => (
    <label className="dk-field">
      <span className="pd-k">{label}</span>
      <input className="dk-input" value={value[k]} disabled={readOnly} {...(decimal ? { inputMode: 'decimal' as const } : {})} onChange={(e) => set({ [k]: e.target.value })} />
    </label>
  );
  const lines: [string, string][] = [];
  if (r.work) lines.push([t('d.rt.costCentre'), r.work.costCentre], [t('d.rt.reason'), r.work.reason ?? r.work.tripId ?? '']);
  if (r.placeAsk) lines.push([t('d.rt.place'), `${r.placeAsk.name} · ${t(`d.pl.kind.${r.placeAsk.kind}`)}`], [t('d.rt.address'), `${r.placeAsk.address}, ${r.placeAsk.town}`], [t('d.rt.costCentre'), r.placeAsk.costCentre]);
  if (r.taxi) {
    lines.push([t('d.tx.col.guest'), `${r.taxi.guest}${r.taxi.passengers && r.taxi.passengers > 1 ? ` (${r.taxi.passengers})` : ''}`], [t('d.tx.col.at'), fmtDateTime(r.taxi.at, lang)], [t('d.tx.col.ride'), `${r.taxi.pickUp.label} → ${r.taxi.dropOff.label}`], [t('d.rt.costCentre'), r.taxi.costCentre]);
    if (r.taxi.note) lines.push([t('d.rt.note'), r.taxi.note]);
    if (r.taxi.booking) lines.push([t('d.tx.company'), [r.taxi.booking.company, r.taxi.booking.reference].filter(Boolean).join(' · ')]);
  }
  if (r.generic) {
    const g = r.generic;
    if (g.dates?.length) lines.push([t('d.rt.field.dates'), g.dates.map((x) => fmtDate(x, lang)).join(', ')]);
    if (g.place) lines.push([t('d.rt.field.place'), g.place]);
    if (typeof g.estimatedChf === 'number') lines.push([t('d.rt.field.estimatedCost'), `CHF ${g.estimatedChf.toFixed(2)}`]);
    if (g.costCentre) lines.push([t('d.rt.costCentre'), g.costCentre]);
    if (g.note) lines.push([t('d.rt.note'), g.note]);
  }
  if (!lines.length) return null;
  return (
    <div className="pd-stack pd-stack-2" data-testid="type-inputs">
      <dl className="dk-kv">
        {lines.map(([k, v]) => (
          <Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </Fragment>
        ))}
      </dl>
      {actions.includes('taxiBooked') ? (
        <div className="dk-grid2">
          {field('company', t('d.tx.company'))}
          {field('reference', t('d.tx.reference'))}
        </div>
      ) : null}
      {actions.includes('taxiDone') ? field('cost', t('d.tx.fare'), true) : null}
      {type === 'genericRequest' && actions.includes('grant') ? field('cost', t('d.rt.costAfter'), true) : null}
      {type === 'placeRequest' && actions.includes('grant') && !r.placeAsk?.location ? (
        <>
          <div className="dk-grid2">
            {field('lat', t('d.rt.lat'), true)}
            {field('lon', t('d.rt.lon'), true)}
          </div>
          <span className="pd-k">{t('d.rt.pointHint')}</span>
        </>
      ) : null}
    </div>
  );
}
