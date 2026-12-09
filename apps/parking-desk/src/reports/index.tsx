import type { ReactNode } from 'react';
import { Occupancy } from './Occupancy.js';
import { Finance } from './Finance.js';
import { Insights } from './Insights.js';
import { ModalSplit } from './ModalSplit.js';

/** Desk screens A7 to A10, owned by W5: the shell (W4) mounts these by path. */
export const REPORT_SCREENS: Record<string, (p: { rest: string[] }) => ReactNode> = {
  occupancy: () => <Occupancy />,
  finance: () => <Finance />,
  insights: ({ rest }) => <Insights siteId={rest[0] ?? 'lausanne-hq'} />,
  'modal-split': () => <ModalSplit />,
};
