/**
 * N8 (focus review, D2): the employee app's places. Four tabs (Today, Benefits, Commute, Work
 * trips) and the Me menu; a tab is a place, never a verb, and each action has one home that other
 * screens link to. Old addresses (#home, #book, #offers, #requests, #claims, #desk, …) still work:
 * `canonical` maps them to the new ones, and the app rewrites the address bar.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { href } from '@pareto/parking-ui';

export type TabId = 'today' | 'benefits' | 'commute' | 'trips';
export const TAB_IDS: TabId[] = ['today', 'benefits', 'commute', 'trips'];

export type BenefitsView = 'mine' | 'ask' | 'requests' | 'payments';
export type CommuteView = 'options' | 'carpool' | 'home' | 'day';

/** The new address of a path, old or new. Unknown paths go to Today. */
export function canonical(p: string[]): string[] {
  const [first = '', ...rest] = p;
  switch (first) {
    case '':
    case 'home':
      return ['today'];
    case 'today':
      return ['today', ...rest];
    case 'book':
      return ['today', 'days', ...rest];
    case 'offers':
      return ['benefits', 'ask', ...rest];
    case 'requests':
      return rest[0] === 'payments' ? ['benefits', 'payments'] : ['benefits', 'requests', ...rest];
    case 'payments':
      return ['benefits', 'payments'];
    case 'benefits':
      return ['benefits', ...rest];
    case 'commute':
      return ['commute', ...rest];
    case 'carpool':
      return ['commute', 'carpool', ...rest];
    case 'address':
      return ['commute', 'home', ...rest];
    case 'trips':
      return ['trips', ...rest];
    case 'claims':
      return ['trips', 'claims', ...rest];
    case 'me':
      return ['me', ...rest];
    case 'desk':
      return ['me', 'messages', ...rest];
    case 'changed':
    case 'settings':
    case 'survey':
    case 'week':
      return ['me', first, ...rest];
    default:
      return ['today'];
  }
}

/**
 * The sidebar of a computer (10 Dec desktop review): the four places, with Ask for, Carpool and
 * Messages as items of their own; their addresses are the phone's (#benefits/ask, #commute/carpool,
 * #me/messages), so a link works on both.
 */
export type SideId = 'today' | 'ask' | 'mine' | 'commute' | 'carpool' | 'trips' | 'messages';
export const SIDE_GROUPS: SideId[][] = [['today', 'ask', 'mine'], ['commute', 'carpool'], ['trips', 'messages']];

/** The sidebar item a (canonical) path belongs to; the Me menu's other pages belong to none. */
export function sideOf(p: string[]): SideId | null {
  const [first, sub] = p;
  if (first === 'benefits') return sub === 'ask' ? 'ask' : 'mine';
  if (first === 'commute') return sub === 'carpool' ? 'carpool' : 'commute';
  if (first === 'me') return sub === 'messages' ? 'messages' : null;
  return (first as SideId) ?? 'today';
}

/** Links to every place, so no screen spells an address by hand. */
export const to = {
  today: () => href('today'),
  tomorrow: () => href('today', 'next'),
  /** The calendar of other days: release (a permit holder) or book, from a date (`motorbike`: the motorbike days, R4). */
  days: (mode?: 'release' | 'book', date?: string) => href('today', 'days', ...(mode ? [mode] : []), ...(mode && date ? [date] : [])),
  mine: () => href('benefits', 'mine'),
  offers: () => href('benefits', 'ask'),
  offer: (id: string) => href('benefits', 'ask', id),
  requests: (id?: string) => href('benefits', 'requests', ...(id ? [id] : [])),
  /** A request with its appeal form open (11 Dec: from the card of a permit the desk ended or moved). */
  appeal: (id: string) => href('benefits', 'requests', id, 'appeal'),
  payments: () => href('benefits', 'payments'),
  commute: () => href('commute'),
  /** The trip of one day, with the other ways to go that day. */
  trip: (date: string) => href('commute', 'day', date),
  carpool: () => href('commute', 'carpool'),
  carpoolProfile: () => href('commute', 'carpool', 'profile'),
  address: () => href('commute', 'home', 'address'),
  vehicles: () => href('commute', 'home', 'vehicles'),
  trips: () => href('trips'),
  myTrips: () => href('trips', 'mine'),
  claims: () => href('trips', 'claims'),
  /** J2: the claims form opened on one trip ("Add a cost" on the trip). */
  addCost: (tripId: string) => href('trips', 'claims', 'add', tripId),
  /** Benefits without Ask for: what I hold (the sidebar's "My benefits"). */
  myBenefits: () => href('benefits', 'mine'),
  me: () => href('me'),
  messages: (topic?: string) => href('me', 'messages', ...(topic ? [topic] : [])),
  changed: (kind?: string) => href('me', 'changed', ...(kind ? [kind] : [])),
  settings: () => href('me', 'settings'),
  survey: () => href('me', 'survey'),
  /** SV3: confirm the usual week (asked after a change, or before an offer that needs it). */
  week: () => href('me', 'week'),
};

/**
 * The part of the address a screen reads, in the shape it had before N8: `['x', …rest]`, so a
 * screen that read `const [, id] = useHashPath()` reads `const [, id] = useScreenPath()`.
 */
const ScreenPath = createContext<string[]>([]);
export const ScreenPathProvider = ({ path, children }: { path: string[]; children: ReactNode }) => <ScreenPath.Provider value={path}>{children}</ScreenPath.Provider>;
export const useScreenPath = () => useContext(ScreenPath);

/** Scrolls to the element with this id once it is on the page (a link to a section of a screen). */
export function scrollToId(id: string | undefined) {
  if (!id) return;
  let tries = 0;
  const go = () => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ block: 'start' });
    else if (tries++ < 20) setTimeout(go, 100);
  };
  setTimeout(go, 0);
}
