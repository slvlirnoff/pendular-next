/**
 * P2 (M3): "Log a call or e-mail". The operator picks the person (or comes from their page),
 * the channel and time, writes what they said, attaches files and a call-back date. Person page
 * review (Cyprien 10 Dec 2026, Q3): the call log no longer turns into something in the same form;
 * once saved it offers the usual next steps (grant, ask on their behalf, book days, write), each
 * linked to the call. The New menu opens the same dialog on one action (`turn` other than 'note'):
 * no call fields, an optional linked call instead. Acting for the person goes through
 * the employee's own rules (POST /api/desk/people/:id/*); the desk skips their quota. Checks come
 * first (GET /api/desk/people/:id/check). `LogContactButton` opens it from the shell; the person
 * page (P1) mounts `LogContact` with `employeeId`.
 */
import { useEffect, useMemo, useState } from 'react';
import { plainPlate, type ContactBody, type OnBehalfCheck, type ProofInput } from '@pareto/parking/contract';
import type { ContactChannel, Employee, IsoDate, Offer, SpaceFeature, TextRef } from '@pareto/parking/types';
import { MAX_PROOF_BYTES, PROOF_ACCEPT, PROOF_MIMES, type ProofMime } from '@pareto/parking/proofs';
import { addDays } from '@pareto/parking/dates';
import { href, useApi, useI18n, useRoute, DateField, DateTimeField, TimeField } from '@pareto/parking-ui';
import { useAction, useCompany, useIsHr, useReadOnly, useStaff } from '../lib/data.js';
import { DirectGrant } from './DirectGrant.js';
import { fmtDate } from '../lib/format.js';

const CHANNELS: ContactChannel[] = ['phone', 'email', 'desk', 'teams', 'letter'];
export type Turn = 'note' | 'request' | 'release' | 'book' | 'visitor';
/** Offers the desk asks for on the person's behalf as a request (days, visitors and releases have their own tab). */
const ASKABLE = (o: Offer) => o.active && o.type !== 'occasional' && o.type !== 'visitor' && o.type !== 'release';
const FEATURES: SpaceFeature[] = ['accessible', 'ev'];
const NO_OFFERS: Offer[] = [];

async function readBase64(file: File): Promise<string> {
  const url = await new Promise<string>((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => ko(r.error);
    r.readAsDataURL(file);
  });
  return url.slice(url.indexOf(',') + 1);
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** Run 5 H-04: the period an offer is asked for by default, as the employee app: a yearly round the next calendar year, a monthly permit next month. */
function offerPeriod(o: Offer, today: IsoDate): { from: IsoDate; to: IsoDate } | undefined {
  if (!today) return undefined;
  const [y, m] = today.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  if (o.calendar.period === 'calendarYear') return o.process === 'tieredRound' ? { from: iso(y + 1, 1, 1), to: iso(y + 1, 12, 31) } : { from: iso(ny, nm, 1), to: iso(ny, 12, 31) };
  if (o.calendar.period === 'month') return { from: iso(ny, nm, 1), to: addDays(iso(nm === 12 ? ny + 1 : ny, nm === 12 ? 1 : nm + 1, 1), -1) };
  return undefined;
}

/** Working days from..to (weekends left out), at most 31. */
function weekdays(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = from; d <= to && out.length < 31; d = addDays(d, 1)) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d);
  }
  return out;
}

/** "2026-12-09T08:47:00+01:00" → "2026-12-09T08:47" for a datetime-local input (demo time is local). */
const toLocalInput = (iso: string) => iso.slice(0, 16);

/** One line of the checks, in the desk's words. */
export function CheckLine({ line, offerName, carParkName }: { line: TextRef; offerName: (id: string) => string; carParkName: (id: string) => string }) {
  const { t, lang } = useI18n();
  const p = line.params ?? {};
  if (line.key === 'check.rule') return <li>{String(p[lang] ?? p.fr ?? '')}</li>;
  const params: Record<string, string | number> = { ...p };
  if (typeof p.offerId === 'string') params.offer = offerName(p.offerId);
  if (typeof p.carParkId === 'string') params.carPark = carParkName(p.carParkId);
  for (const k of ['from', 'to', 'endsOn'] as const) if (typeof p[k] === 'string') params[k] = fmtDate(String(p[k]), lang);
  if (typeof p.feature === 'string') params.feature = t(`d.p2.feature.${p.feature}`);
  // Review bug: "at least 0 of 341" read as a count; with none free on some day, say that.
  const key = (line.key === 'check.free' || line.key === 'check.freeFeature') && Number(p.n) === 0 ? `${line.key}None` : line.key;
  return <li>{t(`d.p2.${key}`, params)}</li>;
}

/** Dashboard: what a call or e-mail link already knows (channel, outgoing, the request it is about). */
export interface ContactStart {
  channel: ContactChannel;
  direction: 'in' | 'out';
  summary?: string;
}

/** A call or e-mail of the person's last 30 days to link an action to (the call is not logged again). */
export function LinkedCall({ employeeId, value, onChange }: { employeeId: string; value: string; onChange(id: string): void }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const res = useRoute('GET /api/desk/contacts', { query: { employeeId } });
  const since = addDays((demoNow ?? new Date().toISOString()).slice(0, 10), -30);
  const calls = res.state === 'ok' ? res.data.filter((c) => c.at.slice(0, 10) >= since).sort((a, b) => b.at.localeCompare(a.at)) : [];
  if (!calls.length) return null;
  return (
    <label className="dk-field" data-testid="linked-call">
      <span className="pd-k">{t('d.pp.linkedCall')}</span>
      <select className="pd-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('d.pp.noLinkedCall')}</option>
        {calls.map((c) => (
          <option key={c.id} value={c.id}>
            {t(`d.p2.ch.${c.channel}`)} · {fmtDate(c.at, lang)} {c.at.slice(11, 16)} · {c.summary.length > 50 ? `${c.summary.slice(0, 50)}…` : c.summary}
          </option>
        ))}
      </select>
    </label>
  );
}

type Next = 'grant' | 'request' | 'book' | 'write';
const NEXT: Next[] = ['grant', 'request', 'book', 'write'];

export function LogContact({
  employeeId,
  turn: firstTurn = 'note',
  start: prefill,
  linked: firstLinked,
  onClose,
}: {
  employeeId?: string;
  turn?: Turn;
  start?: ContactStart;
  linked?: string;
  onClose(): void;
}) {
  const { t, l, lang } = useI18n();
  const { client, refresh } = useApi();
  const company = useCompany();
  const offersRes = useRoute('GET /api/offers', {});
  const allOffers: Offer[] = offersRes.state === 'ok' ? offersRes.data.offers : NO_OFFERS;
  const staff = useStaff();
  const clock = useRoute('GET /api/demo/clock', {});
  // B5 (Q2): HR logs a call and asks on the person's behalf; booking, releasing and granting stay with the mobility manager.
  const hr = useIsHr();
  const parkingOff = useReadOnly();
  const readOnly = parkingOff && !hr;
  const { run, busy, error, setError } = useAction();

  const [who, setWho] = useState(employeeId ?? '');
  const [find, setFind] = useState('');
  // 'none': the desk acts on its own (a check, a decision), no call or e-mail behind it.
  const [channel, setChannel] = useState<ContactChannel | 'none'>(firstTurn !== 'note' ? 'none' : (prefill?.channel ?? 'phone'));
  // An action (New menu, or a next step after a call): the call it comes from, if any.
  const [linked, setLinked] = useState(firstLinked ?? '');
  // A saved call: the next steps it offers.
  const [savedCall, setSavedCall] = useState<string | null>(null);
  const [grantFor, setGrantFor] = useState<string | null>(null);
  const [direction, setDirection] = useState<'in' | 'out'>(prefill?.direction ?? 'in');
  const [at, setAt] = useState('');
  const [summary, setSummary] = useState(prefill?.summary ?? '');
  const [files, setFiles] = useState<ProofInput[]>([]);
  const [upError, setUpError] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [turn, setTurn] = useState<Turn>(firstTurn);
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  useEffect(() => {
    if (clock.state === 'ok' && !at) setAt(toLocalInput(clock.data.now));
  }, [clock, at]);

  // The person picked (not fetched before one is).
  const [emp, setEmp] = useState<Employee | null>(null);
  useEffect(() => {
    let live = true;
    setEmp(null);
    if (who)
      client
        .call('GET /api/employees/:id', { params: { id: who } })
        .then((d) => live && setEmp(d.employee))
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, who]);
  const offers = useMemo(() => allOffers.filter((o) => ASKABLE(o) && (!emp || o.siteIds.includes(emp.siteId))), [allOffers, emp]);
  const [offerId, setOfferId] = useState('');
  // Run 5 H-04: no offer is picked for the desk (it was "Temporary parking (medical)" for everyone).
  const offer = offers.find((o) => o.id === offerId);
  const nextDay = today ? addDays(today, 1) : '';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Run 5 H-04: dates start at the offer's period (a yearly permit: next year) and never before a joiner's first day.
  const firstDay = emp?.employment?.from && emp.employment.from > nextDay ? emp.employment.from : nextDay;
  const period = turn === 'request' && offer ? offerPeriod(offer, today) : undefined;
  const defFrom = period && period.from > firstDay ? period.from : firstDay;
  const defTo = period && period.to >= defFrom ? period.to : defFrom;
  const start = from || defFrom;
  const end = to || (from ? start : defTo);
  const [carParkId, setCarParkId] = useState('');
  const [feature, setFeature] = useState<SpaceFeature | ''>('');
  const [visitor, setVisitor] = useState('');
  const [plate, setPlate] = useState('');
  const [arrival, setArrival] = useState('');
  const carParks = company?.carParks ?? [];
  // Run 5 H-04: a plate on file that is not a Swiss plate is pointed out, as the upload's checks do.
  const oddPlates = (emp?.vehicles ?? []).map((v) => v.plate).filter((p) => p && !plainPlate(p));
  const parksFor = turn === 'request' ? (offer?.carParkIds ?? []) : carParks.filter((c) => !emp || c.siteId === emp.siteId).map((c) => c.id);
  const park = parksFor.includes(carParkId) ? carParkId : (parksFor.find((id) => carParks.find((c) => c.id === id)?.siteId === emp?.siteId) ?? parksFor[0] ?? '');
  const offerName = (id: string) => l(allOffers.find((o) => o.id === id)?.name) || id;
  const carParkName = (id: string) => carParks.find((c) => c.id === id)?.name ?? id;

  // Checks first (D5): asked again when the person, offer, dates, car park or feature change.
  const checkOffer = turn === 'request' ? offer?.id : turn === 'book' ? 'occasional' : turn === 'visitor' ? 'visitor' : undefined;
  const [check, setCheck] = useState<OnBehalfCheck | null>(null);
  useEffect(() => {
    let live = true;
    setCheck(null);
    if (!who || !checkOffer || !start) return;
    client
      .call('GET /api/desk/people/:id/check', {
        params: { id: who },
        query: {
          offerId: checkOffer,
          from: start,
          to: end,
          ...(park ? { carParkId: park } : {}),
          ...(feature && turn === 'request' ? { feature } : {}),
        },
      })
      .then((c) => live && setCheck(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, who, checkOffer, start, end, park, feature, turn]);

  const matches = useMemo(() => {
    const q = find.trim().toLowerCase();
    if (q.length < 2) return [];
    return Object.entries(staff.names)
      .filter(([id, name]) => name.toLowerCase().includes(q) || id.toLowerCase().includes(q))
      .slice(0, 8);
  }, [find, staff.names]);

  const pickFile = async (file: File | undefined) => {
    setUpError(null);
    if (!file || !who) return;
    const mimeType = (
      PROOF_MIMES.includes(file.type as ProofMime)
        ? file.type
        : /\.pdf$/i.test(file.name)
          ? 'application/pdf'
          : /\.png$/i.test(file.name)
            ? 'image/png'
            : /\.jpe?g$/i.test(file.name)
              ? 'image/jpeg'
              : ''
    ) as ProofMime;
    if (!mimeType) return setUpError(t('d.p2.file.badType'));
    if (file.size > MAX_PROOF_BYTES) return setUpError(t('d.p2.file.tooBig'));
    try {
      const f = await client.call('POST /api/files', {
        body: {
          fileName: file.name,
          mimeType,
          dataBase64: await readBase64(file),
          employeeId: who,
        },
      });
      setFiles((xs) => [...xs, { kind: 'other', fileName: f.fileName, fileId: f.fileId }]);
    } catch (e) {
      setUpError(t('c.error', { message: (e as Error).message }));
    }
  };

  const save = async (decide = false) => {
    setError(null);
    if (!who) return setError(t('d.p2.needed'));
    if (channel === 'none' && turn === 'note') return setError(t('d.p2.needed'));
    if (channel !== 'none' && !summary.trim()) return setError(t('d.p2.needed'));
    const offset = clock.state === 'ok' ? clock.data.now.slice(19) || '+01:00' : '+01:00';
    const body: Omit<ContactBody, 'channel'> = {
      employeeId: who,
      direction,
      summary: summary.trim(),
      ...(at ? { at: `${at}:00${offset}` } : {}),
      ...(files.length ? { files } : {}),
      ...(followUp ? { followUpOn: followUp } : {}),
    };
    const contact = channel === 'none' ? { id: linked || undefined } : await run('POST /api/desk/contacts', { body: { ...body, channel } }, { refresh: false });
    if (!contact) return;
    if (turn === 'note' && contact.id && who) {
      // Q3: the call is saved; offer what usually comes next, linked to it.
      refresh();
      setSavedCall(contact.id);
      return;
    }
    const params = { id: who };
    const done = (requestId?: string) => {
      refresh();
      if (requestId) location.hash = href('requests', requestId);
      onClose();
    };
    if (turn === 'note') return done();
    if (turn === 'request' && offer) {
      const r = await run('POST /api/desk/people/:id/requests', {
        params,
        body: {
          offerId: offer.id,
          ...(contact.id ? { contactId: contact.id } : {}),
          ...(offer.type === 'occasional' ? { dates: weekdays(start, end) } : { period: { from: start, to: end } }),
          ...(park ? { carParkId: park } : {}),
          ...(feature === 'accessible' ? { needs: { reducedMobility: true } } : feature === 'ev' ? { wishes: { ev: true } } : {}),
        },
      });
      if (r) done(decide ? r.id : undefined);
      return;
    }
    if (turn === 'release') {
      if (
        await run('POST /api/desk/people/:id/releases', {
          params,
          body: {
            dates: weekdays(start, end),
            ...(contact.id ? { contactId: contact.id } : {}),
          },
        })
      )
        done();
      return;
    }
    if (turn === 'book' || turn === 'visitor') {
      if (turn === 'visitor' && !visitor.trim()) return setError(t('d.p2.visitorNeeded'));
      if (
        await run('POST /api/desk/people/:id/bookings', {
          params,
          body: {
            carParkId: park,
            dates: weekdays(start, end),
            ...(contact.id ? { contactId: contact.id } : {}),
            ...(turn === 'visitor'
              ? {
                  visitor: visitor.trim(),
                  ...(plate.trim() ? { plate: plate.trim() } : {}),
                  ...(arrival ? { arrival } : {}),
                }
              : {}),
          },
        })
      )
        done();
    }
  };

  const name = who ? (staff.names[who] ?? (emp ? `${emp.firstName} ${emp.lastName}` : who)) : '';
  if (grantFor && emp) return <DirectGrant employee={emp} contactId={grantFor} onClose={onClose} />;
  if (savedCall) {
    const pick = (n: Next) => {
      if (n === 'grant') return setGrantFor(savedCall);
      if (n === 'write') {
        onClose();
        location.hash = href('people', who, 'conversation');
        return;
      }
      setLinked(savedCall);
      setSavedCall(null);
      setChannel('none');
      setTurn(n);
    };
    return (
      <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="p2-title" onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="call-next">
          <h2 id="p2-title" style={{ margin: 0, fontSize: 18 }}>
            {t('d.p2.titleFor', { name })}
          </h2>
          <p className="dk-note" role="status" style={{ margin: 0 }}>
            <b>{t('d.saved')}</b>
          </p>
          <span className="pd-k">{t('d.pp.next')}</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {NEXT.map((n) => (
              <button key={n} type="button" className="pd-btn" onClick={() => pick(n)} disabled={readOnly || (hr && n !== 'request') || (n === 'grant' && !emp)} title={hr && n !== 'request' ? t('d.b5.hr.notHr') : undefined}>
                {t(`d.pp.next.${n}`)}
              </button>
            ))}
            <span style={{ flex: 1 }} />
            <button type="button" className="pd-btn pri" onClick={onClose}>
              {t('d.pp.done')}
            </button>
          </div>
        </div>
      </div>
    );
  }
  const action = turn !== 'note';
  return (
    <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dk-modal pd-card" role="dialog" aria-modal="true" aria-labelledby="p2-title" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: 12,
          }}
        >
          <h2 id="p2-title" style={{ margin: 0, fontSize: 18 }}>
            {turn !== 'note' ? t(`d.pp.new.${turn}`, { name }) : who ? t('d.p2.titleFor', { name }) : t('d.p2.title')}
            {emp ? <span className="pd-k"> · {emp.department}</span> : null}
          </h2>
          <button type="button" className="pd-btn dk-link" onClick={onClose} aria-label={t('d.p2.close')}>
            ✕
          </button>
        </div>

        {!employeeId ? (
          <div className="dk-field" role="group" aria-label={t('d.p2.who')}>
            <span className="pd-k">{t('d.p2.who')}</span>
            {who ? (
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <b>{name}</b> <span className="pd-k">{who}</span>
                <button
                  type="button"
                  className="pd-btn dk-link"
                  onClick={() => {
                    setWho('');
                    setFiles([]);
                  }}
                >
                  {t('d.p2.change')}
                </button>
              </span>
            ) : (
              <>
                <input
                  className="dk-input"
                  autoFocus
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && matches[0]) {
                      e.preventDefault();
                      setWho(matches[0][0]);
                    }
                  }}
                  placeholder={t('d.p2.whoHint')}
                />
                {matches.length ? (
                  <span style={{ display: 'flex', flexDirection: 'column' }}>
                    {matches.map(([id, n]) => (
                      <button key={id} type="button" className="dk-link-btn dk-list-item" onClick={() => setWho(id)}>
                        {n} <span className="pd-k">{id}</span>
                      </button>
                    ))}
                  </span>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {action ? null : (
          <>
            <div className="dk-grid2">
              <fieldset className="dk-plain" style={{ gap: 6 }}>
                <legend className="pd-k">{t('d.p2.channel')}</legend>
                <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {CHANNELS.map((c) => (
                    <button key={c} type="button" className="dk-chip" aria-pressed={channel === c} onClick={() => setChannel(c)}>
                      {t(`d.p2.ch.${c}`)}
                    </button>
                  ))}
                </span>
                <span style={{ display: 'flex', gap: 6 }} hidden={channel === 'none'}>
                  {(['in', 'out'] as const).map((d) => (
                    <button key={d} type="button" className="dk-chip" aria-pressed={direction === d} onClick={() => setDirection(d)}>
                      {t(`d.p2.dir.${d}`)}
                    </button>
                  ))}
                </span>
              </fieldset>
              <label className="dk-field" hidden={channel === 'none'}>
                <span className="pd-k">{direction === 'in' ? t('d.p2.received') : t('d.p2.sent')}</span>
                <DateTimeField className="dk-input" value={at} onChange={(e) => setAt(e.target.value)} />
              </label>
            </div>

            <label className="dk-field" hidden={channel === 'none'}>
              <span className="pd-k">{t('d.p2.summary')}</span>
              <textarea className="dk-input" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder={t('d.p2.summaryHint')} />
            </label>

            <div className="dk-grid2" hidden={channel === 'none'}>
              <div className="dk-field">
                <span className="pd-k">{t('d.p2.files')}</span>
                {files.map((f) => (
                  <span key={f.fileId ?? f.fileName}>
                    📎 {f.fileName}{' '}
                    <button type="button" className="pd-btn dk-link" onClick={() => setFiles((xs) => xs.filter((x) => x !== f))}>
                      {t('d.p2.remove')}
                    </button>
                  </span>
                ))}
                <input type="file" accept={PROOF_ACCEPT} disabled={!who || readOnly} aria-label={t('d.p2.attach')} onChange={(e) => void pickFile(e.target.files?.[0])} />
                <span className="pd-k">{t('d.p2.filesPrivate')}</span>
                {upError ? <span className="pd-error">{upError}</span> : null}
              </div>
              <label className="dk-field">
                <span className="pd-k">{t('d.p2.followUp')}</span>
                <DateField className="dk-input" value={followUp} min={today} onChange={(e) => setFollowUp(e.target.value)} />
              </label>
            </div>
          </>
        )}

        {action ? (
          <fieldset className="dk-fieldset">
            {who && action ? <LinkedCall employeeId={who} value={linked} onChange={setLinked} /> : null}
            {
              <div className="dk-grid2">
                {turn === 'request' ? (
                  <label className="dk-field">
                    <span className="pd-k">{t('d.p2.offer')}</span>
                    <select
                      className="pd-select"
                      value={offer?.id ?? ''}
                      onChange={(e) => {
                        setOfferId(e.target.value);
                        setFrom('');
                        setTo('');
                      }}
                    >
                      <option value="" disabled>
                        {t('d.r3.lc.pickOffer')}
                      </option>
                      {offers.map((o) => (
                        <option key={o.id} value={o.id}>
                          {l(o.name)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="dk-field">
                  <span className="pd-k">{t('d.p2.from')}</span>
                  <DateField className="dk-input" value={start} min={nextDay} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label className="dk-field">
                  <span className="pd-k">{t('d.p2.to')}</span>
                  <DateField className="dk-input" value={end} min={start} onChange={(e) => setTo(e.target.value)} />
                </label>
                {turn !== 'release' && parksFor.length ? (
                  <label className="dk-field">
                    <span className="pd-k">{t('d.p2.carPark')}</span>
                    <select className="pd-select" value={park} onChange={(e) => setCarParkId(e.target.value)}>
                      {parksFor.map((id) => (
                        <option key={id} value={id}>
                          {carParkName(id)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {turn === 'request' && offer?.carParkIds.length ? (
                  <label className="dk-field">
                    <span className="pd-k">{t('d.p2.feature')}</span>
                    <select className="pd-select" value={feature} onChange={(e) => setFeature(e.target.value as SpaceFeature | '')}>
                      <option value="">{t('d.p2.feature.none')}</option>
                      {FEATURES.map((f) => (
                        <option key={f} value={f}>
                          {t(`d.p2.feature.${f}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {turn === 'visitor' ? (
                  <label className="dk-field">
                    <span className="pd-k">{t('d.p2.visitor')}</span>
                    <input className="dk-input" value={visitor} onChange={(e) => setVisitor(e.target.value)} maxLength={80} />
                  </label>
                ) : null}
                {turn === 'visitor' ? (
                  <label className="dk-field">
                    <span className="pd-k">{t('d.b4.visitorPlate')}</span>
                    <input className="dk-input" value={plate} placeholder="VD 000 000" onChange={(e) => setPlate(e.target.value)} maxLength={20} style={{ width: 140 }} />
                    {plate.trim() && !plainPlate(plate) ? <span className="pd-error">{t('d.r3.lc.oddPlate')}</span> : null}
                  </label>
                ) : null}
                {turn === 'visitor' ? (
                  <label className="dk-field">
                    <span className="pd-k">{t('d.b8.arrival')}</span>
                    <TimeField className="dk-input" value={arrival} onChange={(e) => setArrival(e.target.value)} style={{ width: 90 }} />
                  </label>
                ) : null}
              </div>
            }
            {turn === 'request' && oddPlates.length ? <span className="pd-error">{t('d.r3.lc.oddPlateOnFile', { plate: oddPlates.join(', ') })}</span> : null}
            {turn !== 'request' && start ? <span className="pd-k">{t('d.p2.days', { n: weekdays(start, end).length })}</span> : null}
            {check ? (
              <div className="dk-note" aria-live="polite">
                <b>{t('d.p2.checks')}</b>
                <ul className="dk-sentences" style={{ margin: '4px 0 0' }}>
                  {check.lines.map((x, i) => (
                    <CheckLine key={i} line={x} offerName={offerName} carParkName={carParkName} />
                  ))}
                </ul>
              </div>
            ) : null}
          </fieldset>
        ) : null}

        {error ? <span className="pd-error">{error}</span> : null}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <button type="button" className="pd-btn" onClick={onClose}>
            {t('d.p2.cancel')}
          </button>
          {/* Q2: asking on their behalf goes through the rules; the desk decides with New > Grant. */}
          <button type="button" className="pd-btn pri" disabled={busy || readOnly || !who || (turn === 'request' && !offer)} onClick={() => void save(false)}>
            {turn === 'note' ? t('d.p2.save') : turn === 'request' ? t('d.p2.saveRequest') : t(`d.p2.save.${turn}`)}
          </button>
        </div>
      </div>
    </div>
  );
}

/** "＋ Log a call or e-mail", always one click away (shell); opens the dialog with no person picked. */
export function LogContactButton({ employeeId, className }: { employeeId?: string; className?: string }) {
  const { t } = useI18n();
  const parkingOff = useReadOnly();
  const hr = useIsHr();
  const readOnly = parkingOff && !hr;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className ?? 'pd-btn dk-small'} disabled={readOnly} title={readOnly ? t('d.ro.inline') : undefined} onClick={() => setOpen(true)}>
        {t('d.p2.open')}
      </button>
      {open ? <LogContact {...(employeeId ? { employeeId } : {})} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
