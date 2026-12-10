/**
 * P9 (A13): "Change address" for someone who called or wrote: pick the new address in the search
 * (it gives the point), the date they move, Save. The change is made and approved at once (T8's
 * effects: the commute is computed again, requests and permits whose rules no longer pass come
 * to the inbox).
 */
import { useState } from 'react';
import { addressOfLabel, type AddressText } from '@pareto/parking/contract';
import type { LatLon } from '@pareto/parking';
import { useApi, useI18n, DateField } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { AddressSearch } from './AddressSearch.js';
import { addressLine } from './AddressChanges.js';

export function ChangeAddress({ employeeId, name, home, onClose }: { employeeId: string; name: string; home: AddressText; onClose(): void }) {
  const { t } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const [picked, setPicked] = useState<AddressText | null>(null);
  const [pin, setPin] = useState<LatLon | null>(null);
  const [on, setOn] = useState(today);
  const [done, setDone] = useState<number | null>(null);
  const save = async () => {
    if (!picked || !pin) return;
    const a = await run('POST /api/desk/people/:id/address', { params: { id: employeeId }, body: { ...picked, effectiveOn: on, location: pin } });
    if (a) setDone(a.affects?.requestIds.length ?? 0);
  };
  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="p9-addr" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h2 id="p9-addr" style={{ margin: 0, fontSize: 18 }}>
            {t('d.p9.addrTitle', { name })}
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={onClose} aria-label={t('d.p2.close')}>
            ✕
          </button>
        </div>
        <span className="pd-k">{t('d.p9.addrNow', { address: addressLine(home) })}</span>
        {done !== null ? (
          <>
            <p role="status">{done ? t('d.p9.addrSavedAffects', { n: done }) : t('d.p9.addrSaved')}</p>
            <span>
              <button type="button" className="pd-btn pri" onClick={onClose}>
                {t('d.p3.close')}
              </button>
            </span>
          </>
        ) : (
          <>
            <AddressSearch
              label={t('d.addr.search')}
              value=""
              autoFocus
              onPick={(h) => {
                setPin({ lat: h.lat, lon: h.lon });
                setPicked(h.kind === 'address' ? addressOfLabel(h.label) : null);
              }}
            />
            {pin && !picked ? <span className="pd-error">{t('d.p9.addrPickAddress')}</span> : null}
            {picked ? <b>{addressLine(picked)}</b> : null}
            <label className="dk-field" style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 200 }}>
              <span className="pd-k">{t('d.p9.addrOn')}</span>
              <DateField className="dk-input" value={on} min={today} onChange={(e) => setOn(e.target.value)} />
            </label>
            <span className="pd-k">{t('d.p9.addrHint')}</span>
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="pd-btn" onClick={onClose}>
                {t('d.p2.cancel')}
              </button>
              <button type="button" className="pd-btn pri" disabled={busy || readOnly || !picked || !pin} onClick={() => void save()}>
                {t('d.p9.addrSave')}
              </button>
            </span>
            {error ? <p className="pd-error">{error}</p> : null}
          </>
        )}
      </div>
    </div>
  );
}
