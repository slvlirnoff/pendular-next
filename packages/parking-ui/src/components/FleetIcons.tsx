/**
 * Fleet screens (11 Dec): one line icon per vehicle shape and per way of travelling, drawn on one
 * 32x24 grid in the text colour, so they line up in tables. Electric is a separate "EV" tag
 * (`EvTag`), never an icon of its own. Used by the desk's Fleet screen, vehicle page and report.
 */
import type { ReactElement } from 'react';
import type { FleetVehicleShape, TripMode } from '@pareto/parking';

const CAR = (
  <>
    <path d="M3 17v-4l3-5.2A2 2 0 0 1 7.8 7h13.3a2 2 0 0 1 1.6.8L26 12l2.4.8a1 1 0 0 1 .6.9V17" />
    <path d="M6 12h20" />
    <circle cx="9" cy="17.5" r="2.3" />
    <circle cx="23" cy="17.5" r="2.3" />
    <path d="M11.3 17.5h9.4M3 17.5h3.7M25.3 17.5H29" />
  </>
);
const PATHS: Record<FleetVehicleShape | 'train' | 'ownCar' | 'video' | 'partner', ReactElement> = {
  car: CAR,
  van: (
    <>
      <path d="M3 17.5V6a1 1 0 0 1 1-1h15v12.5" />
      <path d="M19 9h5l4 4.5v4" />
      <path d="M19 13h9" />
      <circle cx="8.5" cy="17.5" r="2.3" />
      <circle cx="23.5" cy="17.5" r="2.3" />
      <path d="M10.8 17.5h10.4M3 17.5h3.2M25.8 17.5H28" />
    </>
  ),
  ebike: (
    <>
      <circle cx="7" cy="16" r="4.5" />
      <circle cx="25" cy="16" r="4.5" />
      <path d="M7 16l5-8h9l4 8M12 8l4.5 8H7M21 8l-1.3-3H17M10 6h4" />
      <path d="M15 12.5l-1 2h2l-1 2" strokeWidth={1.3} />
    </>
  ),
  cargoBike: (
    <>
      <rect x="2" y="9" width="10" height="6" rx="1" />
      <circle cx="6" cy="18.5" r="2.5" />
      <circle cx="25" cy="16" r="4.5" />
      <path d="M8.5 18.5H16l4-8h2.5l2.5 5.5M16 18.5l-2-9.5h-2M20 10.5l-1-3h-2.5" />
    </>
  ),
  train: (
    <>
      <rect x="9" y="2.5" width="14" height="15" rx="3" />
      <path d="M9 10.5h14M13 21l2-3.5M19 21l-2-3.5" />
      <circle cx="12.5" cy="14" r="0.6" fill="currentColor" />
      <circle cx="19.5" cy="14" r="0.6" fill="currentColor" />
    </>
  ),
  ownCar: (
    <>
      <path d="M3 17v-4l3-5.2A2 2 0 0 1 7.8 7h13.3a2 2 0 0 1 1.6.8L26 12l2.4.8a1 1 0 0 1 .6.9V17" />
      <circle cx="9" cy="17.5" r="2.3" />
      <circle cx="23" cy="17.5" r="2.3" />
      <path d="M11.3 17.5h9.4M3 17.5h3.7M25.3 17.5H29" />
      <path d="M13 12h6" strokeDasharray="1.5 2.2" />
    </>
  ),
  video: (
    <>
      <rect x="4" y="6" width="16" height="12" rx="2" />
      <path d="M20 10.5l7-3.5v10l-7-3.5" />
    </>
  ),
  partner: (
    <>
      {CAR}
      <path d="M14 3.5h4M16 1.5v4" />
    </>
  ),
};

function Icon({ name, size = 26, title }: { name: keyof typeof PATHS; size?: number; title?: string }) {
  return (
    <svg viewBox="0 0 32 24" width={size} height={(size * 24) / 32} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title} style={{ flex: 'none', color: 'var(--fleet-icon, #41618B)' }}>
      {title ? <title>{title}</title> : null}
      {PATHS[name]}
    </svg>
  );
}

/** A vehicle's shape: car, van, e-bike, cargo bike. */
export function VehicleIcon({ shape, size, title }: { shape: FleetVehicleShape; size?: number; title?: string }) {
  return <Icon name={shape} {...(size ? { size } : {})} {...(title ? { title } : {})} />;
}

const MODE_ICON: Record<TripMode, keyof typeof PATHS> = { pt: 'train', fleetCar: 'car', ownCar: 'ownCar', fleetBike: 'ebike', video: 'video', partner: 'partner' };

/** A way of travelling in the report's modes (train and bus, pool car, own car, pool bike, video call, partner). */
export function ModeIcon({ mode, size, title }: { mode: TripMode; size?: number; title?: string }) {
  return <Icon name={MODE_ICON[mode] ?? 'car'} {...(size ? { size } : {})} {...(title ? { title } : {})} />;
}

/** "EV" beside a name: an electric car or van. */
export function EvTag({ title }: { title?: string }) {
  return (
    <span title={title} style={{ display: 'inline-block', fontSize: 10.5, fontWeight: 700, color: 'var(--ok, #2F7D5B)', border: '1px solid currentColor', borderRadius: 4, padding: '0 4px', marginLeft: 5, verticalAlign: 1, lineHeight: 1.4 }}>
      EV
    </span>
  );
}
