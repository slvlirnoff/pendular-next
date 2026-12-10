/** N8: one line icon per tab (24 px grid, stroke follows the text colour). */
import type { TabId } from './nav.js';

const PATHS: Record<TabId | 'ask' | 'mine' | 'carpool' | 'messages', string> = {
  // A calendar page with today's dot.
  today: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm-1 5h16M8 3v4M16 3v4M12 15h.01',
  // A parking sign.
  benefits: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm5 13V8h3a2.5 2.5 0 0 1 0 5h-3',
  // A route between two points.
  commute: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm12-10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 15V9a3 3 0 0 1 3-3h4M18 9v6a3 3 0 0 1-3 3h-4',
  // A plus in a circle: ask for something new.
  ask: 'M12 8v8M8 12h8M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
  // The parking sign again: what I hold.
  mine: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm5 13V8h3a2.5 2.5 0 0 1 0 5h-3',
  // A car seen from the front.
  carpool: 'M5 17v-3l1.6-4.2A2 2 0 0 1 8.5 8.5h7a2 2 0 0 1 1.9 1.3L19 14v3H5Zm0-3h14M7.5 17v2M16.5 17v2',
  // A speech bubble.
  messages: 'M4 5h16v11H9l-5 4V5Z',
  // A briefcase.
  trips: 'M4 8h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm5 0V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18',
};

export function TabIcon({ tab }: { tab: keyof typeof PATHS }) {
  return (
    <svg className="me-tab-ic" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[tab]} />
    </svg>
  );
}
