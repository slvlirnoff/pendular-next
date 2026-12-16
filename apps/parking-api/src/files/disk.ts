/**
 * Proof files on the API's disk (T11), one file per id. Node only: server.ts loads it.
 * Directory: PARKING_FILES_DIR, else apps/parking-api/.files (git-ignored).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeFileId, type FileBlobs } from './blobs.js';

export const DEFAULT_FILES_DIR = fileURLToPath(new URL('../../.files/', import.meta.url));

export async function diskBlobs(dir = process.env.PARKING_FILES_DIR || DEFAULT_FILES_DIR): Promise<FileBlobs & { dir: string }> {
  await mkdir(dir, { recursive: true });
  const path = (id: string) => {
    if (!safeFileId(id)) throw new Error(`Not a file id: ${id}`);
    return join(dir, id);
  };
  return {
    kind: 'disk',
    dir,
    async put(id, bytes) {
      const p = path(id);
      await writeFile(`${p}.part`, bytes);
      await rename(`${p}.part`, p);
    },
    async get(id) {
      if (!safeFileId(id)) return null;
      try {
        return new Uint8Array(await readFile(path(id)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
  };
}
