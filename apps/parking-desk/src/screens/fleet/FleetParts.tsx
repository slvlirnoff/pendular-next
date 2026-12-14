/**
 * Fleet screens (11 Dec 2026): the pieces the Fleet screen's Week, Day and List views share, so a
 * vehicle reads the same everywhere: the row label (icon, name, EV tag, site and space, Now line,
 * marks) and the Needs you block above the views.
 */
import { useState, type ReactNode } from 'react';
import './fleet.css';
import type { ContactDetails, FleetNeed, FleetNow, FleetOverview, FleetVehicleRow } from '@pareto/parking/contract';

type VehicleUse = NonNullable<FleetVehicleRow['use90']>;
import { formatToday, type FleetVehicleShape } from '@pareto/parking';
import { EvTag, href, useApi, useI18n, VehicleIcon } from '@pareto/parking-ui';
import { ContactLinks } from '../../components/ContactLinks.js';
import { errorText } from '../../lib/errors.js';
import { fmtDate, fmtDay, fmtSpan, fmtTime } from '../../lib/format.js';
import { tr } from '../../lib/task.js';
import { ReturnCheckPanel } from './ReturnCheck.js';

export const SHAPES: FleetVehicleShape[] = ['car', 'van', 'ebike', 'cargoBike'];

type Lang = ReturnType<typeof useI18n>['lang'];

/** "17:30" today, "Thu 10 Dec 08:45" another day. */
export function when(iso: string, lang: Lang): string {
  return iso.slice(0, 10) === formatToday() ? fmtTime(iso, lang) : `${fmtDay(iso, lang)} ${fmtTime(iso, lang)}`;
}

/**
 * Marc (run 3): a person on fleet screens with their employee number and site, "Jonas Weber (E-0018,
 * Lausanne HQ)", so two people of the same name (E-0018 at HQ, E-0164 at Renens) are told apart.
 */
export function whoText(w: { id: string; name: string; siteName?: string }): string {
  return w.name === w.id ? w.id : `${w.name} (${w.id}${w.siteName ? `, ${w.siteName}` : ''})`;
}

/** What the Fleet screen knows about one vehicle's open matters, for the marks on its row. */
export interface VehicleMarks {
  damage?: 'stops' | 'open';
  due?: string;
}

/** The marks per vehicle, from the header's Needs you list. */
export function marksOf(o: FleetOverview | undefined, t: (k: string, p?: Record<string, string | number>) => string, lang: Lang): Record<string, VehicleMarks> {
  const out: Record<string, VehicleMarks> = {};
  for (const n of o?.needsYou ?? []) {
    const m = (out[n.vehicleId] ??= {});
    if (n.kind === 'damage') m.damage = n.stopsBookings || m.damage === 'stops' ? 'stops' : 'open';
    if (n.kind === 'due' && !m.due) m.due = dueText(n, t, lang);
  }
  return out;
}

function dueText(n: Extract<FleetNeed, { kind: 'due' }>, t: (k: string, p?: Record<string, string | number>) => string, lang: Lang): string {
  const what = t(`d.fl.due.${n.due}`);
  if (n.by === 'km' && n.inKm !== undefined) {
    return n.inKm < 0 ? t('d.fs.mark.dueKmOver', { what, km: (-n.inKm).toLocaleString('de-CH') }) : t('d.fs.mark.dueKm', { what, km: n.inKm.toLocaleString('de-CH') });
  }
  return t('d.fs.mark.due', { what, when: n.on ? fmtDate(n.on, lang) : '' });
}

/** The Now line: who has it and until when (with a call button), free until when, or off service until when. */
export function NowLine({ now, large }: { now: FleetNow | undefined; large?: boolean }) {
  const { t, lang } = useI18n();
  if (!now) return null;
  let text: string;
  if (now.state === 'free') text = now.until ? t('d.fs.freeUntil', { when: when(now.until, lang) }) : tr(t, now.text);
  else if (now.state === 'offService') text = `${tr(t, now.text)}${now.until ? ` · ${t('d.fs.until', { when: fmtDate(now.until.slice(0, 10), lang) })}` : ''}`;
  else if (now.late && now.until) text = `${now.driver ? whoText(now.driver) : ''} · ${t('d.fs.lateBack', { when: when(now.until, lang) })}`;
  else text = `${now.driver ? whoText(now.driver) : ''}${now.until ? ` · ${t('d.fs.back', { when: when(now.until, lang) })}` : ''}`;
  return (
    <span data-now={now.state} className={`fs-now${now.late ? ' late' : ''}${large ? ' fs-now-l' : ''}`} title={text}>
      <span className="fs-now-dot" aria-hidden="true" />
      <span className="fs-now-text">{text}</span>
      {now.driver?.contact ? <ContactLinks employeeId={now.driver.id} name={now.driver.name} contact={now.driver.contact} /> : null}
    </span>
  );
}

/** The damage mark beside a vehicle's name: damage to decide, or damage that stops bookings. */
export function DamageMark({ m }: { m: VehicleMarks | undefined }) {
  const { t } = useI18n();
  if (!m?.damage) return null;
  return (
    <span className="fs-chip" data-mark="damage">
      {t(m.damage === 'stops' ? 'd.fs.mark.damageStops' : 'd.fs.mark.damage')}
    </span>
  );
}

/**
 * The row label of a vehicle in every view, three lines of fixed height: name (EV tag, damage mark),
 * where (site, space, next legal date), and the Now line (calendar views only; the List has a column).
 */
export function VehicleLabel({
  id,
  name,
  shape,
  electric,
  siteName,
  space,
  now,
  marks,
  extra,
}: {
  id: string;
  name: string;
  shape: FleetVehicleShape | undefined;
  electric: boolean | undefined;
  siteName: string;
  space?: string;
  now?: FleetNow;
  marks?: VehicleMarks;
  extra?: ReactNode;
}) {
  const { t } = useI18n();
  const where = [siteName, space, extra].filter(Boolean);
  return (
    <div className="fs-row">
      <span className="fs-row-icon">{shape ? <VehicleIcon shape={shape} size={24} /> : null}</span>
      <div className="fs-row-name">
        <a href={href('fleet-vehicles', id)}>{name}</a>
        {electric ? <EvTag title={t('d.fs.ev')} /> : null} <DamageMark m={marks} />
      </div>
      <div className="fs-row-where">
        {where.map((x, i) => (
          <span key={i}>
            {i ? ' · ' : ''}
            {x}
          </span>
        ))}
        {marks?.due ? (
          <span className="fs-mark-due" data-mark="due">
            {' · '}
            {marks.due}
          </span>
        ) : null}
      </div>
      {now ? (
        <div className="fs-row-now">
          <NowLine now={now} />
        </div>
      ) : null}
    </div>
  );
}

/** Needs you: what the fleet manager decides, most urgent first, with what it takes to decide it. */
export function NeedsYou({ items, canWrite }: { items: FleetNeed[]; canWrite: boolean }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  return (
    <section id="fleet-needs" className="pd-card fs-needs" aria-label={t('d.fs.needs')}>
      <div className="fs-needs-head">
        {t('d.fs.needs')}
        {items.length ? <span className="pd-unread">{items.length}</span> : null}
      </div>
      {items.length === 0 ? (
        <p className="fs-needs-empty">{t('d.fs.needs.none')}</p>
      ) : (
        <ul className="fs-needs-list">
          {shown.map((n) => (
            <Need key={n.id} n={n} canWrite={canWrite} />
          ))}
        </ul>
      )}
      {items.length > 5 ? (
        <div className="fs-more">
          <button type="button" className="pd-btn pd-btn-s" onClick={() => setAll((x) => !x)}>
            {all ? t('d.fs.needs') : `${t('d.fs.showAll')} (${items.length})`}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Need({ n, canWrite }: { n: FleetNeed; canWrite: boolean }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const decide = async (action: 'noted' | 'repaired', id: string) => {
    setError(null);
    try {
      await client.call('POST /api/fleet/damage/:id/decide', { params: { id }, body: { action } });
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const urgent = n.kind === 'late' || (n.kind === 'damage' && n.stopsBookings) || (n.kind === 'licence' && n.late);
  const facts: ReactNode[] = [];
  const actions: ReactNode[] = [];
  let what: ReactNode = null;
  let chip: ReactNode = null;
  const who = (key: string, text: string, p: { id: string; name: string; contact?: ContactDetails }) => (
    <span key={key}>
      {text}
      <ContactLinks employeeId={p.id} name={p.name} contact={p.contact} />
    </span>
  );
  if (n.kind === 'damage') {
    what = n.description;
    if (n.severity === 'blocks') chip = <span className="fs-chip">{t('d.fl.blocksCar')}</span>;
    facts.push(n.reportedBy ? who('by', t('d.fs.reportedBy', { name: whoText(n.reportedBy), when: when(n.at, lang) }), n.reportedBy) : <span key="by">{t('d.fs.loggedByDesk', { when: when(n.at, lang) })}</span>);
    if (n.lastTrip && n.lastTrip.driver.id !== n.reportedBy?.id)
      facts.push(who('last', `${t('d.fs.lastTrip', { name: whoText(n.lastTrip.driver), span: fmtSpan(n.lastTrip.from, n.lastTrip.to, lang) })}${n.lastTrip.km !== undefined ? `, ${t('d.fs.km', { km: n.lastTrip.km })}` : ''}`, n.lastTrip.driver));
    if (n.inUse) facts.push(<span key="use">{t('d.fs.inUse', { name: whoText(n.inUse.driver), when: when(n.inUse.until, lang) })}</span>);
    if (n.block) facts.push(<span key="block">{t('d.fs.blockSet', { span: fmtSpan(n.block.from, n.block.to ?? n.block.from, lang) })}</span>);
    if (n.stopsBookings) facts.push(<span key="stops" className="fs-need-stop">{t('d.fs.stops')}</span>);
    n.photoUrls.forEach((u, i) =>
      facts.push(
        <a key={u} href={u} target="_blank" rel="noreferrer">
          {t('d.fs.photo', { n: i + 1 })}
        </a>,
      ),
    );
    if (canWrite) {
      actions.push(
        <button key="noted" type="button" className="pd-btn pd-btn-s" onClick={() => void decide('noted', n.damageId)}>
          {t('d.fl.noted')}
        </button>,
        <button key="repaired" type="button" className="pd-btn pd-btn-s" onClick={() => void decide('repaired', n.damageId)}>
          {t('d.fl.repaired')}
        </button>,
      );
      if (!n.block)
        actions.push(
          <a key="off" className={`pd-btn pd-btn-s${n.stopsBookings ? ' pri' : ''}`} href={href('fleet-vehicles', n.vehicleId, 'off', n.damageId)}>
            {t('d.fl.takeOff')}
          </a>,
        );
    }
  } else if (n.kind === 'late' || n.kind === 'returnCheck') {
    if (n.kind === 'late') what = <span className="fs-need-stop">{t('d.fs.late', { when: when(n.since, lang) })}</span>;
    else {
      what = t('d.fs.toCheck', { when: when(n.due, lang) });
      if (n.returnedAt) facts.push(<span key="back">{t('d.fs.backApp', { when: when(n.returnedAt, lang) })}</span>);
      if (n.declared) facts.push(<span key="decl">{t('d.fs.declared', { km: n.declared.odometerKm, key: t(n.declared.keyReturned ? 'd.fs.keyYes' : 'd.fs.keyNo') })}</span>);
    }
    facts.push(who('who', whoText(n.driver), n.driver));
    if (canWrite)
      actions.push(
        <button key="check" type="button" className={`pd-btn pd-btn-s${n.kind === 'returnCheck' ? ' pri' : ''}`} onClick={() => setChecking(true)}>
          {t('d.fs.checkReturn')}
        </button>,
      );
  } else if (n.kind === 'licence') {
    // Licence check at pick-up (Cyprien 14 Dec): the key waits until the desk has seen the licence.
    what = n.late ? <span className="fs-need-stop">{t('d.fs.licenceLate', { when: when(n.from, lang) })}</span> : t('d.fs.licenceBy', { when: when(n.dueBy, lang) });
    facts.push(who('who', whoText(n.driver), n.driver));
    facts.push(<span key="pick">{t('d.fs.licencePickUp', { when: when(n.from, lang) })}</span>);
    facts.push(<span key="why">{t(`d.fs.licenceWhy.${n.reason}`, { need: n.need })}</span>);
    if (canWrite)
      actions.push(
        <a key="record" className="pd-btn pd-btn-s pri" href={href('fleet-licences', n.driver.id)}>
          {t('d.fs.recordLicence')}
        </a>,
      );
  } else if (n.kind === 'due') {
    what = dueText(n, t, lang);
    if (canWrite)
      actions.push(
        <a key="plan" className="pd-btn pd-btn-s" href={href('fleet-vehicles', n.vehicleId, 'off')}>
          {t('d.fs.plan')}
        </a>,
      );
  } else {
    what = t('d.fs.draft', { span: fmtSpan(n.from, n.to ?? n.from, lang) });
    if (n.clashes) facts.push(<span key="clash">{t('d.fs.draftClash', { n: n.clashes })}</span>);
    actions.push(
      <a key="open" className="pd-btn pd-btn-s" href={href('fleet-vehicles', n.vehicleId)}>
        {t('d.fs.open')}
      </a>,
    );
  }
  return (
    <li data-need={n.kind} className={`fs-need${urgent ? ' urgent' : ''}`}>
      <VehicleIcon shape={n.shape} size={24} />
      <div className="fs-need-body">
        <div className="fs-need-title">
          <a href={href('fleet-vehicles', n.vehicleId)}>{n.vehicleName}</a>
          {n.electric ? <EvTag title={t('d.fs.ev')} /> : null}
          <span className="fs-need-where">{[n.siteName, n.space].filter(Boolean).join(' · ')}</span>
          {chip}
        </div>
        <div className="fs-need-what">{what}</div>
        {facts.length ? <div className="fs-need-facts">{facts}</div> : null}
        {error ? (
          <p role="alert" className="pd-banner" style={{ margin: 0 }}>
            {error}
          </p>
        ) : null}
      </div>
      <div className="fs-need-actions">{actions}</div>
      {checking && (n.kind === 'late' || n.kind === 'returnCheck') ? <ReturnCheckPanel n={n} onDone={() => setChecking(false)} /> : null}
    </li>
  );
}

/** Use against the shape's target: a bar with a target tick, the value, trips, "little used". */
export function UseBar({ u }: { u: VehicleUse | undefined }) {
  const { t } = useI18n();
  if (!u) return null;
  const hours = u.measure === 'hours';
  // Bikes: the bar's full width is twice the target (or 1 trip a day).
  const scale = hours ? 100 : Math.max(1, (u.target ?? 0.5) * 2);
  const pct = Math.min(100, (u.value / scale) * 100);
  const tick = u.target !== undefined ? Math.min(100, (u.target / scale) * 100) : null;
  const value = hours ? `${u.value} %` : t('d.fs.perDay', { n: u.value.toLocaleString('de-CH', { maximumFractionDigits: 2 }) });
  const target = u.target !== undefined ? (hours ? `${u.target} %` : t('d.fs.perDay', { n: u.target })) : '';
  return (
    <div className="fs-use" title={target ? t('d.fs.target', { v: target }) : undefined}>
      <span className="fs-use-bar">
        <span className={`fs-use-fill${u.low ? ' low' : ''}`} style={{ width: `${pct}%` }} />
        {tick !== null ? <span className="fs-use-tick" aria-hidden="true" style={{ left: `${tick}%` }} /> : null}
      </span>
      <span className="fs-use-v">{value}</span>
      <span className="fs-use-sub">
        {t('d.fs.trips', { n: u.trips })}
        {u.low ? (
          <>
            {' · '}
            <span className="fs-use-low">{t('d.fs.low')}</span>
          </>
        ) : null}
      </span>
    </div>
  );
}
