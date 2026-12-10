/**
 * P8, A14 reception (M9): plate lookup, today's gate list (visitors included) and incidents for the
 * car parks the user works for. Shows the minimum of each person: name, department, internal phone,
 * why the car may park today and the space. Never commute, address, payroll or history.
 */
import { useState } from 'react';
import type { PlateLookup, ReceptionRow } from '@pareto/parking/contract';
import type { Incident } from '@pareto/parking/types';
import { ScreenHead, Show, Tabs, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany } from '../lib/data.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { useCanWrite } from '../lib/roles.js';

const FILTERS = ['all', 'visitor', 'booking', 'added'] as const;
type Filter = (typeof FILTERS)[number];
const KINDS: Incident['kind'][] = ['blocking', 'noRight', 'damage', 'other'];

/** Pure: rows a filter keeps, and a typed plate or name narrows. */
export function filterRows(rows: ReceptionRow[], f: Filter, q: string): ReceptionRow[] {
  const key = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const text = q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (f === 'all' || r.why === f) &&
      (!text ||
        (r.plate &&
          key &&
          r.plate
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
            .includes(key)) ||
        r.name.toLowerCase().includes(text) ||
        (r.hostName ?? '').toLowerCase().includes(text)),
  );
}

export function Reception() {
  const { t, lang } = useI18n();
  const me = useRoute('GET /api/me', {});
  const company = useCompany();
  const clock = useRoute('GET /api/demo/clock', {});
  const mine = me.state === 'ok' && me.data.kind === 'desk' ? me.data.user.carParkIds : undefined;
  const parks = (company?.carParks ?? []).filter((c) => !mine?.length || mine.includes(c.id));
  const [picked, setPicked] = useState<string>('');
  // N3: one search box: typing narrows today's list, Find looks the plate up everywhere.
  const [plate, setPlate] = useState('');
  const carParkId = picked || parks[0]?.id || '';
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : undefined;
  const parkName = (id?: string) => company?.carParks.find((c) => c.id === id)?.name ?? id ?? '';
  if (!carParkId) return <ScreenHead id="A14" title={t('d.p8.title')} />;
  return (
    <>
      <ScreenHead
        id="A14"
        title={t('d.p8.title')}
        sub={t('d.p8.sub', {
          carPark: parkName(carParkId),
          date: today ? fmtDate(today, lang) : '',
        })}
      />
      {parks.length > 1 ? (
        <label className="pd-k" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {t('d.p8.carPark')}
          <select className="pd-select" value={carParkId} onChange={(e) => setPicked(e.target.value)}>
            {parks.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <PlateSearch carParkId={carParkId} parkName={parkName} plate={plate} setPlate={setPlate} />
      <TodayList carParkId={carParkId} q={plate} />
      <Incidents carParkId={carParkId} />
      <p className="pd-k" style={{ fontSize: 12 }}>
        {t('d.p8.privacy')}
      </p>
    </>
  );
}

function PlateSearch({ carParkId, parkName, plate, setPlate }: { carParkId: string; parkName: (id?: string) => string; plate: string; setPlate(v: string): void }) {
  const { t } = useI18n();
  const { client } = useApi();
  const [hit, setHit] = useState<PlateLookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const look = async () => {
    if (!plate.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      setHit(
        await client.call('GET /api/reception/plate', {
          query: { plate: plate.trim() },
        }),
      );
      setLogging(false);
    } catch (e) {
      setErr(t('c.error', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };
  const f = hit?.found;
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="plate-lookup">
      <form
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void look();
        }}
      >
        <label htmlFor="p8-plate" style={{ fontWeight: 600 }}>
          {t('d.p8.plate')}
        </label>
        <input id="p8-plate" className="dk-input" style={{ minWidth: 200, fontSize: 16, letterSpacing: 1 }} value={plate} placeholder={t('d.b4.reception.ph')} autoComplete="off" onChange={(e) => setPlate(e.target.value)} />
        <button type="submit" className="pd-btn pri" disabled={busy || !plate.trim()} title={!plate.trim() ? t('d.p8.typePlate') : undefined}>
          {t('d.p8.find')}
        </button>
        {err ? <span className="pd-error">{err}</span> : null}
      </form>
      {hit ? (
        f ? (
          <div
            style={{
              display: 'flex',
              gap: 12,
              alignItems: 'flex-start',
              flexWrap: 'wrap',
            }}
            data-testid="plate-result"
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                minWidth: 260,
              }}
            >
              <span>
                <b>{f.name}</b> · {f.hostName ? t('d.p8.guestOf', { name: f.hostName }) : f.department}
              </span>
              <span
                className="pd-pill"
                style={{
                  alignSelf: 'flex-start',
                  ...(f.allowedToday
                    ? {
                        background: 'var(--success-tint)',
                        color: 'var(--success)',
                      }
                    : {
                        background: 'var(--signal-tint)',
                        color: 'var(--signal)',
                      }),
                }}
              >
                {f.allowedToday ? t('d.p8.allowed') : t('d.p8.notAllowed')}
              </span>
              <span className="pd-k">{f.allowedToday ? `${t(`d.p8.why.${f.why}`)} · ${f.space ? t('d.p8.space', { space: f.space }) : t('d.p8.anySpace')} · ${parkName(f.carParkId)}` : t('d.p8.noRight')}</span>
              {f.internalPhone ? <span>{t('d.p8.phone', { phone: f.internalPhone })}</span> : <span className="pd-k">{t('d.p8.noPhone')}</span>}
            </div>
            <button type="button" className="pd-btn" onClick={() => setLogging((x) => !x)} aria-expanded={logging}>
              {t('d.p8.logIncident')}
            </button>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              gap: 12,
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
            data-testid="plate-result"
          >
            <span>{t('d.p8.unknown', { plate: hit.plate })}</span>
            <button type="button" className="pd-btn" onClick={() => setLogging((x) => !x)} aria-expanded={logging}>
              {t('d.p8.logIncident')}
            </button>
          </div>
        )
      ) : null}
      {logging && hit ? <IncidentForm carParkId={carParkId} plate={hit.plate} onDone={() => setLogging(false)} /> : null}
    </section>
  );
}

function IncidentForm({ carParkId, plate: first, onDone }: { carParkId: string; plate?: string; onDone(): void }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy, error } = useAction();
  const [plate, setPlate] = useState(first ?? '');
  const [kind, setKind] = useState<Incident['kind']>('blocking');
  const [text, setText] = useState('');
  const why = !canWrite ? t('d.p8.cannotLog') : !plate.trim() ? t('d.p8.typePlate') : !text.trim() ? t('d.p8.sayWhat') : undefined;
  return (
    <form
      className="pd-card"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        background: 'var(--surface-2, var(--surface))',
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (why) return;
        const r = await run('POST /api/reception/incidents', {
          body: { carParkId, plate: plate.trim(), kind, text: text.trim() },
        });
        if (r) onDone();
      }}
      data-testid="incident-form"
    >
      <b>{t('d.p8.newIncident')}</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.p8.plate')}
          <input className="dk-input" value={plate} onChange={(e) => setPlate(e.target.value)} disabled={!canWrite} />
        </label>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.p8.kind')}
          <select className="pd-select" value={kind} onChange={(e) => setKind(e.target.value as Incident['kind'])} disabled={!canWrite}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`d.p8.kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {t('d.p8.what')}
        <textarea className="dk-input" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} disabled={!canWrite} placeholder={t('d.p8.whatPh')} />
      </label>
      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="submit" className="pd-btn pri" disabled={busy || !!why} title={why}>
          {t('d.p8.save')}
        </button>
        <button type="button" className="pd-btn" onClick={onDone}>
          {t('d.p8.cancel')}
        </button>
        {why && !canWrite ? <span className="pd-k">{why}</span> : null}
        {error ? <span className="pd-error">{error}</span> : null}
      </span>
      <span className="pd-k" style={{ fontSize: 12 }}>
        {t('d.p8.incidentHint')}
      </span>
    </form>
  );
}

function TodayList({ carParkId, q }: { carParkId: string; q: string }) {
  const { t } = useI18n();
  const users = useRoute('GET /api/desk-users', {});
  const deskName = (id: string) => (users.state === 'ok' ? users.data.find((u) => u.id === id)?.name : undefined) ?? id;
  const res = useRoute('GET /api/reception/today', { query: { carParkId } });
  const [f, setF] = useState<Filter>('all');
  return (
    <Show res={res}>
      {(l) => {
        const rows = filterRows(l.rows, f, q);
        const n = {
          all: l.counts.all,
          visitor: l.counts.visitors,
          booking: l.counts.bookings,
          added: l.counts.added ?? 0,
        };
        return (
          <section className="pd-card" style={{ padding: 0 }} data-testid="reception-today">
            <div
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'center',
                flexWrap: 'wrap',
                padding: '12px 16px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: 16 }}>{t('d.b4.reception.today')}</h2>
              <Tabs size="s" label={t('d.p8.filter')} value={f} onChange={(x) => setF(x as Filter)} items={FILTERS.filter((x) => x !== 'added' || n.added > 0).map((x) => ({ id: x, label: t(`d.p8.f.${x}`, { n: n[x] }) }))} />
              <AddAccess carParkId={carParkId} />
            </div>
            {rows.length === 0 ? (
              <p className="pd-k" style={{ padding: '0 16px 16px' }}>
                {t('d.p8.none')}
              </p>
            ) : (
              <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                <table className="pd-table">
                  <thead
                    style={{
                      position: 'sticky',
                      top: 0,
                      background: 'var(--surface)',
                    }}
                  >
                    <tr>
                      <th>{t('d.p8.col.plate')}</th>
                      <th>{t('d.p8.col.name')}</th>
                      <th>{t('d.p8.col.why')}</th>
                      <th>{t('d.p8.col.space')}</th>
                      <th className="pd-col-actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={`${r.plate ?? ''}-${r.name}-${i}`}>
                        <td
                          style={{
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {r.plate ?? <span className="pd-k">{t('d.p8.noPlate')}</span>}
                        </td>
                        <td>
                          {r.name}
                          {r.hostName ? <span className="pd-k"> · {t('d.p8.guestOf', { name: r.hostName })}</span> : null}
                        </td>
                        <td>
                          {t(`d.p8.why.${r.why}`)}
                          {r.addedBy ? <span className="pd-k"> · {t('d.b4.access.by', { name: deskName(r.addedBy) })}</span> : null}
                          {r.why === 'visitor' && r.from && r.to ? <span className="pd-k"> · {t('d.p8.hours', { from: r.from, to: r.to })}</span> : null}
                        </td>
                        <td>{r.space ?? <span className="pd-k">{t('d.p8.anySpaceShort')}</span>}</td>
                        <td className="pd-col-actions">{r.accessId ? <RemoveAccess id={r.accessId} /> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      }}
    </Show>
  );
}

function Incidents({ carParkId }: { carParkId: string }) {
  const { t, lang } = useI18n();
  const clock = useRoute('GET /api/demo/clock', {});
  const date = clock.state === 'ok' ? clock.data.now.slice(0, 10) : undefined;
  const res = useRoute('GET /api/reception/incidents', {
    query: { carParkId, ...(date ? { date } : {}) },
  });
  const [adding, setAdding] = useState(false);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="reception-incidents">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>{t('d.p8.incidents')}</h2>
        <button type="button" className="pd-btn dk-small" style={{ marginLeft: 'auto' }} onClick={() => setAdding((x) => !x)} aria-expanded={adding}>
          {t('d.p8.logIncident')}
        </button>
      </div>
      {adding ? <IncidentForm carParkId={carParkId} onDone={() => setAdding(false)} /> : null}
      <Show res={res}>
        {(list) =>
          list.length === 0 ? (
            <span className="pd-k">{t('d.p8.noIncidents')}</span>
          ) : (
            <ul
              style={{
                margin: 0,
                paddingLeft: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {list.map((i) => (
                <li key={i.id}>
                  <b>{i.plate}</b> · {t(`d.p8.kind.${i.kind}`)} · <span className="pd-k">{fmtDateTime(i.at, lang)}</span>
                  <div>{i.text}</div>
                </li>
              ))}
            </ul>
          )
        }
      </Show>
    </section>
  );
}

/**
 * Cyprien 10 Dec: reception lets a plate in for today (a visitor with no booking, an employee in
 * another car). It joins today's list and the plate lookup, with who added it.
 */
function AddAccess({ carParkId }: { carParkId: string }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy, error } = useAction();
  const [open, setOpen] = useState(false);
  const [plate, setPlate] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  if (!canWrite) return null;
  if (!open)
    return (
      <button type="button" className="pd-btn dk-small" style={{ marginLeft: 'auto' }} onClick={() => setOpen(true)}>
        {t('d.b4.access.add')}
      </button>
    );
  return (
    <form
      style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}
      aria-label={t('d.b4.access.add')}
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await run('POST /api/reception/access', { body: { carParkId, plate, name, ...(note.trim() ? { note } : {}) } });
        if (r) {
          setPlate('');
          setName('');
          setNote('');
          setOpen(false);
        }
      }}
    >
      <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {t('d.p8.plate')}
        <input className="dk-input" required value={plate} placeholder="VD 123 456" onChange={(e) => setPlate(e.target.value)} />
      </label>
      <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {t('d.b4.access.name')}
        <input className="dk-input" required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 200px' }}>
        {t('d.b4.access.note')}
        <input className="dk-input" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="submit" className="pd-btn pri" disabled={busy || !plate.trim() || !name.trim()}>
        {t('d.b4.access.save')}
      </button>
      <button type="button" className="pd-btn" onClick={() => setOpen(false)}>
        {t('d.p8.cancel')}
      </button>
      {error ? <span className="pd-error">{error}</span> : null}
    </form>
  );
}

function RemoveAccess({ id }: { id: string }) {
  const { t } = useI18n();
  const canWrite = useCanWrite('reception');
  const { run, busy } = useAction();
  if (!canWrite) return null;
  return (
    <button type="button" className="pd-btn pd-btn-s" disabled={busy} onClick={() => void run('DELETE /api/reception/access/:id', { params: { id } })}>
      {t('d.b4.access.remove')}
    </button>
  );
}
