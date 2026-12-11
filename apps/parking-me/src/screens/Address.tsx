/**
 * E2 "My address" (T8, AG2): where the person lives for the mobility desk, how sure the pin is, and
 * two different things: "I am moving" (a move with a date, the desk approves) and "Fix my address
 * on record" (a correction, no date). An open ask from the desk shows on top. Earlier: the
 * desk approves; until then nothing changes. The card says what may change once approved (the
 * offers' rules and the place in a round read the commute from home), the desk's answer, and on
 * approval which requests the desk now checks again.
 */
import { useEffect, useRef, useState } from 'react';
import type { AddressChangeRequest, HomeAddress, LatLon } from '@pareto/parking';
import { addressOfLabel, isCorrection, pinLevel } from '@pareto/parking/contract';
import { HomePin } from './HomePin.js';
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
  const askRes = useRoute('GET /api/me/address/ask', {});
  const [editing, setEditing] = useState<null | 'move' | 'fix'>(null);
  // R1 (E-22): a correction taken at once says so.
  const [savedFix, setSavedFix] = useState<string | null>(null);
  const { busy, error, run } = useAct();
  const list = res.state === 'ok' ? res.data : [];
  const ask = askRes.state === 'ok' ? askRes.data : null;
  const moves = list.filter((a) => !isCorrection(a));
  const last = latestChange(moves);
  const fix = latestChange(list.filter(isCorrection));
  const level = pinLevel(home);
  const history = list.filter((a) => a.status === 'approved' && a.appliedOn).slice(0, 4);
  return (
    <section className="pd-card" aria-labelledby="my-address" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="address-card">
      <h2 id="my-address" style={{ margin: 0 }}>
        {t('m.addr.title')}
      </h2>
      {ask ? (
        <div className="pd-banner" role="status" data-testid="address-ask">
          {t('m.ag.ask.text', { date: sayDay(ask.dueOn, lang) })}
          {ask.text ? ` ${t('m.ag.ask.wrote', { text: ask.text })}` : ''}
        </div>
      ) : null}
      <div>
        {line(home)} <span className="pd-pill" style={level === 'house' || level === 'confirmed' ? undefined : { background: 'var(--signal-tint)', color: 'var(--signal)' }}>{t(`m.ag.level.${level}`)}</span>
      </div>
      {level === 'street' || level === 'town' || level === 'doubtful' || level === 'notFound' ? <p className="pd-k" style={{ margin: 0 }}>{t(`m.ag.levelText.${level}`, { town: home.town })}</p> : null}
      {home.location && editing !== 'fix' ? <HomePin at={home.location} label={t('m.ag.mapLabel')} height={170} /> : null}
      {home.confirmed ? <span className="pd-k">{t('m.ag.confirmedOn', { date: sayDay(home.confirmed.at, lang) })}</span> : null}
      {savedFix && fix?.status === 'approved' ? (
        <div className="pd-banner" role="status" data-testid="correction-saved">
          {t('m.ag.saved', { address: savedFix })}
        </div>
      ) : null}
      {fix?.status === 'pending' ? (
        <div className="pd-banner" role="status">
          {t('m.ag.pending', { address: line(fix.requested) })}
          {fix.needsDesk?.length ? ` ${t('m.ag.pendingWhy', { list: fix.needsDesk.map((c) => t(`m.ag.why.${c}`)).join(', ') })}` : ''}
        </div>
      ) : fix?.status === 'refused' ? (
        <div className="pd-banner" role="status">
          {t('m.ag.refused', { address: line(fix.requested) })}
          {fix.reason ? ` ${t('m.addr.deskWrote', { reason: fix.reason })}` : ''}
        </div>
      ) : null}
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
      ) : last?.status === 'approved' && last.decidedAt && (!fix?.decidedAt || last.decidedAt > fix.decidedAt) ? (
        <div className="pd-banner" role="status">
          {t(last.origin === 'upload' ? 'm.addr.fromHrFile' : 'm.addr.approved', { date: sayDay(last.decidedAt.slice(0, 10), lang) })} {t('m.addr.flagged', { n: last.affects?.requestIds.length ?? 0 })}
        </div>
      ) : null}
      {editing === 'move' ? (
        <AddressForm onDone={() => setEditing(null)} />
      ) : editing === 'fix' ? (
        <CorrectionForm home={home} onDone={() => setEditing(null)} onSaved={(x) => setSavedFix(x.status === 'approved' ? line(x.requested) : null)} />
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {/* R4 (E-20): while a correction waits for the desk, only a move can be told. */}
          {home.location && !home.confirmed && level !== 'notFound' && level !== 'town' && fix?.status !== 'pending' ? (
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/address/confirm', {}))} data-testid="address-confirm">
              {t('m.ag.confirm')}
            </button>
          ) : null}
          {fix?.status !== 'pending' ? (
            <button type="button" className={level === 'town' || level === 'notFound' ? 'pd-btn pri' : 'pd-btn'} onClick={() => setEditing('fix')} data-testid="address-fix">
              {t('m.ag.fix')}
            </button>
          ) : null}
          <button type="button" className="pd-btn" onClick={() => setEditing('move')}>
            {t(last?.status === 'pending' ? 'm.addr.changeAgain' : 'm.addr.change')}
          </button>
        </div>
      )}
      {error ? <p className="pd-error" style={{ margin: 0 }}>{error}</p> : null}
      {history.length ? (
        <div>
          <span className="pd-k">{t('m.ag.history')}</span>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {history.map((a) => (
              <li key={a.id} className="pd-k">
                {t(isCorrection(a) ? `m.ag.hist.${a.origin === 'employee' || a.origin === 'ask' ? 'self' : a.origin === 'hr' ? 'hr' : 'desk'}` : a.origin === 'upload' ? 'm.ag.hist.moveHr' : 'm.ag.hist.move', { date: sayDay(a.appliedOn!, lang), address: line(a.requested) })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/**
 * AG2 "Fix my address on record": not a move, no date. The register search gives the point; the
 * pin can be dragged to the entrance. Taken at once when nothing changes, else the desk confirms.
 */
function CorrectionForm({ home, onDone, onSaved }: { home: HomeAddress; onDone(): void; onSaved(x: AddressChangeRequest): void }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const [address, setAddress] = useState(home.address);
  const [postcode, setPostcode] = useState(home.postcode);
  const [town, setTown] = useState(home.town);
  const [pin, setPin] = useState<LatLon | null>(home.location ?? null);
  // The address the pin stands for: a typed address the pin was not picked or dragged for goes without it (the geocoder places it).
  const textKey = (a: string, p: string, tw: string) => `${a.trim()}|${p.trim()}|${tw.trim()}`;
  const [pinOf, setPinOf] = useState(textKey(home.address, home.postcode, home.town));
  const current = textKey(address, postcode, town);
  const [note, setNote] = useState('');
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [picked, setPicked] = useState(home.address);
  const abort = useRef<AbortController | null>(null);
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
    setPin({ lat: h.lat, lon: h.lon });
    setPinOf(textKey(a.address, a.postcode, a.town));
    setHits([]);
  };
  const send = () => run(async (c) => onSaved(await c.call('POST /api/me/address/correct', { body: { address: address.trim(), postcode: postcode.trim(), town: town.trim(), ...(pin && pinOf === current ? { location: pin } : {}), ...(note.trim() ? { note: note.trim() } : {}) } })), onDone);
  return (
    <form
      className="me-form"
      data-testid="correction-form"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <p className="pd-k" style={{ margin: 0 }}>
        {t('m.ag.fixIntro')}
      </p>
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
      <div className="me-postrow">
        <label>
          <span className="pd-k">{t('m.addr.postcode')}</span>
          <input value={postcode} onChange={(e) => setPostcode(e.target.value)} inputMode="numeric" pattern="\d{4}" autoComplete="postal-code" />
        </label>
        <label>
          <span className="pd-k">{t('m.addr.town')}</span>
          <input value={town} onChange={(e) => setTown(e.target.value)} autoComplete="address-level2" required />
        </label>
      </div>
      {pin ? (
        <>
          <span className="pd-k">{t('m.ag.pinHint')}</span>
          <HomePin at={pin} onMove={(p) => (setPin(p), setPinOf(current))} label={t('m.ag.mapLabel')} height={220} />
        </>
      ) : (
        <span className="pd-k">{t('m.ag.pickFirst')}</span>
      )}
      <label>
        <span className="pd-k">{t('m.ag.note')}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      {error ? <p className="pd-error" style={{ margin: 0 }}>{error}</p> : null}
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="pd-btn pri" disabled={busy || !address.trim() || !town.trim()}>
          {t('m.ag.save')}
        </button>
        <button type="button" className="pd-btn" onClick={onDone}>
          {t('m.addr.cancel')}
        </button>
      </span>
    </form>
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
      <div className="me-postrow">
        <label>
          <span className="pd-k">{t('m.addr.postcode')}</span>
          <input value={postcode} onChange={(e) => setPostcode(e.target.value)} inputMode="numeric" pattern="\d{4}" autoComplete="postal-code" />
        </label>
        <label>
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
