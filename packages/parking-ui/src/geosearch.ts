/**
 * Address search as the desk or the employee types, on the swisstopo search service (the official Swiss building
 * address register, free, no key, open to browsers). Shared by the desk and the employee app (T8).
 * Only the typed text goes out, never a name or an employee id.
 */
import type { LatLon } from '@pareto/parking';

export interface AddressHit extends LatLon {
  /** "Rue de Bourg 27, 1003 Lausanne" */
  label: string;
  /** Building address, postcode or municipality. */
  kind: 'address' | 'postcode' | 'town';
}

export const SWISSTOPO_SEARCH = 'https://api3.geo.admin.ch/rest/services/api/SearchServer';

interface Raw {
  attrs?: { label?: string; origin?: string; lat?: number; lon?: number };
}

const strip = (s: string) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

/** One answer row; null when it has no point or no label. */
export function parseHit(r: Raw): AddressHit | null {
  const a = r.attrs;
  if (!a || typeof a.lat !== 'number' || typeof a.lon !== 'number' || !a.label) return null;
  // Addresses come as "Rue de Bourg 27 <b>1003 Lausanne</b>": put a comma before the postcode.
  const bold = a.label.match(/<b>(.*?)<\/b>/);
  const left = strip(bold ? a.label.slice(0, bold.index) : a.label);
  const right = bold ? strip(bold[1]!) : '';
  const label = left && right ? `${left}, ${right}` : left || right;
  const kind = a.origin === 'zipcode' ? 'postcode' : a.origin === 'gg25' ? 'town' : 'address';
  return { label, kind, lat: Number(a.lat.toFixed(6)), lon: Number(a.lon.toFixed(6)) };
}

/** Up to 8 places for the text typed; addresses first, as the service ranks them. */
export async function searchAddress(text: string, signal?: AbortSignal, doFetch: typeof fetch = fetch): Promise<AddressHit[]> {
  const q = text.trim();
  if (q.length < 3) return [];
  const url = `${SWISSTOPO_SEARCH}?searchText=${encodeURIComponent(q)}&type=locations&origins=address,zipcode,gg25&limit=8&sr=4326`;
  const res = await doFetch(url, { signal });
  if (!res.ok) throw new Error(`swisstopo ${res.status}`);
  const body = (await res.json()) as { results?: Raw[] };
  const seen = new Set<string>();
  return (body.results ?? [])
    .map(parseHit)
    .filter((h): h is AddressHit => h !== null && !seen.has(h.label) && (seen.add(h.label), true));
}
