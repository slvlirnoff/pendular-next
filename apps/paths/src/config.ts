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
   * its marks). Empty: no "Buy a ticket" button. VITE_PATHS_PLAZA_URL ("http://localhost:5177"):
   * Plaza's basket, which books the trains and the shuttles of the connection together.
   */
  ticketUrl: env.VITE_PATHS_TICKET_URL || (env.VITE_PATHS_PLAZA_URL ? `${env.VITE_PATHS_PLAZA_URL.replace(/\/$/, '')}/basket/new?payload={payload}&lang={lang}` : ''),
  /**
   * The address of a ride in an on-demand zone in a shop (see `rideUrl` in @pareto/paths/ticket):
   * "Book a ride in this zone", "Book a ride from here". Empty: no such button. With
   * VITE_PATHS_PLAZA_URL (Plaza, the shop of the demonstration), both point to Plaza.
   */
  rideUrl: env.VITE_PATHS_RIDE_URL || (env.VITE_PATHS_PLAZA_URL ? `${env.VITE_PATHS_PLAZA_URL.replace(/\/$/, '')}/ride?zone={zone}&from={from}&fromName={fromName}&adults={adults}&children={children}&lang={lang}` : ''),
  /**
   * The shop Paths is part of (VITE_PATHS_PLAZA_URL): a bar on top with the shop's name and its
   * pages, so that planning and booking read as one site. Empty: Paths on its own.
   */
  shopUrl: (env.VITE_PATHS_PLAZA_URL ?? '').replace(/\/$/, ''),
  /**
   * The on-demand zones (GTFS-Flex ids) whose rides the shop sells, comma-separated
   * (VITE_PATHS_SHOP_ZONES). With Plaza: mybuxi Gotthard ("odv_31") by default. Elsewhere Plaza
   * sells trains only (see `shopSells`).
   */
  shopZones: (env.VITE_PATHS_SHOP_ZONES ?? (env.VITE_PATHS_PLAZA_URL ? 'odv_31' : '')).split(',').map((z) => z.trim()).filter(Boolean),
  /**
   * The region where the shop sells all public transport, "west,south,east,north"
   * (VITE_PATHS_SHOP_REGION): a trip that starts or ends in it, or within 3 km of it, is sold
   * whole; elsewhere trains only. With Plaza: the outline's box of mybuxi Gotthard by default.
   */
  shopRegion: bounds(env.VITE_PATHS_SHOP_REGION ?? (env.VITE_PATHS_PLAZA_URL ? '8.41433,46.54044,8.68641,46.75986' : '')),
  /** Where the search box widget opens the planner: this site by default. */
  plannerUrl: env.VITE_PATHS_PLANNER_URL ?? '',
} as const;

/** Stops of the timetable show on the map from this zoom. */
export const STOPS_MIN_ZOOM = 13;
/** A place chosen in the search is shown this close. */
export const PLACE_ZOOM = 16;
