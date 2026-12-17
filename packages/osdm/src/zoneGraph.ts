/** Fare zones as a road graph (each zone lists the zones next to it). No I/O: the shop's web page uses it too. */
export interface GraphZone { id: string; next: string[] }

/**
 * The zones asked plus the zones between them, so a pass is one stretch of road: Göschenen + Realp / Zumdorf
 * also takes Andermatt / Hospental (no ride can reach Realp from Göschenen without it). Unknown ids are dropped;
 * the result keeps the order of `zones`.
 */
export function connectZones(ids: readonly string[], zones: readonly GraphZone[]): string[] {
  const by = new Map(zones.map((z) => [z.id, z]));
  const want = [...new Set(ids)].filter((id) => by.has(id));
  if (want.length < 2) return want;
  const have = new Set([want[0]!]);
  for (;;) {
    const missing = want.filter((id) => !have.has(id));
    if (!missing.length) break;
    // Shortest road from the zones held so far to the nearest zone still missing.
    const prev = new Map<string, string>([...have].map((id) => [id, '']));
    const queue = [...have];
    let hit: string | undefined;
    while (queue.length && !hit) {
      const c = queue.shift()!;
      for (const n of by.get(c)!.next) {
        if (prev.has(n) || !by.has(n)) continue;
        prev.set(n, c);
        if (missing.includes(n)) { hit = n; break; }
        queue.push(n);
      }
    }
    if (!hit) { for (const id of missing) have.add(id); break; }
    for (let c = hit; c && !have.has(c); c = prev.get(c)!) have.add(c);
  }
  return zones.map((z) => z.id).filter((id) => have.has(id));
}
