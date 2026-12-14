/**
 * F5 (A16): pool vehicles. `#fleet-vehicles` lists them (now, due, damage, booked share);
 * `#fleet-vehicles/<id>` is one vehicle: Take off service (dates, reason, the clashing bookings and
 * where each goes), upcoming bookings, blocks, last trips, damage to decide, what is due.
 */
import { useEffect, useState } from 'react';
import { categoryLabel, localAt, type BlockImpact, type VehicleDetail } from '@pareto/parking/contract';
import { companyConfigOf, fmtChf, formatToday, type BlockFix, type BlockReason, type DamageReport, type VehicleBlock } from '@pareto/parking';
import { CardHead, Crumb, EvTag, FormActions, href, Panel, ScreenHead, Show, useApi, useI18n, useRoute, DateTimeField, VehicleIcon } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';
import { fmtDate, fmtSpan } from '../../lib/format.js';
import { tr } from '../../lib/task.js';
import { useCompany } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { VehicleForm } from './VehicleForm.js';
import { useFile } from '../../components/ProofViewer.js';
import { FleetScreen } from './Fleet.js';
import { NowLine, UseBar, when as whenShort, whoText } from './FleetParts.js';

const REASONS: BlockReason[] = ['damage', 'service', 'inspection', 'tyres', 'other'];
const when = (iso: string, lang: string) => `${fmtDate(iso.slice(0, 10), lang as 'fr')} ${iso.slice(11, 16)}`;

/** Fleet screens: `#/fleet-vehicles` alone is the Fleet screen's List; `/<id>/off|damage|edit[/<damageId>]` opens a form on the vehicle page. */
export function VehiclesScreen({ id, action, arg }: { id?: string; action?: string; arg?: string }) {
  return id ? <VehicleScreen key={`${id}/${action ?? ''}/${arg ?? ''}`} id={id} action={action} arg={arg} /> : <FleetScreen view="list" />;
}

/**
 * Sim world 1 (T-003): a form opened from a link ("/off", "/edit", "/damage") is a one-time action.
 * The address goes back to the vehicle page at once, so a reload or a later visit does not open it again.
 */
export function vehiclePageHash(hash: string): string | null {
  const [path, query] = hash.replace(/^#\/?/, '').split('?');
  const parts = (path ?? '').split('/').filter(Boolean);
  if (parts[0] !== 'fleet-vehicles' || parts.length <= 2) return null;
  return `#/${parts.slice(0, 2).join('/')}${query ? `?${query}` : ''}`;
}

/**
 * Sim world 1 (T-004): a draft off-service period opens again in the Take off service form, filled in,
 * so it can be changed or applied. Blocks are stored in the company's wall time ("2026-12-16T07:30:00+01:00").
 */
export function blockFormValues(b: Pick<VehicleBlock, 'from' | 'to' | 'reason' | 'note'>): { from: string; to: string; open: boolean; reason: BlockReason; note: string } {
  return { from: b.from.slice(0, 16), to: (b.to ?? b.from).slice(0, 16), open: b.to === null, reason: b.reason, note: b.note ?? '' };
}

function VehicleScreen({ id, action, arg }: { id: string; action?: string; arg?: string }) {
  const { t, lang } = useI18n();
  useEffect(() => {
    const plain = action ? vehiclePageHash(location.hash) : null;
    if (plain) history.replaceState(history.state, '', `${location.pathname}${location.search}${plain}`);
  }, [action]);
  const { demoNow } = useApi();
  const res = useRoute('GET /api/fleet/vehicles/:id', { params: { id } });
  const canWrite = useCanWrite('fleet');
  const [blocking, setBlocking] = useState<{ damageId?: string; block?: VehicleBlock } | null>(action === 'off' ? (arg ? { damageId: arg } : {}) : null);
  const [done, setDone] = useState<BlockDone | null>(null);
  const [editing, setEditing] = useState(action === 'edit');
  const [reporting, setReporting] = useState(action === 'damage');
  return (
    <Show res={res}>
      {(d) => (
        <>
            <ScreenHead
              id="A16"
              crumb={<Crumb items={[{ label: t('d.fl.title'), href: href('fleet', 'list') }, { label: d.vehicle.name }]} />}
              status={d.vehicle.status === 'retired' ? <span className="pd-pill">{t('d.fx.v.retired')}</span> : undefined}
              title={
                <span className="pd-row">
                  {d.shape ? <VehicleIcon shape={d.shape} size={30} /> : null}
                  {`${d.vehicle.name}${d.vehicle.plate ? ` · ${d.vehicle.plate}` : ''}`}
                  {d.electric ? <EvTag title={t('d.fs.ev')} /> : null}
                </span>
              }
              sub={[categoryLabel(d.category, lang), d.vehicle.seats ? t('d.fl.seats', { n: d.vehicle.seats }) : '', d.vehicle.rangeKm ? t('d.fl.range', { km: d.vehicle.rangeKm }) : '', `${d.carParkName}${d.vehicle.space ? `, ${d.vehicle.space}` : ''}`, d.vehicle.keys.box ? t('d.fl.keyBox', { box: d.vehicle.keys.box }) : ''].filter(Boolean).join(' · ')}
              actions={
                canWrite ? (
                <>
                  <button type="button" className="pd-btn" disabled={editing} onClick={() => setEditing(true)}>
                    {t('d.fx.v.edit')}
                  </button>
                  <button type="button" className="pd-btn pri" disabled={d.vehicle.status === 'retired'} onClick={() => setBlocking({})}>
                    {t('d.fl.takeOff')}
                  </button>
                </>
                ) : undefined
              }
            />
          {d.now ? (
            <div className="pd-card fs-vnow" data-testid="vehicle-now">
              <NowLine now={d.now} large />
              <NextBooking d={d} now={demoNow} />
            </div>
          ) : null}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(260px, 320px)', gap: 16, alignItems: 'start', marginTop: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
              {editing ? <VehicleForm vehicle={d.vehicle} onDone={() => setEditing(false)} /> : null}
              {done ? <BlockDoneBanner done={done} onClose={() => setDone(null)} /> : null}
              {blocking ? (
                <TakeOff
                  key={blocking.block?.id ?? blocking.damageId ?? 'new'}
                  d={d}
                  damageId={blocking.damageId}
                  block={blocking.block}
                  onDone={(r) => {
                    setBlocking(null);
                    setDone(r ?? null);
                  }}
                />
              ) : null}
              {/* Fleet screens: what needs the desk first (damage, due dates), then what is coming, then what happened. */}
              <Damage d={d} canWrite={canWrite} onBlock={(damageId) => setBlocking({ damageId })} onReport={() => setReporting(true)} />
              {reporting ? <ReportDamage d={d} onDone={() => setReporting(false)} /> : null}
              <Upcoming d={d} />
              <Blocks d={d} canWrite={canWrite} onEdit={(block) => setBlocking({ block })} />
              <LastTrips d={d} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Due d={d} />
              <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontWeight: 600 }}>{t('d.fl.last90')}</div>
                {d.use90 ? <UseBar u={d.use90} /> : null}
                <div>{t('d.fl.last90Line', { pct: d.last90.bookedPct, km: d.last90.km.toLocaleString('de-CH'), noShows: d.last90.noShows })}</div>
                <div className="pd-k">{t('d.fl.internalPrice', { chf: fmtChf(d.last90.costPerKmChf) })}</div>
              </section>
              <section className="pd-card">
                <div style={{ fontWeight: 600 }}>{t('d.fl.bookableBy')}</div>
                <div className="pd-k">{tr(t, d.bookableByText)}</div>
              </section>
            </div>
          </div>
        </>
      )}
    </Show>
  );
}

function Upcoming({ d }: { d: VehicleDetail }) {
  const { t, lang } = useI18n();
  return (
    <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
      <div style={{ padding: '10px 12px', fontWeight: 600 }}>{t('d.fl.upcoming')}</div>
      {d.upcoming.length ? (
        <table className="pd-table" style={{ width: '100%' }}>
          <tbody>
            {d.upcoming.map((b) => (
              <tr key={b.id}>
                <td>
                  {fmtSpan(b.from, b.to, lang)}
                </td>
                <td>
                  <a href={href('people', b.who.id)}>{whoText(b.who)}</a>
                  <div className="pd-k">{b.purpose ?? ''}</div>
                </td>
                <td>{t(`d.fl.status.${b.status}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="pd-k" style={{ padding: '0 12px 10px' }}>
          {t('d.fl.noUpcoming')}
        </p>
      )}
    </section>
  );
}

function Blocks({ d, canWrite, onEdit }: { d: VehicleDetail; canWrite: boolean; onEdit(b: VehicleBlock): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const [error, setError] = useState<string | null>(null);
  if (!d.blocks.length) return null;
  const end = async (b: VehicleBlock) => {
    setError(null);
    try {
      await client.call('DELETE /api/fleet/blocks/:id', { params: { id: b.id } });
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
      <div style={{ padding: '10px 12px', fontWeight: 600 }}>{t('d.fl.blocks')}</div>
      <table className="pd-table" style={{ width: '100%' }}>
        <tbody>
          {[...d.blocks].sort((a, b) => a.from.localeCompare(b.from)).map((b) => (
            <tr key={b.id}>
              <td>
                {b.to ? fmtSpan(b.from, b.to, lang) : `${when(b.from, lang)} – ${t('d.fl.untilNotice')}`}
              </td>
              <td>
                {t(`d.fl.reason.${b.reason}`)}
                {b.note ? <div className="pd-k">{b.note}</div> : null}
                {/* Marc (run 3): who entered the off-service period, and when. */}
                {d.blockFacts?.[b.id] ? <div className="pd-k">{t('d.r3f.blockBy', { name: d.blockFacts[b.id]!.byName, when: when(d.blockFacts[b.id]!.at, lang) })}</div> : null}
              </td>
              <td>{t(`d.fl.blockStatus.${b.status}`)}</td>
              <td>
                {canWrite && (b.status === 'applied' || b.status === 'draft') ? (
                  <div className="pd-row">
                    {b.status === 'draft' ? (
                      <button type="button" className="pd-btn pd-btn-s" onClick={() => onEdit(b)}>
                        {t('d.fl.editDraft')}
                      </button>
                    ) : null}
                    <button type="button" className="pd-btn pd-btn-s" onClick={() => void end(b)}>
                      {b.status === 'applied' ? t('d.fl.endNow') : t('d.fl.cancelBlock')}
                    </button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error ? (
        <p role="alert" className="pd-banner" style={{ margin: 8 }}>
          {error}
        </p>
      ) : null}
    </section>
  );
}

function LastTrips({ d }: { d: VehicleDetail }) {
  const { t, lang } = useI18n();
  if (!d.lastTrips.length) return null;
  return (
    <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
      <div style={{ padding: '10px 12px', fontWeight: 600 }}>{t('d.fl.lastTrips')}</div>
      <table className="pd-table" style={{ width: '100%' }}>
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>{t('d.fl.day')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.fl.who')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.fl.toCol')}</th>
            <th style={{ textAlign: 'right' }}>{t('d.fl.distance')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.fl.return')}</th>
          </tr>
        </thead>
        <tbody>
          {d.lastTrips.map((x) => (
            <tr key={x.bookingId}>
              {/* Y10: the trip's day and hours, not the day alone. */}
              <td style={{ whiteSpace: 'nowrap' }}>{x.from && x.to ? fmtSpan(x.from, x.to, lang) : fmtDate(x.day, lang)}</td>
              <td>{whoText(x.who)}</td>
              <td>{x.toLabel ?? '–'}</td>
              <td style={{ textAlign: 'right' }}>{x.km !== undefined ? `${x.km} km` : '–'}</td>
              <td>
                {x.damage ? <span className="pd-pill">{x.damage}</span> : x.damageAfter?.length ? null : <span className="pd-k">{t('d.fl.noDamage')}</span>}
                {/* Marc (run 3): damage the desk logged after this trip, before the next one. */}
                {x.damageAfter?.map((a) => (
                  <div key={a.id} className="pd-pill pd-pill-warn">
                    {t('d.r3f.damageAfter', { what: a.description, when: when(a.at, lang) })}
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Due({ d }: { d: VehicleDetail }) {
  const { t, lang } = useI18n();
  const soon = (on?: string) => !!on && on <= new Date(Date.parse(formatToday()) + 45 * 864e5).toISOString().slice(0, 10);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>{t('d.fl.dueCol')}</div>
      {d.due.length ? (
        d.due.map((x) => (
          <div key={x.kind} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span>{t(`d.fl.due.${x.kind}`)}</span>
            <span className={soon(x.on) ? 'pd-pill pd-pill-warn' : 'pd-k'}>
              {x.on ? fmtDate(x.on, lang) : ''}
              {x.inKm !== undefined ? ` ${x.inKm < 0 ? t('d.fl.overKm', { km: (-x.inKm).toLocaleString('de-CH') }) : t('d.fl.inKm', { km: x.inKm.toLocaleString('de-CH') })}` : ''}
            </span>
          </div>
        ))
      ) : (
        <span className="pd-k">–</span>
      )}
      {d.vehicle.tyres ? <div className="pd-k">{t(`d.fl.tyres.${d.vehicle.tyres}`)}</div> : null}
    </section>
  );
}

function DamageFacts({ facts, damageId, vehicleId }: { facts: NonNullable<VehicleDetail['damageFacts']>[string] | undefined; damageId: string; vehicleId: string }) {
  const { t, lang } = useI18n();
  if (!facts) return <div className="pd-k">{t('d.r5.byDesk')}</div>;
  const b = facts.booking;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="damage-facts">
      <div className="pd-k">
        {/* Marc (run 3): the reporter with their number and site; the desk user who entered it, by name. */}
        {facts.who ? t('d.r5.reportedBy', { name: whoText(facts.who) }) : facts.enteredBy ? t('d.r3f.enteredBy', { name: facts.enteredBy }) : t('d.r5.byDesk')}
        {b ? ` · ${t('d.r5.onBooking', { when: fmtSpan(b.from, b.to, lang) })}` : ''}
        {b && b.vehicleId !== vehicleId ? ` · ${t('d.r5.bookingMoved')}` : ''}
        {facts.closedBy ? ` · ${t('d.r3f.closedBy', { name: facts.closedBy })}` : ''}
      </div>
      {facts.corrections?.map((c) => (
        <div key={c.at} className="pd-k">
          {t('d.r3f.correctedBy', { name: c.byName, when: when(c.at, lang), was: c.description })}
        </div>
      ))}
      {facts.photoUrls.length ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {facts.photoUrls.map((u) => (
            <DamagePhoto key={u} url={u} context={`Damage ${damageId}`} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DamagePhoto({ url, context }: { url: string; context: string }) {
  const { t } = useI18n();
  const f = useFile(url, context);
  if (f.state === 'ok') return f.type.startsWith('image/') ? <a href={f.url} target="_blank" rel="noreferrer"><img src={f.url} alt={t('d.r5.photo')} style={{ maxWidth: 160, maxHeight: 120, borderRadius: 4, border: '1px solid var(--border)' }} /></a> : <a href={f.url} target="_blank" rel="noreferrer">{t('d.r5.photo')}</a>;
  if (f.state === 'error') return <span className="pd-k">{t('d.r5.photoMissing')}</span>;
  return <span className="pd-k">{t('d.r5.photo')}…</span>;
}

function Damage({ d, canWrite, onBlock, onReport }: { d: VehicleDetail; canWrite: boolean; onBlock(damageId: string): void; onReport(): void }) {
  const { t, lang } = useI18n();
  const { client, refresh, demoNow } = useApi();
  const [error, setError] = useState<string | null>(null);
  const [fixing, setFixing] = useState<{ id: string; description: string; severity: DamageReport['severity'] } | null>(null);
  const run = async (f: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await f();
      refresh();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  return (
    <section className="pd-card pd-stack" aria-label={t('d.fl.damage')}>
      <CardHead title={t('d.fl.damage')}>
        {canWrite ? (
          <button type="button" className="pd-btn pd-btn-s" onClick={onReport}>
            {t('d.lay.reportDamage')}
          </button>
        ) : null}
      </CardHead>
      {d.damage.length === 0 ? <span className="pd-k">{t('d.fl.noDamageYet')}</span> : null}
      {d.damage.map((x) => (
        <div key={x.id} className="pd-stack fs-damage-row">
          <div>
            {x.description} {x.severity === 'blocks' ? <span className="pd-pill">{t('d.fl.blocksCar')}</span> : null}
          </div>
          <div className="pd-k">
            {fmtDate(x.at.slice(0, 10), lang)} · {t(`d.fl.damageStatus.${x.status}`)}
            {x.blockId ? ` · ${blockLabel(d, x.blockId, demoNow ? Date.parse(demoNow) : Date.now(), t)}` : ''}
          </div>
          {/* R5 (N-06): who reported it, on which booking, and the photos sent. */}
          <DamageFacts facts={d.damageFacts?.[x.id]} damageId={x.id} vehicleId={d.vehicle.id} />
          {canWrite && x.status === 'open' ? (
            <div className="pd-row">
              <button type="button" className="pd-btn pd-btn-s" onClick={() => void run(() => client.call('POST /api/fleet/damage/:id/decide', { params: { id: x.id }, body: { action: 'noted' } }))}>
                {t('d.fl.noted')}
              </button>
              <button type="button" className="pd-btn pd-btn-s" onClick={() => void run(() => client.call('POST /api/fleet/damage/:id/decide', { params: { id: x.id }, body: { action: 'repaired' } }))}>
                {t('d.fl.repaired')}
              </button>
              {!x.blockId ? (
                <button type="button" className="pd-btn pd-btn-s" onClick={() => onBlock(x.id)}>
                  {t('d.fl.takeOff')}
                </button>
              ) : null}
              <button type="button" className="pd-btn pd-btn-s" onClick={() => setFixing(fixing?.id === x.id ? null : { id: x.id, description: x.description, severity: x.severity })}>
                {t('d.r3f.correct')}
              </button>
            </div>
          ) : null}
          {/* Run 4 (Marc, Claire): a report closed by mistake ("Noted, keep driving") can be opened again. */}
          {canWrite && x.status !== 'open' ? (
            <div className="pd-row">
              <button type="button" className="pd-btn pd-btn-s" onClick={() => void run(() => client.call('POST /api/fleet/damage/:id/decide', { params: { id: x.id }, body: { action: 'reopen' } }))}>
                {t('d.r4.reopen')}
              </button>
            </div>
          ) : null}
          {/* Marc (run 2): an open report is corrected (text, severity); the old text stays on the record. */}
          {fixing?.id === x.id ? (
            <form
              className="pd-row"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => client.call('PUT /api/fleet/damage/:id', { params: { id: x.id }, body: { description: fixing.description, severity: fixing.severity } })).then((ok) => ok && setFixing(null));
              }}
            >
              <input className="dk-input" required aria-label={t('d.lay.what')} value={fixing.description} onChange={(e) => setFixing({ ...fixing, description: e.target.value })} />
              <select className="pd-select" aria-label={t('d.fl.severity')} value={fixing.severity} onChange={(e) => setFixing({ ...fixing, severity: e.target.value as DamageReport['severity'] })}>
                <option value="minor">{t('d.fl.severity.minor')}</option>
                <option value="blocks">{t('d.fl.severity.blocks')}</option>
              </select>
              <button type="submit" className="pd-btn pd-btn-s pri" disabled={!fixing.description.trim()}>
                {t('d.r3f.save')}
              </button>
            </form>
          ) : null}
        </div>
      ))}
      {error ? (
        <p role="alert" className="pd-banner">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** Layout round 2 (M1): damage the desk saw, reported from a side panel. */
function ReportDamage({ d, onDone }: { d: VehicleDetail; onDone(): void }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const [text, setText] = useState('');
  const [severity, setSeverity] = useState<DamageReport['severity']>('minor');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await client.call('POST /api/fleet/vehicles/:id/damage', { params: { id: d.vehicle.id }, body: { description: text, severity } });
      refresh();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={t('d.lay.reportDamage')}
      sub={d.vehicle.name}
      onClose={onDone}
      testId="report-damage"
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
          <button type="submit" form="report-damage-form" className="pd-btn pri" disabled={busy || !text.trim()}>
            {t('d.fl.report')}
          </button>
        </FormActions>
      }
    >
      <form
        id="report-damage-form"
        className="pd-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="dk-field">
          <span className="pd-k">{t('d.lay.what')}</span>
          <input id="vehicle-damage-new" className="dk-input" required value={text} aria-label={t('d.fl.newDamage')} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.severity')}</span>
          <select className="pd-select" value={severity} onChange={(e) => setSeverity(e.target.value as DamageReport['severity'])}>
            <option value="minor">{t('d.fl.severity.minor')}</option>
            <option value="blocks">{t('d.fl.severity.blocks')}</option>
          </select>
        </label>
      </form>
    </Panel>
  );
}

/** Take off service: dates, reason, note; Check shows the clashing bookings and where each goes. */
/** What applying (or saving) a block did, said back to the desk after the form closes. */
interface BlockDone {
  applied: boolean;
  moved: { name: string; to: string }[];
  cancelled: string[];
}

function BlockDoneBanner({ done, onClose }: { done: BlockDone; onClose(): void }) {
  const { t } = useI18n();
  return (
    <div role="status" className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 4, borderLeft: '4px solid var(--ok, #15803D)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <strong>{done.applied ? t('d.fx.blockApplied') : t('d.fx.blockDraft')}</strong>
        <button type="button" className="pd-btn" onClick={onClose}>
          {t('d.fl.close')}
        </button>
      </div>
      {done.moved.map((m) => (
        <span key={`m-${m.name}-${m.to}`}>{t(done.applied ? 'd.fx.movedTold' : 'd.fx.willMove', { name: m.name, to: m.to })}</span>
      ))}
      {done.cancelled.map((n) => (
        <span key={`c-${n}`}>{t(done.applied ? 'd.fx.cancelledTold' : 'd.fx.willCancel', { name: n })}</span>
      ))}
      {!done.moved.length && !done.cancelled.length ? <span className="pd-k">{t('d.fl.noClash')}</span> : null}
    </div>
  );
}

function TakeOff({ d, damageId, block, onDone }: { d: VehicleDetail; damageId?: string; block?: VehicleBlock; onDone(r?: BlockDone): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const company = useCompany();
  const tz = company ? companyConfigOf(company.company).timezone : 'Europe/Zurich';
  const today = formatToday();
  const draft = block ? blockFormValues(block) : null;
  const [from, setFrom] = useState(draft?.from ?? `${today}T07:00`);
  const [to, setTo] = useState(draft?.to ?? `${today}T19:00`);
  const [open, setOpen] = useState(draft?.open ?? false);
  const [reason, setReason] = useState<BlockReason>(draft?.reason ?? (damageId ? 'damage' : 'service'));
  const [note, setNote] = useState(draft?.note ?? (damageId ? (d.damage.find((x) => x.id === damageId)?.description ?? '') : ''));
  const [impact, setImpact] = useState<BlockImpact | null>(null);
  const [fixes, setFixes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const iso = (v: string) => localAt(v.slice(0, 10), v.slice(11, 16), tz);
  const body = () => ({ vehicleId: d.vehicle.id, from: iso(from), to: open ? null : iso(to), reason, ...(note.trim() ? { note: note.trim() } : {}) });
  const go = async (f: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const check = () =>
    go(async () => {
      setImpact(await client.call('POST /api/fleet/blocks/impact', { body: body(), ...(block ? { query: { id: block.id } } : {}) }));
      setFixes({});
    });
  const chosen = (): BlockFix[] | undefined =>
    impact && Object.keys(fixes).length
      ? impact.clashes.map((c) => {
          const v = fixes[c.booking.id];
          if (v === undefined) return c.proposed;
          return v === 'cancel' ? { bookingId: c.booking.id, action: 'cancel' as const } : { bookingId: c.booking.id, action: 'move' as const, toVehicleId: v };
        })
      : undefined;
  const save = (apply: boolean) =>
    go(async () => {
      const f = chosen();
      const b = { ...body(), apply, ...(f ? { fixes: f } : {}) };
      if (block) await client.call('PUT /api/fleet/blocks/:id', { params: { id: block.id }, body: b });
      else if (damageId) await client.call('POST /api/fleet/damage/:id/decide', { params: { id: damageId }, body: { action: 'block', block: b } });
      else await client.call('POST /api/fleet/blocks', { body: b });
      const plan = f ?? impact?.clashes.map((c) => c.proposed) ?? [];
      const done: BlockDone = { applied: apply, moved: [], cancelled: [] };
      for (const c of impact?.clashes ?? []) {
        const x = plan.find((p) => p.bookingId === c.booking.id);
        if (x?.action === 'move') done.moved.push({ name: c.who.name, to: c.moveTo.find((m) => m.vehicleId === x.toVehicleId)?.name ?? x.toVehicleId ?? '' });
        else if (x) done.cancelled.push(c.who.name);
      }
      refresh();
      onDone(done);
    });
  const n = impact?.clashes.length ?? 0;
  return (
    <Panel
      title={t('d.fl.takeOff')}
      sub={d.vehicle.name}
      onClose={() => onDone()}
      testId="take-off"
      footer={
        <FormActions
          onCancel={() => onDone()}
          cancelLabel={t('d.p2.cancel')}
          note={error ? <span className="pd-error">{error}</span> : t('d.fl.eachTold')}
          danger={
            impact ? (
              <button type="button" className="pd-linkbtn" disabled={busy} onClick={() => void save(false)}>
                {t('d.fl.saveDraft')}
              </button>
            ) : null
          }
        >
          {impact ? (
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void save(true)}>
              {n ? t('d.fl.applyMove', { n }) : t('d.fl.apply')}
            </button>
          ) : (
            <button type="submit" form="take-off-form" className="pd-btn pri" disabled={busy}>
              {t('d.fl.check')}
            </button>
          )}
        </FormActions>
      }
    >
      <form
        id="take-off-form"
        className="pd-stack"
        aria-label={t('d.fl.takeOff')}
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.from')}</span>
          <DateTimeField className="dk-input" required value={from} onChange={(e) => (setFrom(e.target.value), setImpact(null))} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.backOn')}</span>
          <DateTimeField className="dk-input" disabled={open} required={!open} value={to} min={from} onChange={(e) => (setTo(e.target.value), setImpact(null))} />
        </label>
        <label className="pd-row pd-check">
          <input type="checkbox" checked={open} onChange={(e) => (setOpen(e.target.checked), setImpact(null))} />
          <span className="pd-k">{t('d.fl.untilNotice')}</span>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.reason')}</span>
          <select className="pd-select" value={reason} onChange={(e) => setReason(e.target.value as BlockReason)}>
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`d.fl.reason.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.fl.note')}</span>
          <input className="dk-input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {impact ? (
          <>
            <div className="pd-strong">{n ? t('d.fl.clashes', { n }) : t('d.fl.noClash')}</div>
            {n ? (
              <div className="pd-tablebox">
                <table className="pd-table">
                  <thead>
                    <tr>
                      <th>{t('d.fl.when')}</th>
                      <th>{t('d.fl.who')}</th>
                      <th>{t('d.fl.moveTo')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {impact.clashes.map((c) => {
                      const value = fixes[c.booking.id] ?? (c.proposed.action === 'move' ? c.proposed.toVehicleId! : 'cancel');
                      const picked = c.moveTo.find((m) => m.vehicleId === value);
                      return (
                        <tr key={c.booking.id}>
                          <td>{fmtSpan(c.booking.from, c.booking.to, lang)}</td>
                          <td>
                            {whoText(c.who)}
                            {c.toLabel ? <div className="pd-k">{c.toLabel}</div> : null}
                          </td>
                          <td>
                            <select className="pd-select" aria-label={t('d.fl.moveToFor', { name: c.who.name })} value={value} onChange={(e) => setFixes((x) => ({ ...x, [c.booking.id]: e.target.value }))}>
                              {c.moveTo.map((m) => (
                                <option key={m.vehicleId} value={m.vehicleId}>
                                  {m.sameSite ? m.name : t('d.r3f.optOtherSite', { name: m.name, site: m.siteName })}
                                </option>
                              ))}
                              <option value="cancel">{t('d.fl.cancelAndTell')}</option>
                            </select>
                            {/* Marc (run 3): a replacement at the other site is said plainly, not only in brackets. */}
                            {picked && !picked.sameSite ? (
                              <div role="alert" className="pd-pill pd-pill-warn">
                                {t('d.r3f.otherSite', { site: picked.siteName })}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        ) : null}
      </form>
    </Panel>
  );
}

/** "off service now" while its applied block runs, "off service planned" before, nothing once back. */
function blockLabel(d: VehicleDetail, blockId: string, now: number, t: (k: string) => string): string {
  const b = d.blocks.find((x) => x.id === blockId);
  if (!b) return t('d.fl.hasBlock');
  if (b.status === 'ended') return t('d.fx.blockEnded');
  if (b.status === 'cancelled') return t('d.fx.blockCancelled');
  if (b.status === 'applied' && b.to !== null && Date.parse(b.to) <= now) return t('d.fx.blockEnded');
  if (b.status === 'applied' && Date.parse(b.from) <= now) return t('d.fx.offNow');
  return t('d.fl.hasBlock');
}

/** Fleet screens: the next booking that has not started, beside the Now line. */
function NextBooking({ d, now }: { d: VehicleDetail; now: string | null | undefined }) {
  const { t, lang } = useI18n();
  const at = Date.parse(now ?? new Date().toISOString());
  const n = d.upcoming.find((b) => b.status === 'confirmed' && Date.parse(b.from) > at);
  return n ? <span className="pd-k">{`${t('d.fs.col.next')}: ${whenShort(n.from, lang)} · ${whoText(n.who)}`}</span> : null;
}
