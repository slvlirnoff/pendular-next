import { open, type FileHandle } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

/** One file of a ZIP archive, as its central directory lists it. */
export type ZipEntry = { name: string; method: number; compressedSize: number; size: number; offset: number };

/**
 * Reads single files out of a ZIP archive without unpacking the rest: the occupancy forecast is
 * one archive of 465 JSON files (93 days, 5 operators, 136 MB packed, 5 GB unpacked) of which one
 * day is wanted at a time. Stored and deflated files; no ZIP64 (archives under 4 GB).
 */
export class ZipFile {
  private constructor(
    private readonly fh: FileHandle,
    readonly entries: Map<string, ZipEntry>,
  ) {}

  static async open(path: string): Promise<ZipFile> {
    const fh = await open(path, 'r');
    try {
      const { size } = await fh.stat();
      // The end of central directory record: 22 bytes, then a comment of up to 64 KiB.
      const tail = Buffer.alloc(Math.min(size, 22 + 0xffff));
      await fh.read(tail, 0, tail.length, size - tail.length);
      let eocd = -1;
      for (let i = tail.length - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === 0x06054b50) {
          eocd = i;
          break;
        }
      }
      if (eocd < 0) throw new Error(`${path}: not a ZIP archive`);
      const count = tail.readUInt16LE(eocd + 10);
      const dirSize = tail.readUInt32LE(eocd + 12);
      const dirOffset = tail.readUInt32LE(eocd + 16);
      const dir = Buffer.alloc(dirSize);
      await fh.read(dir, 0, dirSize, dirOffset);
      const entries = new Map<string, ZipEntry>();
      let p = 0;
      for (let n = 0; n < count; n++) {
        if (dir.readUInt32LE(p) !== 0x02014b50) throw new Error(`${path}: damaged central directory`);
        const method = dir.readUInt16LE(p + 10);
        const compressedSize = dir.readUInt32LE(p + 20);
        const size = dir.readUInt32LE(p + 24);
        const nameLen = dir.readUInt16LE(p + 28);
        const extraLen = dir.readUInt16LE(p + 30);
        const commentLen = dir.readUInt16LE(p + 32);
        const offset = dir.readUInt32LE(p + 42);
        const name = dir.toString('utf8', p + 46, p + 46 + nameLen);
        entries.set(name, { name, method, compressedSize, size, offset });
        p += 46 + nameLen + extraLen + commentLen;
      }
      return new ZipFile(fh, entries);
    } catch (e) {
      await fh.close();
      throw e;
    }
  }

  async read(name: string): Promise<Buffer> {
    const e = this.entries.get(name);
    if (!e) throw new Error(`${name}: not in the archive`);
    const head = Buffer.alloc(30);
    await this.fh.read(head, 0, 30, e.offset);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`${name}: damaged entry`);
    const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    const data = Buffer.alloc(e.compressedSize);
    await this.fh.read(data, 0, data.length, start);
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRawSync(data);
    throw new Error(`${name}: compression method ${e.method} not supported`);
  }

  close(): Promise<void> {
    return this.fh.close();
  }
}
