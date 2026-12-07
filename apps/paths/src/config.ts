/**
 * What an installation of Paths can set without touching the code: at build time, by
 * environment variables (VITE_PATHS_…).
 */
const env = import.meta.env as Record<string, string | undefined>;

function bounds(v: string | undefined): [[number, number], [number, number]] | null {
  const n = (v ?? '').split(',').map(Number);
  return n.length === 4 && n.every(Number.isFinite) ? [[n[0]!, n[1]!], [n[2]!, n[3]!]] : null;
}

export const CONFIG = {
  /** The section of the map shown first, "west,south,east,north": Switzerland by default. */
  bounds: bounds(env.VITE_PATHS_BOUNDS) ?? ([[5.85, 45.75], [10.6, 47.9]] as [[number, number], [number, number]]),
  /**
   * The address of a ticket shop for a connection (see `ticketUrl` in @pareto/paths/ticket for
   * its marks). Empty: no "Buy a ticket" button.
   */
  ticketUrl: env.VITE_PATHS_TICKET_URL ?? '',
  /** Where the search box widget opens the planner: this site by default. */
  plannerUrl: env.VITE_PATHS_PLANNER_URL ?? '',
} as const;

/** Stops of the timetable show on the map from this zoom. */
export const STOPS_MIN_ZOOM = 13;
/** A place chosen in the search is shown this close. */
export const PLACE_ZOOM = 16;
