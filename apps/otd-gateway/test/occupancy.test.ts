import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Occupancy } from '../src/occupancy.js';
import { ZipFile } from '../src/zip.js';

/** A ZIP archive as the forecast comes: deflated JSON files under a folder per day. */
function zip(files: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const n = Buffer.from(name);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(Buffer.byteLength(text), 22);
    h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(Buffer.byteLength(text), 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    local.push(h, n, data);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

const section = (from: string, first: string, second: string) => ({
  departureStationId: from,
  expectedDepartureOccupancies: [
    { fareClass: 'firstClass', occupancyLevel: first },
    { fareClass: 'secondClass', occupancyLevel: second },
  ],
});
const day = {
  trains: [
    // Genève – Lausanne – Fribourg – Bern
    { trainNumber: '727', sections: [section('8501008', 'manySeatsAvailable', 'manySeatsAvailable'), section('8501120', 'manySeatsAvailable', 'fewSeatsAvailable'), section('8504100', 'fewSeatsAvailable', 'standingRoomOnly'), section('8507000', 'unknown', 'unknown')] },
  ],
};

async function forecast() {
  const dir = mkdtempSync(join(tmpdir(), 'occ-'));
  const path = join(dir, 'occ.zip');
  writeFileSync(path, zip({ '2026-12-07/operator-11.json': JSON.stringify(day), '2026-12-07/operator-33.json': JSON.stringify({ trains: [] }) }));
  const o = new Occupancy(path, { url: 'http://unused', maxAgeH: 1e6, keepDays: 2, log: () => {} });
  await o.refresh();
  return o;
}

describe('occupancy forecast', () => {
  it('reads one file out of a ZIP archive', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    writeFileSync(join(dir, 'a.zip'), zip({ 'x/a.json': '{"a":1}', 'x/b.json': '{"b":2}' }));
    const z = await ZipFile.open(join(dir, 'a.zip'));
    expect((await z.read('x/b.json')).toString()).toBe('{"b":2}');
    await z.close();
  });

  it('gives a ride the highest level of the sections it travels, by class', async () => {
    const o = await forecast();
    const [lsnFri, lsnBern, gvaLsn] = await o.lookup([
      { date: '2026-12-07', operator: '11', train: '727', from: '8501120', to: '8504100' },
      { date: '2026-12-07', operator: '11', train: '727', from: '8501120', to: '8507000' },
      { date: '2026-12-07', operator: '11', train: '727', from: '8501008', to: '8501120' },
    ]);
    expect(lsnFri).toEqual({ first: 'low', second: 'medium' });
    expect(lsnBern).toEqual({ first: 'medium', second: 'high' });
    expect(gvaLsn).toEqual({ first: 'low', second: 'low' });
  });

  it('knows nothing of another day, another operator, a station the train does not call at', async () => {
    const o = await forecast();
    expect(
      await o.lookup([
        { date: '2026-12-08', operator: '11', train: '727', from: '8501120' },
        { date: '2026-12-07', operator: '33', train: '727', from: '8501120' },
        { date: '2026-12-07', operator: '11', train: '727', from: '8500010' },
      ]),
    ).toEqual([null, null, null]);
  });

  it('lists the days and operators of the archive', async () => {
    const o = await forecast();
    expect(o.state.days).toEqual(['2026-12-07']);
    expect(o.state.operators).toEqual(['11', '33']);
  });
});
