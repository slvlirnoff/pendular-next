import { decodeEvent, type ReadEvent } from '@pareto/reach/wire';
import type { FieldRequest } from '@pareto/reach/types';

export interface Place {
  name: string;
  detail?: string;
  kind: 'stop' | 'address' | 'place' | 'point';
  lat: number;
  lon: number;
}

/** Stops, addresses and places as they are typed: the search of Paths. Posted, so that what is typed stays out of the logs. */
export async function searchPlaces(text: string, lang: string, signal?: AbortSignal): Promise<Place[]> {
  const res = await fetch('/api/paths/places', { method: 'POST', body: new URLSearchParams({ q: text, lang }), signal });
  if (!res.ok) throw new Error(`places: ${res.status}`);
  return (await res.json()) as Place[];
}

/**
 * Asks for the field of a site and reads the computation as it comes: progress, hectares, the
 * field. Resolves when the stream ends; rejects when the server cannot be reached.
 */
export async function streamField(req: FieldRequest, on: (e: ReadEvent) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch('/api/prisme/field', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal });
  if (!res.ok || !res.body) {
    const message = res.status === 400 ? (((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'request') : 'server';
    on({ t: 'error', message });
    return;
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) {
      rest += value;
      let nl: number;
      while ((nl = rest.indexOf('\n')) >= 0) {
        const line = rest.slice(0, nl);
        rest = rest.slice(nl + 1);
        if (line) on(decodeEvent(line));
      }
    }
    if (done) break;
  }
  if (rest.trim()) on(decodeEvent(rest));
}

/** Where the addresses of a list are, 100 at a time; null for those not found. Nothing is kept by the server. */
export async function locate(rows: string[], progress: (done: number) => void, signal?: AbortSignal): Promise<({ lat: number; lon: number } | null)[]> {
  const out: ({ lat: number; lon: number } | null)[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const res = await fetch('/api/prisme/locate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: rows.slice(i, i + 100) }), signal });
    if (!res.ok) throw new Error(`locate: ${res.status}`);
    out.push(...((await res.json()) as { places: ({ lat: number; lon: number } | null)[] }).places);
    progress(Math.min(rows.length, i + 100));
  }
  return out;
}
