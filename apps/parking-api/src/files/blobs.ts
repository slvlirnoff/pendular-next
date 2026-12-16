/**
 * Where uploaded proof files keep their bytes (T11). The file records (owner, name, type) are in
 * the state (`files` collection); the bytes are here, outside the state and its store, so a
 * snapshot never carries megabytes of base64. Memory by default (tests, the browser); the server
 * keeps them on disk (./disk.ts, Node only).
 */
export interface FileBlobs {
  kind: 'memory' | 'disk';
  put(id: string, bytes: Uint8Array): Promise<void>;
  /** The bytes, or null when nothing was stored under that id. */
  get(id: string): Promise<Uint8Array | null>;
}

export function memoryBlobs(): FileBlobs {
  const m = new Map<string, Uint8Array>();
  return {
    kind: 'memory',
    put: async (id, bytes) => void m.set(id, bytes),
    get: async (id) => m.get(id) ?? null,
  };
}

/** File ids are ours ("F-E-0001-…", "S-P-3"), but never trust one in a path: letters, digits, dashes. */
export const safeFileId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(id);
