import { useEffect, useState } from 'react';
import type { Coach, CoachFeature, Formation, FormationAt, TripLeg } from '@pareto/paths/types';
import { formation as askFormation } from '../lib/api.js';
import { useI18n, type K, type T } from '../i18n/index.js';

const todayInZurich = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());

/** A coach as drawn: after it, whether one can pass to the next one drawn. */
type Drawn = { coach: Coach; gapAfter: boolean };

/**
 * The coaches along the platform, in the order of the train (the service gives them so at every
 * stop; it does not say which end goes first). Not turned to put sector A on the left: at a stop
 * without sectors it could not be, and the same train would look reversed from one stop to the
 * next. The sector letters follow, whichever way they run. A locomotive is left out, a no-entry
 * sign where one cannot pass from a coach to the next.
 */
export function drawnOrder(coaches: readonly Coach[]): Drawn[] {
  const out: Drawn[] = [];
  for (const c of coaches) {
    const prev = out[out.length - 1];
    if (c.kind === 'engine') {
      // A locomotive between two coaches: no passage through it.
      if (prev) prev.gapAfter = true;
      continue;
    }
    out.push({ coach: c, gapAfter: !!c.gapAfter });
  }
  return out;
}

/**
 * The train at the platform: where to stand for first class, the restaurant, bikes, wheelchair
 * spaces. At the stop where the traveller boards, and the one where they get off. Asked when a
 * connection is opened, for trains of today (the operators publish it for the day); nothing is
 * shown when the operator says nothing.
 */
export function FormationView({ leg }: { leg: TripLeg }) {
  const { t } = useI18n();
  const j = leg.journey;
  const from = leg.from.stopId;
  const can = leg.mode === 'rail' && !!j?.number && !!from && j.day === todayInZurich();
  const [f, setF] = useState<Formation | null>(null);
  const [at, setAt] = useState(0);
  useEffect(() => {
    setF(null);
    setAt(0);
    if (!can) return;
    const ac = new AbortController();
    askFormation(j!, from!, leg.to.stopId, ac.signal).then(setF, () => setF(null));
    return () => ac.abort();
  }, [can, j?.operator, j?.number, j?.day, from, leg.to.stopId]);
  const stop = Array.isArray(f?.stops) ? f!.stops[at] : undefined;
  if (!f || !stop || !Array.isArray(stop.coaches) || !stop.coaches.some((c) => c.kind !== 'engine')) return null;
  return (
    <div className="formation">
      <div className="formation-head">
        <span className="formation-title">{t('p.form.title')}</span>
        {f.stops.length > 1 && (
          <span className="stop-switch" role="group" aria-label={t('p.form.title')}>
            {f.stops.map((s, i) => (
              <button key={i} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
                {s.name}
              </button>
            ))}
          </span>
        )}
      </div>
      <Platform at={stop} />
      <p className="sr-only">{summary(stop.coaches, t)}</p>
    </div>
  );
}

function Platform({ at }: { at: FormationAt }) {
  const { t } = useI18n();
  const drawn = drawnOrder(at.coaches);
  // Grid: a column per coach, a narrow one between two coaches (the no-entry sign).
  const columns = drawn.map((_, i) => (i < drawn.length - 1 ? 'minmax(40px, 1fr) 12px' : 'minmax(40px, 1fr)')).join(' ');
  const col = (i: number) => 2 * i + 1;
  const sectors: { name: string; from: number; to: number }[] = [];
  drawn.forEach((d, i) => {
    const s = d.coach.sectors[0];
    if (!s) return;
    const last = sectors[sectors.length - 1];
    if (last?.name === s) last.to = i;
    else sectors.push({ name: s, from: i, to: i });
  });
  return (
    <div className="platform" aria-hidden="true">
      <div className="platform-grid" style={{ gridTemplateColumns: columns }}>
        {sectors.map((s) => (
          <span key={`${s.name}${s.from}`} className="platform-sector" style={{ gridColumn: `${col(s.from)} / ${col(s.to) + 1}`, gridRow: 1 }}>
            <span>{s.to > s.from ? t('p.form.sector', { s: s.name }) : s.name}</span>
          </span>
        ))}
        {drawn.map((d, i) => (
          <CoachBox key={i} coach={d.coach} column={col(i)} />
        ))}
        {drawn.map((d, i) =>
          d.gapAfter && i < drawn.length - 1 ? (
            <span key={`g${i}`} className="platform-gap" style={{ gridColumn: col(i) + 1, gridRow: 2 }} title={t('p.form.noPassage')}>
              <NoEntry />
            </span>
          ) : null,
        )}
        {drawn.map((d, i) => (
          <span key={`f${i}`} className="coach-features" style={{ gridColumn: col(i), gridRow: 3 }}>
            {FEATURE_ORDER.filter((x) => d.coach.features.includes(x) || (x === 'family' && d.coach.kind === 'family')).map((x) => (
              <FeatureIcon key={x} feature={x} />
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A coach: its class; the restaurant has a fork. (Occupancy is per train, said above the formation.) */
function CoachBox({ coach: c, column }: { coach: Coach; column: number }) {
  const { t } = useI18n();
  const cls = c.class === '12' ? '1/2' : c.class;
  return (
    <span className={coachClass(c)} style={{ gridColumn: column, gridRow: 2 }} title={coachTitle(c, t)}>
      {c.kind === 'restaurant' && <Fork />}
      {cls && <span className="coach-class">{cls}</span>}
    </span>
  );
}

const FEATURE_ORDER: CoachFeature[] = ['wheelchair', 'pram', 'lowFloor', 'bike', 'bikeReservation', 'family', 'business'];

function coachClass(c: Coach): string {
  return ['coach', `is-${c.kind}`, c.class === '1' || c.class === '12' ? 'is-first' : '', c.closed ? 'is-closed' : '', c.endsAt ? 'is-short' : ''].filter(Boolean).join(' ');
}

function coachTitle(c: Coach, t: T): string {
  const parts = [c.number ? t('p.form.coach', { n: c.number }) : '', c.class === '1' ? t('p.form.first') : c.class === '2' ? t('p.form.second') : c.class === '12' ? `${t('p.form.first')}, ${t('p.form.second')}` : ''];
  if (c.kind === 'restaurant') parts.push(t('p.form.restaurant'));
  for (const x of c.features) parts.push(t(`p.form.${x}` as K));
  if (c.closed) parts.push(t('p.form.closed'));
  if (c.endsAt) parts.push(t('p.form.endsAt', { stop: c.endsAt }));
  return parts.filter(Boolean).join(' · ');
}

/** "1st class, sectors A, B. Restaurant, sector B. …": the drawing, said in words. */
function summary(coaches: Coach[], t: T): string {
  const open = coaches.filter((c) => !c.closed && c.kind !== 'engine');
  const where = (pick: (c: Coach) => boolean) => [...new Set(open.filter(pick).flatMap((c) => c.sectors))].sort();
  const lines: [K, string[]][] = [
    ['p.form.first', where((c) => c.class === '1' || c.class === '12')],
    ['p.form.restaurant', where((c) => c.kind === 'restaurant' && !c.notServed)],
    ['p.form.bike', where((c) => c.features.includes('bike') || c.features.includes('bikeReservation'))],
    ['p.form.wheelchair', where((c) => c.features.includes('wheelchair'))],
    ['p.form.family', where((c) => c.kind === 'family' || c.features.includes('family'))],
  ];
  const short = [...new Set(open.filter((c) => c.endsAt).map((c) => c.endsAt!))];
  return [...lines.filter(([, s]) => s.length).map(([k, s]) => `${t(k)}, ${t('p.form.sectors', { list: s.join(', ') })}`), ...short.map((stop) => t('p.form.endsAt', { stop }))].join('. ');
}

// --- pictograms ---------------------------------------------------------------------------------
const icon = { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

function FeatureIcon({ feature }: { feature: CoachFeature }) {
  const { t } = useI18n();
  const title = t(`p.form.${feature}` as K);
  if (feature === 'lowFloor') return <b className="feature-nf" title={title}>NF</b>;
  return (
    <span className="feature" title={title}>
      {feature === 'wheelchair' && (
        <svg {...icon}>
          <circle cx="7" cy="2.6" r="1.2" fill="currentColor" stroke="none" />
          <path d="M7 4.5v4h3.5l1.8 3.5M7 6.5h3" />
          <path d="M5 7.4a3.6 3.6 0 1 0 5 4.4" />
        </svg>
      )}
      {feature === 'pram' && (
        <svg {...icon}>
          <path d="M2.5 3h1.5l1.2 6h7.3l1-4.5H9V3" />
          <circle cx="6" cy="12.5" r="1.3" />
          <circle cx="11.5" cy="12.5" r="1.3" />
        </svg>
      )}
      {(feature === 'bike' || feature === 'bikeReservation') && (
        <svg {...icon}>
          <circle cx="3.6" cy="10.5" r="2.7" />
          <circle cx="12.4" cy="10.5" r="2.7" />
          <path d="M3.6 10.5 6 6h5l1.4 4.5M6 6l2.2 4.5L11 6M5.4 4.5h1.8" />
          {feature === 'bikeReservation' && <text x="12.5" y="5" fontSize="6" fontWeight="700" fill="currentColor" stroke="none">R</text>}
        </svg>
      )}
      {feature === 'family' && (
        <svg {...icon}>
          <circle cx="5" cy="3" r="1.4" />
          <circle cx="11" cy="6" r="1.1" />
          <path d="M5 5.5v8M3 8h4M11 8v5.5M9.6 9.5h2.8" />
        </svg>
      )}
      {feature === 'business' && (
        <svg {...icon}>
          <rect x="2" y="5" width="12" height="8" rx="1.2" />
          <path d="M6 5V3.5h4V5M2 8.5h12" />
        </svg>
      )}
    </span>
  );
}

const NoEntry = () => (
  <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="6" fill="#d40000" />
    <rect x="2.4" y="5" width="7.2" height="2" fill="#fff" />
  </svg>
);

const Fork = () => (
  <svg width={12} height={14} viewBox="0 0 10 12" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" aria-hidden="true">
    <path d="M2.5 1v3.2a1.3 1.3 0 0 0 2.6 0V1M3.8 1v10M7.6 11V1c-1.3.6-1.8 2.2-1.8 3.8 0 1 .6 1.6 1.8 1.6" />
  </svg>
);
