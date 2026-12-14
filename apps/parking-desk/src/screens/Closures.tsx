/**
 * P6 (M7): closures with dates on a car park card in Parking setup (A4). The desk says what
 * closes and when, sees the capacity those days and who is hit with a proposed fix (a move, or
 * the company's compensation), may change a fix, then saves a draft or applies it and tells the
 * people hit. The rules are the engine's (`closureImpact`), the same in mock mode.
 */
import { useState } from 'react';
import type { CarPark, Closure, ClosureFix, SpaceFeature } from '@pareto/parking';
import type { ClosureBody, ClosureImpact, CompanySetup } from '@pareto/parking/contract';
import { Notice, Show, useApi, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import { errorText } from '../lib/errors.js';
import { closureCompensationOf, companyConfigOf, fmtChf, formatToday } from '@pareto/parking';
import { fmtDate } from '../lib/format.js';

type Draft = { from: string; to: string; poolId: string; spaces: number; ev: number; accessible: number; reason: string };

const blank = (today: string): Draft => ({ from: today, to: today, poolId: '', spaces: 1, ev: 0, accessible: 0, reason: '' });

/** The closures of one car park, and the form to add or change one. */
export function ClosuresPanel({ c, park, readOnly, adding, onAdding }: { c: CompanySetup; park: CarPark; readOnly: boolean; adding: boolean; onAdding(v: boolean): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const res = useRoute('GET /api/closures', { query: { carParkId: park.id } });
  // N4a: "Close spaces…" sits in the car park's head (beside Edit); a new closure opens here.
  const [picked, setOpen] = useState<Closure | null>(null);
  const open: Closure | 'new' | null = adding ? 'new' : picked;
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancel = async (x: Closure) => {
    setError(null);
    try {
      await client.call('DELETE /api/closures/:id', { params: { id: x.id } });
      setNote(t('d.cl.cancelled'));
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  // No closure and none being written: nothing to show (it said "No closure planned" on every car park).
  const live = res.state === 'ok' ? res.data.filter((x) => x.status !== 'cancelled' || x.to === null || (x.to ?? '') >= formatToday()) : [];
  if (!open && !note && !error && live.length === 0) return null;
  return (
    <div className="dk-closures" onClick={(e) => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
      <h3 style={{ margin: 0, fontSize: 13 }}>{t('d.cl.title')}</h3>
      {note ? <p className="dk-note dk-ok" role="status">{note}</p> : null}
      {error ? <p className="pd-error" role="alert">{error}</p> : null}
      <Show res={res}>
        {(list) =>
          list.length === 0 ? null : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {list.map((x) => (
                <li key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', opacity: x.status === 'cancelled' ? 0.6 : 1 }}>
                  <span className={`pd-pill${x.status === 'applied' ? ' s' : ''}`}>{t(`d.cl.status.${x.status}`)}</span>
                  <b>{x.to ? t('d.cl.dates', { from: fmtDate(x.from, lang), to: fmtDate(x.to, lang) }) : t('d.cl.fromOn', { from: fmtDate(x.from, lang) })}</b>
                  <span>{t('d.cl.spacesN', { n: x.spaces })}</span>
                  <span className="pd-k">{x.reason[lang] ?? x.reason.fr}</span>
                  {x.status === 'applied' ? <span className="pd-k">{t('d.cl.fixesN', { n: new Set((x.fixes ?? []).map((f) => f.grantId ?? f.bookingId)).size })}</span> : null}
                  {readOnly || x.status === 'cancelled' ? null : (
                    <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                      <button type="button" className="pd-linkbtn" onClick={() => { onAdding(false); setOpen(x); setNote(null); }}>
                        {t('d.cl.open')}
                      </button>
                      <button type="button" className="pd-linkbtn" onClick={() => void cancel(x)}>
                        {t('d.cl.cancel')}
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Show>
      {open ? (
        <ClosureForm
          key={open === 'new' ? 'new' : open.id}
          c={c}
          park={park}
          closure={open === 'new' ? undefined : open}
          onDone={(msg) => {
            setOpen(null);
            onAdding(false);
            if (msg) setNote(msg);
          }}
        />
      ) : null}
    </div>
  );
}

const draftOf = (x: Closure, lang: string): Draft => ({
  from: x.from,
  to: x.to ?? '',
  poolId: x.poolIds?.[0] ?? '',
  spaces: x.spaces,
  ev: x.features?.find((f) => f.feature === 'ev')?.spaces ?? 0,
  accessible: x.features?.find((f) => f.feature === 'accessible')?.spaces ?? 0,
  reason: x.reason[lang as 'fr'] ?? x.reason.fr,
});

type FixChoice = 'proposed' | 'compensate' | 'cancel' | 'none';

function ClosureForm({ c, park, closure, onDone }: { c: CompanySetup; park: CarPark; closure?: Closure; onDone(msg?: string): void }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const today = formatToday();
  const [d, setD] = useState<Draft>(() => (closure ? draftOf(closure, lang) : blank(today)));
  const [impact, setImpact] = useState<ClosureImpact | null>(null);
  const [choice, setChoice] = useState<Record<string, FixChoice>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pools = c.pools.filter((p) => p.carParkId === park.id);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    setImpact(null);
  };
  const body = (): ClosureBody => {
    const features: { feature: SpaceFeature; spaces: number }[] = [];
    if (d.ev > 0) features.push({ feature: 'ev', spaces: d.ev });
    if (d.accessible > 0) features.push({ feature: 'accessible', spaces: d.accessible });
    // The reason in the desk's language (French too for a new one); the API fills the languages left empty.
    return { carParkId: park.id, ...(d.poolId ? { poolIds: [d.poolId] } : {}), spaces: d.spaces, ...(features.length ? { features } : {}), from: d.from, to: d.to || null, reason: closure ? { ...closure.reason, [lang]: d.reason } : { fr: d.reason, [lang]: d.reason } };
  };
  const check = async () => {
    setError(null);
    setBusy(true);
    try {
      setImpact(await client.call('POST /api/closures/impact', { body: body(), ...(closure ? { query: { id: closure.id } } : {}) }));
      setChoice({});
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const fixesOf = (imp: ClosureImpact): ClosureFix[] => {
    const comp = closureCompensationOf(companyConfigOf(c.company));
    return imp.hit.flatMap((h) => {
      const key = h.grantId ?? h.bookingId ?? h.employeeId;
      const ch = choice[key] ?? 'proposed';
      const base = { employeeId: h.employeeId, ...(h.grantId ? { grantId: h.grantId } : {}), ...(h.bookingId ? { bookingId: h.bookingId } : {}), dates: h.dates };
      if (ch === 'proposed') return imp.proposed.filter((f) => (f.grantId ?? f.bookingId) === (h.grantId ?? h.bookingId));
      if (ch === 'compensate' && comp.kind !== 'none') return [{ ...base, fix: 'compensate' as const, compensation: { kind: comp.kind, chfPerDay: comp.chfPerDay } }];
      if (ch === 'cancel') return [{ ...base, fix: 'cancel' as const }];
      return [{ ...base, fix: 'none' as const }];
    });
  };
  const save = async (apply: boolean) => {
    setError(null);
    setBusy(true);
    try {
      const b: ClosureBody = { ...body(), apply, ...(apply && impact && Object.keys(choice).length ? { fixes: fixesOf(impact) } : {}) };
      if (closure) await client.call('PUT /api/closures/:id', { params: { id: closure.id }, body: b });
      else await client.call('POST /api/closures', { body: b });
      refresh();
      onDone(apply ? t('d.cl.applied', { n: impact?.hit.length ?? 0 }) : t('d.cl.drafted'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const poolName = (id?: string) => {
    const p = c.pools.find((x) => x.id === id);
    return p ? t(`d.pool.${p.category}`) : '';
  };
  const parkName = (id: string) => c.carParks.find((x) => x.id === id)?.name ?? id;
  const fixText = (f: ClosureFix) => {
    const days = f.dates.length === 1 ? fmtDate(f.dates[0], lang) : t('d.cl.nDays', { n: f.dates.length });
    if (f.fix === 'move') return t('d.cl.fix.move', { days, where: `${parkName(f.to!.carParkId)}${f.to!.poolId ? `, ${poolName(f.to!.poolId)}` : ''}` });
    if (f.fix === 'compensate') return t(`d.cl.fix.${f.compensation?.kind === 'ptDayPass' ? 'pass' : 'credit'}`, { days, chf: fmtChf(f.compensation?.chfPerDay ?? 0) });
    return t(`d.cl.fix.${f.fix}`, { days });
  };
  const maxDay = impact ? Math.max(1, ...impact.days.map((x) => Math.max(x.capacity + x.closed, x.usualPeak))) : 1;
  return (
    <form
      className="pd-card"
      style={{ display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--bg-alt)' }}
      aria-label={t('d.cl.formTitle', { name: park.name })}
      onSubmit={(e) => {
        e.preventDefault();
        void check();
      }}
    >
      <h3 style={{ margin: 0 }}>{closure ? t('d.cl.editTitle') : t('d.cl.formTitle', { name: park.name })}</h3>
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.cl.from')}</span>
          <DateField className="dk-input" required value={d.from} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.cl.to')}</span>
          <DateField className="dk-input" value={d.to} min={d.from} onChange={(e) => set('to', e.target.value)} />
          <span className="pd-k">{t('d.cl.toHint')}</span>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.cl.pool')}</span>
          <select className="pd-select" value={d.poolId} onChange={(e) => set('poolId', e.target.value)}>
            <option value="">{t('d.cl.allPools')}</option>
            {pools.map((p) => (
              <option key={p.id} value={p.id}>
                {t(`d.pool.${p.category}`)} ({p.spaces})
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.cl.spaces')}</span>
          <input className="dk-input dk-num" type="number" min={1} step={1} required value={d.spaces} onChange={(e) => set('spaces', Number(e.target.value))} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.cl.ofWhichEv')}</span>
          <input className="dk-input dk-num" type="number" min={0} step={1} value={d.ev} onChange={(e) => set('ev', Number(e.target.value))} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.cl.ofWhichAccessible')}</span>
          <input className="dk-input dk-num" type="number" min={0} step={1} value={d.accessible} onChange={(e) => set('accessible', Number(e.target.value))} />
        </label>
        <label className="dk-field" style={{ gridColumn: '1 / -1' }}>
          <span className="pd-k">{t('d.cl.reason')}</span>
          <input className="dk-input" required value={d.reason} placeholder={t('d.cl.reasonEg')} onChange={(e) => set('reason', e.target.value)} />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className="pd-btn pri" disabled={busy}>
          {t('d.cl.check')}
        </button>
        <button type="button" className="pd-btn" onClick={() => onDone()}>
          {t('d.cancel')}
        </button>
      </div>
      {error ? <p className="pd-error" role="alert">{t('d.cl.notSaved', { message: error })}</p> : null}
      {impact ? (
        <section aria-label={t('d.cl.impact')} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div className="pd-k">{t('d.cl.capacity', { name: park.name })}</div>
            <table className="pd-table" style={{ width: '100%' }}>
              <tbody>
                {impact.days.map((x) => (
                  <tr key={x.date}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(x.date, lang)}</td>
                    <td style={{ width: '55%' }}>
                      <div className="pd-bar" style={{ height: 10, position: 'relative' }} aria-hidden="true">
                        <span style={{ width: `${(x.capacity / maxDay) * 100}%`, background: 'var(--accent)' }} />
                        <span style={{ width: `${(x.closed / maxDay) * 100}%`, background: 'var(--signal, #A84C2B)', opacity: 0.5 }} />
                      </div>
                    </td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      {t('d.cl.dayLine', { cap: x.capacity, all: x.capacity + x.closed, peak: x.usualPeak })}
                      {x.usualPeak > x.capacity ? <span className="pd-error"> · {t('d.cl.short', { n: x.usualPeak - x.capacity })}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.to ? null : <span className="pd-k">{t('d.cl.openEnd', { n: impact.days.length })}</span>}
          </div>
          <div>
            <b>{t('d.cl.hit', { n: impact.hit.length, permits: impact.counts.permits, bookings: impact.counts.bookings })}</b>
            {impact.hit.length ? (
              <table className="pd-table" style={{ width: '100%', marginTop: 6 }}>
                <thead>
                  <tr>
                    <th>{t('d.cl.col.person')}</th>
                    <th>{t('d.cl.col.has')}</th>
                    <th>{t('d.cl.col.proposed')}</th>
                    <th>{t('d.cl.col.choice')}</th>
                  </tr>
                </thead>
                <tbody>
                  {impact.hit.map((h) => {
                    const key = h.grantId ?? h.bookingId ?? h.employeeId;
                    const mine = impact.proposed.filter((f) => (f.grantId ?? f.bookingId) === (h.grantId ?? h.bookingId));
                    return (
                      <tr key={key}>
                        <td>{h.name}</td>
                        <td>
                          {t(`d.cl.kind.${h.kind}`)}
                          {h.space ? ` · ${h.space}` : ''}
                          {h.features?.length ? ` · ${h.features.map((f) => t(`d.cl.feature.${f}`)).join(', ')}` : ''}
                          <div className="pd-k">{h.dates.length === 1 ? fmtDate(h.dates[0], lang) : t('d.cl.nDays', { n: h.dates.length })}</div>
                        </td>
                        <td>
                          {mine.map((f, i) => (
                            <div key={i} className={f.fix === 'move' ? 'dk-ok' : f.fix === 'compensate' ? '' : 'pd-error'}>
                              {fixText(f)}
                            </div>
                          ))}
                        </td>
                        <td>
                          <select className="pd-select" aria-label={t('d.cl.col.choice')} value={choice[key] ?? 'proposed'} onChange={(e) => setChoice({ ...choice, [key]: e.target.value as FixChoice })}>
                            <option value="proposed">{t('d.cl.choice.proposed')}</option>
                            {h.kind === 'permit' ? <option value="compensate">{t('d.cl.choice.compensate')}</option> : <option value="cancel">{t('d.cl.choice.cancel')}</option>}
                            {h.kind === 'permit' ? <option value="none">{t('d.cl.choice.none')}</option> : null}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="pd-k">{t('d.cl.nobody')}</p>
            )}
          </div>
          {impact.overLeft?.length ? (
            <Notice tone="warn">{t('d.cl.overLeft', { days: impact.overLeft.map((x) => `${fmtDate(x.date, lang)} +${x.over}`).join(', ') })}</Notice>
          ) : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {closure?.status === 'applied' ? null : (
              <button type="button" className="pd-btn" disabled={busy} onClick={() => void save(false)}>
                {t('d.cl.saveDraft')}
              </button>
            )}
            <button type="button" className="pd-btn pri" disabled={busy || !!impact.overLeft?.length} onClick={() => void save(true)}>
              {t('d.cl.apply', { n: impact.hit.length })}
            </button>
          </div>
        </section>
      ) : null}
    </form>
  );
}
