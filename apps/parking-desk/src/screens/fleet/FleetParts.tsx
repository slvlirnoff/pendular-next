/**
 * Fleet screens (11 Dec 2026): the pieces the Fleet screen's Week, Day and List views share, so a
 * vehicle reads the same everywhere: the row label (icon, name, EV tag, site and space, Now line,
 * marks) and the Needs you block above the views.
 */
import { useState, type ReactNode } from 'react';
import type { FleetNeed, FleetNow, FleetOverview, FleetVehicleRow } from '@pareto/parking/contract';

type VehicleUse = NonNullable<FleetVehicleRow['use90']>;
import { formatToday, type FleetVehicleShape } from '@pareto/parking';
import { EvTag, href, useApi, useI18n, VehicleIcon } from '@pareto/parking-ui';
import { ContactLinks } from '../../components/ContactLinks.js';
import { errorText } from '../../lib/errors.js';
import { fmtDate, fmtDay, fmtSpan, fmtTime } from '../../lib/format.js';
import { tr } from '../../lib/task.js';

export const SHAPES: FleetVehicleShape[] = ['car', 'van', 'ebike', 'cargoBike'];

type Lang = ReturnType<typeof useI18n>['lang'];

/** "17:30" today, "Thu 10 Dec 08:45" another day. */
export function when(iso: string, lang: Lang): string {
  return iso.slice(0, 10) === formatToday() ? fmtTime(iso, lang) : `${fmtDay(iso, lang)} ${fmtTime(iso, lang)}`;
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
  if (n.by === 'km' && n.inKm !== undefined) return t('d.fs.mark.dueKm', { what, km: n.inKm.toLocaleString('de-CH') });
  return t('d.fs.mark.due', { what, when: n.on ? fmtDate(n.on, lang) : '' });
}

/** The Now line: who has it and until when (with a call button), free until when, or off service until when. */
export function NowLine({ now, compact }: { now: FleetNow | undefined; compact?: boolean }) {
  const { t, lang } = useI18n();
  if (!now) return null;
  const color = now.state === 'offService' || now.late ? '#A84C2B' : now.state === 'free' ? 'var(--ok, #2F7D5B)' : 'var(--fg, inherit)';
  let text: string;
  if (now.state === 'free') text = now.until ? t('d.fs.freeUntil', { when: when(now.until, lang) }) : tr(t, now.text);
  else if (now.state === 'offService') text = `${tr(t, now.text)}${now.until ? ` · ${t('d.fs.until', { when: fmtDate(now.until.slice(0, 10), lang) })}` : ''}`;
  else if (now.late && now.until) text = `${now.driver?.name ?? ''} · ${t('d.fs.lateBack', { when: when(now.until, lang) })}`;
  else text = `${now.driver?.name ?? ''}${now.until ? ` · ${t('d.fs.back', { when: when(now.until, lang) })}` : ''}`;
  return (
    <span data-now={now.state} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: compact ? 11.5 : 13, color, whiteSpace: compact ? 'normal' : 'nowrap', flexWrap: compact ? 'wrap' : undefined }}>
      <span>
        <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 4, background: 'currentColor', marginRight: 6, verticalAlign: 1 }} aria-hidden="true" />
        {text}
      </span>
      {now.driver?.contact ? (
        <span style={{ color: 'var(--fg, inherit)' }}>
          <ContactLinks employeeId={now.driver.id} name={now.driver.name} contact={now.driver.contact} />
        </span>
      ) : null}
    </span>
  );
}

/** The marks on a row: damage to decide (red when it stops bookings), the next legal date. */
export function Marks({ m }: { m: VehicleMarks | undefined }) {
  const { t } = useI18n();
  if (!m || (!m.damage && !m.due)) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {m.damage ? (
        <span className="pd-chip" data-mark="damage" style={{ fontSize: 11, color: '#A84C2B', borderColor: '#E7C7B8', background: m.damage === 'stops' ? '#FBE3DA' : undefined }}>
          {t(m.damage === 'stops' ? 'd.fs.mark.damageStops' : 'd.fs.mark.damage')}
        </span>
      ) : null}
      {m.due ? (
        <span className="pd-chip" data-mark="due" style={{ fontSize: 11 }}>
          {m.due}
        </span>
      ) : null}
    </span>
  );
}

/** The row label of a vehicle in every view. */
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
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', minWidth: 0 }}>
      <span style={{ flex: 'none', marginTop: 1 }}>{shape ? <VehicleIcon shape={shape} /> : null}</span>
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          <a href={href('fleet-vehicles', id)} style={{ color: 'inherit' }}>
            {name}
          </a>
          {electric ? <EvTag title={t('d.fs.ev')} /> : null}
        </div>
        <div className="pd-k" style={{ fontSize: 11 }}>
          {[siteName, space, extra].filter(Boolean).map((x, i) => (
            <span key={i}>
              {i ? ' · ' : ''}
              {x}
            </span>
          ))}
        </div>
        {now ? <NowLine now={now} compact /> : null}
        <Marks m={marks} />
      </div>
    </div>
  );
}

/** Needs you: what the fleet manager decides, most urgent first, with what it takes to decide it. */
export function NeedsYou({ items, canWrite }: { items: FleetNeed[]; canWrite: boolean }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  return (
    <section id="fleet-needs" className="pd-card" aria-label={t('d.fs.needs')} style={{ padding: 0, ...(items.length ? { borderColor: '#E7C7B8' } : {}) }}>
      <div style={{ padding: '10px 12px', fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center' }}>
        {t('d.fs.needs')}
        {items.length ? <span className="pd-unread">{items.length}</span> : null}
      </div>
      {items.length === 0 ? (
        <p className="pd-k" style={{ margin: 0, padding: '0 12px 10px' }}>
          {t('d.fs.needs.none')}
        </p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {shown.map((n) => (
            <Need key={n.id} n={n} canWrite={canWrite} />
          ))}
        </ul>
      )}
      {items.length > 5 ? (
        <div style={{ padding: '6px 12px 10px' }}>
          <button type="button" className="pd-btn pd-btn-s" onClick={() => setAll((x) => !x)}>
            {all ? t('d.fs.needs') : t('d.fs.showAll')} {all ? '' : `(${items.length})`}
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
  const decide = async (action: 'noted' | 'repaired', id: string) => {
    setError(null);
    try {
      await client.call('POST /api/fleet/damage/:id/decide', { params: { id }, body: { action } });
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const urgent = n.kind === 'late' || (n.kind === 'damage' && n.stopsBookings);
  const head = (body: ReactNode) => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <VehicleIcon shape={n.shape} />
      <a href={href('fleet-vehicles', n.vehicleId)} style={{ fontWeight: 600, color: 'inherit' }}>
        {n.vehicleName}
      </a>
      {n.electric ? <EvTag title={t('d.fs.ev')} /> : null}
      <span className="pd-k" style={{ fontSize: 12 }}>
        {[n.siteName, n.space].filter(Boolean).join(' · ')}
      </span>
      <span>{body}</span>
    </div>
  );
  const facts: ReactNode[] = [];
  const actions: ReactNode[] = [];
  let title: ReactNode = null;
  if (n.kind === 'damage') {
    title = (
      <>
        {n.description}{' '}
        {n.severity === 'blocks' ? (
          <span className="pd-chip" style={{ fontSize: 11, color: '#A84C2B', borderColor: '#E7C7B8' }}>
            {t('d.fl.blocksCar')}
          </span>
        ) : null}
      </>
    );
    facts.push(
      n.reportedBy ? (
        <span key="by">
          {t('d.fs.reportedBy', { name: n.reportedBy.name, when: when(n.at, lang) })} <ContactLinks employeeId={n.reportedBy.id} name={n.reportedBy.name} contact={n.reportedBy.contact} />
        </span>
      ) : (
        <span key="by">{t('d.fs.loggedByDesk', { when: when(n.at, lang) })}</span>
      ),
    );
    if (n.lastTrip && n.lastTrip.driver.id !== n.reportedBy?.id)
      facts.push(
        <span key="last">
          {t('d.fs.lastTrip', { name: n.lastTrip.driver.name, span: fmtSpan(n.lastTrip.from, n.lastTrip.to, lang) })}
          {n.lastTrip.km !== undefined ? `, ${t('d.fs.km', { km: n.lastTrip.km })}` : ''} <ContactLinks employeeId={n.lastTrip.driver.id} name={n.lastTrip.driver.name} contact={n.lastTrip.driver.contact} />
        </span>,
      );
    if (n.inUse) facts.push(<span key="use">{t('d.fs.inUse', { name: n.inUse.driver.name, when: when(n.inUse.until, lang) })}</span>);
    if (n.block) facts.push(<span key="block">{t('d.fs.blockSet', { span: fmtSpan(n.block.from, n.block.to ?? n.block.from, lang) })}</span>);
    if (n.stopsBookings) facts.push(<b key="stops" style={{ color: '#A84C2B' }}>{t('d.fs.stops')}</b>);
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
          <a key="off" className="pd-btn pd-btn-s pri" href={href('fleet-vehicles', n.vehicleId, 'off', n.damageId)}>
            {t('d.fl.takeOff')}
          </a>,
        );
    }
  } else if (n.kind === 'late') {
    title = <b style={{ color: '#A84C2B' }}>{t('d.fs.late', { when: when(n.since, lang) })}</b>;
    facts.push(
      <span key="who">
        {n.driver.name} <ContactLinks employeeId={n.driver.id} name={n.driver.name} contact={n.driver.contact} />
      </span>,
    );
  } else if (n.kind === 'due') {
    title = dueText(n, t, lang);
    if (canWrite)
      actions.push(
        <a key="plan" className="pd-btn pd-btn-s" href={href('fleet-vehicles', n.vehicleId, 'off')}>
          {t('d.fs.plan')}
        </a>,
      );
  } else {
    title = t('d.fs.draft', { span: fmtSpan(n.from, n.to ?? n.from, lang) });
    if (n.clashes) facts.push(<span key="clash">{t('d.fs.draftClash', { n: n.clashes })}</span>);
    actions.push(
      <a key="open" className="pd-btn pd-btn-s" href={href('fleet-vehicles', n.vehicleId)}>
        {t('d.fs.open')}
      </a>,
    );
  }
  return (
    <li data-need={n.kind} style={{ borderTop: '1px solid var(--border)', padding: '8px 12px', display: 'flex', gap: 10, alignItems: 'flex-start', ...(urgent ? { boxShadow: 'inset 3px 0 0 #A84C2B' } : {}) }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {head(title)}
        {facts.length ? (
          <div className="pd-k" style={{ fontSize: 12, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            {facts}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="pd-banner" style={{ margin: 0 }}>
            {error}
          </p>
        ) : null}
      </div>
      {actions.length ? <div style={{ display: 'flex', gap: 6, flex: 'none', flexWrap: 'wrap', justifyContent: 'flex-end' }}>{actions}</div> : null}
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 150 }} title={target ? t('d.fs.target', { v: target }) : undefined}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span style={{ position: 'relative', width: 90, height: 8, borderRadius: 4, background: 'var(--bg-alt, #F1F3F6)', flex: 'none' }}>
          <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, borderRadius: 4, background: u.low ? '#C9A227' : '#41618B' }} />
          {tick !== null ? <span aria-hidden="true" style={{ position: 'absolute', left: `${tick}%`, top: -3, bottom: -3, width: 2, background: 'var(--fg, #1F2937)' }} /> : null}
        </span>
        <b style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{value}</b>
      </div>
      <span className="pd-k" style={{ fontSize: 11 }}>
        {t('d.fs.trips', { n: u.trips })}
        {u.low ? <> · <span style={{ color: '#8A6D00' }}>{t('d.fs.low')}</span></> : null}
      </span>
    </div>
  );
}
