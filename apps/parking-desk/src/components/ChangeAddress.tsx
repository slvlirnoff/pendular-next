/**
 * P9 (A13): "Change address" for someone who called or wrote: pick the new address in the search
 * (it gives the point), the date they move, Save. The change is made and approved at once (T8's
 * effects: the commute is computed again, requests and permits whose rules no longer pass come
 * to the inbox).
 */
import { useState } from 'react';
import { addressOfLabel, type AddressText } from '@pareto/parking/contract';
import type { LatLon } from '@pareto/parking';
import { useApi, useI18n, DateField, FormActions, Notice, Panel } from '@pareto/parking-ui';
import { useAction, useCompany, useReadOnly } from '../lib/data.js';
import { PinMap } from './DeskMap.js';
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
  const company = useCompany();
  const at = pin ?? company?.sites[0]?.location ?? { lat: 46.52, lon: 6.63 };
  const save = async () => {
    if (!picked || !pin) return;
    const a = await run('POST /api/desk/people/:id/address', { params: { id: employeeId }, body: { ...picked, effectiveOn: on, location: pin } });
    if (a) setDone(a.affects?.requestIds.length ?? 0);
  };
  return (
    <Panel
      kind="wide"
      title={t('d.p9.addrTitle', { name })}
      sub={t('d.p9.addrNow', { address: addressLine(home) })}
      onClose={onClose}
      footer={
        done !== null ? (
          <FormActions>
            <button type="button" className="pd-btn pri" onClick={onClose}>
              {t('d.p3.close')}
            </button>
          </FormActions>
        ) : (
          <FormActions onCancel={onClose} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
            <button type="button" className="pd-btn pri" disabled={busy || readOnly || !picked || !pin} onClick={() => void save()}>
              {t('d.p9.addrSave')}
            </button>
          </FormActions>
        )
      }
    >
      <div className="pd-panel-map">
        <PinMap key={`${at.lat},${at.lon}`} at={at} value={pin} onMove={setPin} />
      </div>
      <div className="pd-panel-aside">
        {done !== null ? (
          <Notice>{done ? t('d.p9.addrSavedAffects', { n: done }) : t('d.p9.addrSaved')}</Notice>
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
            <label className="dk-field">
              <span className="pd-k">{t('d.p9.addrOn')}</span>
              <DateField className="dk-input" value={on} min={today} onChange={(e) => setOn(e.target.value)} />
            </label>
            <span className="pd-k">{t('d.p9.addrHint')}</span>
          </>
        )}
      </div>
    </Panel>
  );
}
