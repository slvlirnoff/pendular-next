/**
 * Return check (Cyprien 14 Dec 2026): after the return time the fleet manager goes to the bay, finds
 * the key in the box and reads the odometer. The form records it; a car still out in the app but
 * found in its bay is returned by the check, damage opens a report on the booking.
 */
import { useState } from 'react';
import type { FleetNeed, ReturnCheckBody } from '@pareto/parking/contract';
import { FormActions, Panel, useApi, useI18n } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';

type Need = Extract<FleetNeed, { kind: 'late' | 'returnCheck' }>;

export function ReturnCheckPanel({ n, onDone }: { n: Need; onDone: () => void }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const declared = n.kind === 'returnCheck' ? n.declared : undefined;
  const [carThere, setCarThere] = useState(true);
  const [keyInBox, setKeyInBox] = useState(declared?.keyReturned ?? true);
  const [km, setKm] = useState(declared ? String(declared.odometerKm) : '');
  const [energy, setEnergy] = useState('');
  const [condition, setCondition] = useState<ReturnCheckBody['condition']>('ok');
  const [damage, setDamage] = useState('');
  const [blocks, setBlocks] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const body: ReturnCheckBody = {
      carThere,
      keyInBox,
      condition: carThere ? condition : 'ok',
      ...(carThere && km !== '' ? { odometerKm: Number(km) } : {}),
      ...(carThere && energy !== '' ? { energyPct: Number(energy) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(carThere && condition === 'damage' ? { damage: { description: damage.trim(), severity: blocks ? 'blocks' : 'minor' } } : {}),
    };
    try {
      await client.call('POST /api/fleet/bookings/:id/check', { params: { id: n.bookingId }, body });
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
      title={t('d.rc.title')}
      sub={`${n.vehicleName} · ${n.driver.name}`}
      onClose={onDone}
      testId="return-check"
      footer={
        <FormActions onCancel={onDone} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : !carThere ? t('d.rc.notThere') : undefined}>
          <button type="submit" form="return-check-form" className="pd-btn pri" disabled={busy}>
            {t('d.rc.save')}
          </button>
        </FormActions>
      }
    >
      <form
        id="return-check-form"
        className="pd-stack"
        aria-label={t('d.rc.title')}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {declared ? <p className="pd-meta">{t('d.fs.declared', { km: declared.odometerKm, key: t(declared.keyReturned ? 'd.fs.keyYes' : 'd.fs.keyNo') })}</p> : null}
        <label className="pd-row pd-check">
          <input type="checkbox" checked={carThere} onChange={(e) => setCarThere(e.target.checked)} />
          <span className="pd-k">{t('d.rc.carThere')}</span>
        </label>
        <label className="pd-row pd-check">
          <input type="checkbox" checked={keyInBox} onChange={(e) => setKeyInBox(e.target.checked)} />
          <span className="pd-k">{t('d.rc.keyInBox')}</span>
        </label>
        {carThere ? (
          <>
            <label className="dk-field">
              <span className="pd-k">{t('d.rc.odometer')}</span>
              <input className="dk-input" type="number" min={0} required inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} />
            </label>
            <label className="dk-field">
              <span className="pd-k">{t('d.rc.energy')}</span>
              <input className="dk-input" type="number" min={0} max={100} inputMode="numeric" value={energy} onChange={(e) => setEnergy(e.target.value)} />
            </label>
            <label className="dk-field">
              <span className="pd-k">{t('d.rc.condition')}</span>
              <select className="pd-select" value={condition} onChange={(e) => setCondition(e.target.value as ReturnCheckBody['condition'])}>
                {(['ok', 'dirty', 'damage'] as const).map((c) => (
                  <option key={c} value={c}>
                    {t(`d.rc.cond.${c}`)}
                  </option>
                ))}
              </select>
            </label>
            {condition === 'damage' ? (
              <>
                <label className="dk-field">
                  <span className="pd-k">{t('d.rc.damage')}</span>
                  <input className="dk-input" required value={damage} onChange={(e) => setDamage(e.target.value)} />
                </label>
                <label className="pd-row pd-check">
                  <input type="checkbox" checked={blocks} onChange={(e) => setBlocks(e.target.checked)} />
                  <span className="pd-k">{t('d.fl.severity.blocks')}</span>
                </label>
              </>
            ) : null}
          </>
        ) : null}
        <label className="dk-field">
          <span className="pd-k">{t('d.rc.note')}</span>
          <input className="dk-input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Panel>
  );
}
