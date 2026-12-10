/**
 * E2 "My address" (T8): where the person lives for the mobility desk, and asking to change it. The
 * desk approves; until then nothing changes. The card says what may change once approved (the
 * offers' rules and the place in a round read the commute from home), the desk's answer, and on
 * approval which requests the desk now checks again.
 */
import { useEffect, useRef, useState } from 'react';
import type { AddressChangeRequest, HomeAddress } from '@pareto/parking';
import { addressOfLabel } from '@pareto/parking/contract';
import { formatToday } from '@pareto/parking';
import { searchAddress, useI18n, useRoute, type AddressHit, DateField } from '@pareto/parking-ui';
import { sayDay, useAct } from '../lib/ui.js';

const line = (h: Pick<HomeAddress, 'address' | 'postcode' | 'town'>) => [h.address, `${h.postcode} ${h.town}`.trim()].filter(Boolean).join(', ');

/** The change to show: one waiting, else the last one decided. */
export function latestChange(list: AddressChangeRequest[]): AddressChangeRequest | undefined {
  const live = list.filter((a) => a.status !== 'cancelled');
  return live.find((a) => a.status === 'pending') ?? live.sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt))[0];
}

export function AddressCard({ home }: { home: HomeAddress }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/me/address', {});
  const [editing, setEditing] = useState(false);
  const list = res.state === 'ok' ? res.data : [];
  const last = latestChange(list);
  return (
    <section className="pd-card" aria-labelledby="my-address" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 id="my-address" style={{ margin: 0 }}>
        {t('m.addr.title')}
      </h2>
      <div>{line(home)}</div>
      {last?.status === 'pending' ? (
        <div className="pd-banner" role="status">
          {t('m.addr.pending', { address: line(last.requested), date: sayDay(last.effectiveOn, lang) })} {t('m.addr.mayChange')}
        </div>
      ) : last?.status === 'refused' ? (
        <div className="pd-banner" role="status">
          {t('m.addr.refused', { address: line(last.requested) })}
          {last.reason ? ` ${t('m.addr.deskWrote', { reason: last.reason })}` : ''}
        </div>
      ) : last?.status === 'approved' && !last.appliedOn && last.approvedHome ? (
        <div className="pd-k" role="status">
          {t('m.addr.approvedFrom', { date: sayDay(last.effectiveOn, lang) })}
        </div>
      ) : last?.status === 'approved' && last.decidedAt ? (
        <div className="pd-banner" role="status">
          {t('m.addr.approved', { date: sayDay(last.decidedAt.slice(0, 10), lang) })} {t('m.addr.flagged', { n: last.affects?.requestIds.length ?? 0 })}
        </div>
      ) : null}
      {editing ? (
        <AddressForm onDone={() => setEditing(false)} />
      ) : (
        <div>
          <button type="button" className="pd-btn" onClick={() => setEditing(true)}>
            {t(last?.status === 'pending' ? 'm.addr.changeAgain' : 'm.addr.change')}
          </button>
        </div>
      )}
    </section>
  );
}

function AddressForm({ onDone }: { onDone(): void }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const [address, setAddress] = useState('');
  const [postcode, setPostcode] = useState('');
  const [town, setTown] = useState('');
  const [effectiveOn, setOn] = useState(formatToday());
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [picked, setPicked] = useState('');
  const abort = useRef<AbortController | null>(null);
  // Suggestions from the Swiss address register as the street is typed; picking one fills the three fields.
  useEffect(() => {
    const q = address.trim();
    if (q.length < 4 || q === picked) return setHits([]);
    const timer = setTimeout(() => {
      abort.current?.abort();
      const ctl = (abort.current = new AbortController());
      searchAddress(`${q} ${postcode} ${town}`.trim(), ctl.signal)
        .then((r) => setHits(r.filter((h) => h.kind === 'address').slice(0, 5)))
        .catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [address, postcode, town, picked]);
  const pick = (h: AddressHit) => {
    const a = addressOfLabel(h.label);
    if (!a) return;
    setAddress(a.address);
    setPostcode(a.postcode);
    setTown(a.town);
    setPicked(a.address);
    setHits([]);
  };
  const send = () => run((c) => c.call('POST /api/me/address', { body: { address: address.trim(), postcode: postcode.trim(), town: town.trim(), effectiveOn } }), onDone);
  return (
    <form
      className="me-form"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label>
        <span className="pd-k">{t('m.addr.street')}</span>
        <input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" required />
      </label>
      {hits.length ? (
        <div role="list" aria-label={t('m.addr.suggestions')} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {hits.map((h) => (
            <button key={h.label} type="button" role="listitem" className="pd-btn" style={{ textAlign: 'left' }} onClick={() => pick(h)}>
              {h.label}
            </button>
          ))}
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <label style={{ flex: '0 0 110px' }}>
          <span className="pd-k">{t('m.addr.postcode')}</span>
          <input value={postcode} onChange={(e) => setPostcode(e.target.value)} inputMode="numeric" pattern="\d{4}" autoComplete="postal-code" />
        </label>
        <label style={{ flex: 1 }}>
          <span className="pd-k">{t('m.addr.town')}</span>
          <input value={town} onChange={(e) => setTown(e.target.value)} autoComplete="address-level2" required />
        </label>
      </div>
      <label>
        <span className="pd-k">{t('m.addr.date')}</span>
        <DateField value={effectiveOn} onChange={(e) => setOn(e.target.value)} required />
      </label>
      <p className="pd-k" style={{ margin: 0 }}>
        {t('m.addr.explain')}
      </p>
      {error ? <p className="pd-error" style={{ margin: 0 }}>{error}</p> : null}
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="pd-btn pri" disabled={busy || !address.trim() || !town.trim()}>
          {t('m.addr.send')}
        </button>
        <button type="button" className="pd-btn" onClick={onDone}>
          {t('m.addr.cancel')}
        </button>
      </span>
    </form>
  );
}
