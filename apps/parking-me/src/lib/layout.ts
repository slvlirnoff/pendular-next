/**
 * Desktop layout (10 Dec 2026, "Employee app on a computer"): the same places and addresses on
 * every screen; only the layout follows the window width.
 *
 *   below 760 px     the phone app: 4 bottom tabs, the Me button top right
 *   760 to 1100 px   a sidebar of icons (rail) with 7 items: Ask for, Carpool and Messages get
 *                    their own item; screens stay one column
 *   1100 px and up   the sidebar with labels, and two panes where the phone opens a new screen
 */
import { useEffect, useState } from 'react';

export const WIDE = '(min-width: 760px)';
export const PANES = '(min-width: 1100px)';

function useMedia(q: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(q).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}

/** A computer (or a tablet across): the sidebar with its 7 items instead of the 4 bottom tabs. */
export const useWide = () => useMedia(WIDE);
/** Room for two panes: list on the left, the item on the right. */
export const usePanes = () => useMedia(PANES);
