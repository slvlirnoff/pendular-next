import type { ReactNode } from 'react';
import './reports.css';
import { Occupancy } from './Occupancy.js';
import { Finance } from './Finance.js';
import { Insights } from './Insights.js';
import { Climate } from './Climate.js';
import { Payroll } from './Payroll.js';
import { ParkingUse } from './ParkingUse.js';

/** Desk screens A7 to A10, owned by W5: the shell (W4) mounts these by path. */
export const REPORT_SCREENS: Record<string, (p: { rest: string[] }) => ReactNode> = {
  // Dashboard: `#/occupancy/<car park>/gate` opens a car park and scrolls to its gate list.
  occupancy: ({ rest }) => <Occupancy key={rest.join('/')} carParkId={rest[0]} at={rest[1]} />,
  // Reports review U2 (14 Dec): parking use over a period.
  'parking-use': () => <ParkingUse />,
  finance: () => <Finance />,
  // P7: payroll month close (M8).
  payroll: () => <Payroll />,
  // Keyed by site, so a switch of site makes a fresh map.
  // No site in the path: Insights takes the configuration's default site, else the first (C1).
  insights: ({ rest }) => <Insights key={rest[0] ?? ''} siteId={rest[0] ?? ''} />,
  // G4: the climate report replaces Modal split; the old path still opens it.
  climate: () => <Climate />,
  'modal-split': () => <Climate />,
};
