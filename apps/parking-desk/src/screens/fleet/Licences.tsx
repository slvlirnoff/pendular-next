/**
 * Y10 (run 4 F-03): driving licences the desk has seen (A16, Driving licences tab). Expired and
 * soon-ending ones first; record a licence for a colleague, change its categories or end date,
 * remove it. Pool cars and vans are booked only on a licence valid that day. Rules: `contract/licences.ts`.
 */
import { useState } from 'react';
import type { LicenceRow, LicenceState } from '@pareto/parking/contract';
import { ScreenHead, Show, StatTile, StatTiles, useApi, useI18n, useRoute, DateField } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';
import { fmtDateYear } from '../../lib/format.js';
import { useCompany } from '../../lib/data.js';
import { useCanWrite } from '../../lib/roles.js';
import { PersonPick } from '../../components/PersonPick.js';
import { FleetTabs } from './FleetTabs.js';

type Filter = 'all' | 'expired' | 'expiresSoon';

export function LicencesScreen() {
  const { t } = useI18n();
  const res = useRoute('GET /api/fleet/licences', {});
  const canWrite = useCanWrite('fleet');
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {/* Same title as the Fleet tabs it sits under, like Rounds | Tier policies. */}
      <ScreenHead
        id="A16"
        title={t('d.fl.title')}
        actions={
          <button type="button" className="pd-btn pri" disabled={!canWrite || editing === ''} onClick={() => setEditing('')}>
            {t('d.b7.lic.record')}
          </button>
        }
      />
      <FleetTabs at="licences" />
      {editing === '' ? <LicenceForm onDone={() => setEditing(null)} /> : null}
      <Show res={res}>
        {(v) => {
          const rows = v.rows.filter((r) => filter === 'all' || r.state === filter);
          return (
            <>
              <StatTiles>
                <StatTile label={t('d.b7.lic.onFile')} value={v.counts.onFile} active={filter === 'all'} onClick={() => setFilter('all')} />
                <StatTile label={t('d.b7.lic.expired')} value={v.counts.expired} {...(v.counts.expired ? { tone: 'warn' as const } : {})} active={filter === 'expired'} onClick={() => setFilter('expired')} />
                <StatTile label={t('d.b7.lic.soon', { n: v.soonDays })} value={v.counts.expiresSoon} active={filter === 'expiresSoon'} onClick={() => setFilter('expiresSoon')} />
              </StatTiles>
              <section className="pd-card" style={{ padding: 0, overflowX: 'auto', marginTop: 12 }}>
                <table className="pd-table" style={{ width: '100%' }} aria-label={t('d.b7.lic.title')}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>{t('d.fl.who')}</th>
                      <th style={{ textAlign: 'left' }}>{t('d.b7.lic.cats')}</th>
                      <th style={{ textAlign: 'left' }}>{t('d.b7.lic.seen')}</th>
                      <th style={{ textAlign: 'left' }}>{t('d.b7.lic.until')}</th>
                      <th style={{ textAlign: 'left' }}>{t('d.b7.lic.state')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) =>
                      editing === r.employeeId ? (
                        <tr key={r.employeeId}>
                          <td colSpan={6}>
                            <LicenceForm row={r} onDone={() => setEditing(null)} />
                          </td>
                        </tr>
                      ) : (
                        <Row key={r.employeeId} r={r} canWrite={canWrite} onEdit={() => setEditing(r.employeeId)} />
                      ),
                    )}
                    {rows.length ? null : (
                      <tr>
                        <td colSpan={6} className="pd-k">
                          {t('d.b7.lic.none')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </section>
            </>
          );
        }}
      </Show>
    </>
  );
}

const TONE: Record<LicenceState, string> = { expired: '#A84C2B', expiresSoon: '#9A6700', valid: 'inherit' };

function Row({ r, canWrite, onEdit }: { r: LicenceRow; canWrite: boolean; onEdit(): void }) {
  const { t, lang } = useI18n();
  const company = useCompany();
  const site = company?.sites.find((s) => s.id === r.siteId)?.name ?? r.siteId;
  return (
    <tr>
      <td>
        <b>{r.name}</b> <span className="pd-k">
          {r.employeeId} · {r.department} · {site}
        </span>
      </td>
      <td>{r.licence.categories.join(', ')}</td>
      <td style={{ whiteSpace: 'nowrap' }}>{fmtDateYear(r.licence.seenAt.slice(0, 10), lang)}</td>
      <td style={{ whiteSpace: 'nowrap' }}>{r.licence.expiresOn ? fmtDateYear(r.licence.expiresOn, lang) : <span className="pd-k">{t('d.b7.lic.noEnd')}</span>}</td>
      <td style={{ color: TONE[r.state], fontWeight: r.state === 'valid' ? 400 : 600 }}>{t(`d.b7.lic.state.${r.state}`)}</td>
      <td style={{ textAlign: 'right' }}>
        {canWrite ? (
          <button type="button" className="pd-btn dk-link" onClick={onEdit}>
            {t('d.b7.lic.change')}
          </button>
        ) : null}
      </td>
    </tr>
  );
}

function LicenceForm({ row, onDone }: { row?: LicenceRow; onDone(): void }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const [employeeId, setEmployeeId] = useState(row?.employeeId ?? '');
  const [cats, setCats] = useState(row?.licence.categories.join(', ') ?? 'B');
  const [until, setUntil] = useState(row?.licence.expiresOn ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (remove: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (remove) await client.call('DELETE /api/fleet/licences/:employeeId', { params: { employeeId } });
      else
        await client.call('PUT /api/fleet/licences/:employeeId', {
          params: { employeeId },
          body: { categories: cats.split(/[,\s]+/).filter(Boolean), expiresOn: until || null },
        });
      refresh();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="pd-card"
      style={{ margin: '12px 0', display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--bg-alt)' }}
      aria-label={t('d.b7.lic.record')}
      onSubmit={(e) => {
        e.preventDefault();
        void go(false);
      }}
    >
      <div className="dk-grid2">
        {row ? (
          <span className="dk-field">
            <span className="pd-k">{t('d.fl.who')}</span>
            <b style={{ minHeight: 34, display: 'flex', alignItems: 'center' }}>{row.name}</b>
          </span>
        ) : (
          <PersonPick value={employeeId} onChange={setEmployeeId} label={t('d.fl.who')} placeholder={t('d.fl.whoHint')} />
        )}
        <label className="dk-field">
          <span className="pd-k">{t('d.b7.lic.cats')}</span>
          <input className="dk-input" required value={cats} onChange={(e) => setCats(e.target.value.toUpperCase())} placeholder="B, BE" />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.b7.lic.until')}</span>
          <DateField className="dk-input" value={until} onChange={(e) => setUntil(e.target.value)} />
          <span className="pd-k">{t('d.b7.lic.untilHint')}</span>
        </label>
      </div>
      {error ? (
        <p role="alert" className="pd-banner">
          {error}
        </p>
      ) : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="pd-btn pri" disabled={busy || !employeeId}>
          {t('d.b7.lic.save')}
        </button>
        <button type="button" className="pd-btn" onClick={onDone}>
          {t('d.fl.close')}
        </button>
        {row ? (
          <button type="button" className="pd-btn dk-link" disabled={busy} onClick={() => void go(true)} style={{ marginLeft: 'auto' }}>
            {t('d.b7.lic.remove')}
          </button>
        ) : null}
      </div>
    </form>
  );
}
