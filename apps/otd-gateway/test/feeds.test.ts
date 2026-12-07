import { describe, expect, it } from 'vitest';
import { Feed } from '../src/feeds.js';

function setup(responses: (() => Response)[]) {
  let t = Date.parse('2026-12-07T14:00:00Z');
  const calls: RequestInit[] = [];
  const feed = new Feed(
    { name: 'gtfs-rt', upstream: 'https://example.invalid/la/gtfs-rt', token: 'k' },
    {
      minIntervalS: 30,
      maxStaleS: 300,
      now: () => new Date(t),
      log: () => {},
      fetch: (async (_url: string, init: RequestInit) => {
        calls.push(init);
        return responses.shift()!();
      }) as typeof fetch,
    },
  );
  return { feed, calls, advance: (s: number) => (t += s * 1000) };
}

const ok = (bytes: number[]) => () => new Response(Uint8Array.from(bytes));

describe('Feed', () => {
  it('asks upstream at most once per interval, with the key', async () => {
    const { feed, calls, advance } = setup([ok([0x0a, 0x00]), ok([0x0a, 0x00])]);
    await Promise.all([feed.get(), feed.get()]);
    advance(10);
    await feed.get();
    expect(calls).toHaveLength(1);
    expect((calls[0]!.headers as Record<string, string>).Authorization).toBe('Bearer k');
    advance(25);
    await feed.get();
    expect(calls).toHaveLength(2);
  });

  it('serves the last good copy while upstream fails, then says it has none', async () => {
    const { feed, advance } = setup([ok([0x0a, 0x00]), () => new Response('slow down', { status: 429 }), () => new Response('', { status: 500 })]);
    expect((await feed.get()).status).toBe(200);
    advance(60);
    const stale = await feed.get();
    expect(stale.status).toBe(200);
    expect(feed.state.lastError).toMatch(/429/);
    advance(300);
    expect((await feed.get()).status).toBe(503);
  });

  it("serves a year's part of the copy in hand, without asking again", async () => {
    // One trip update entity: trip_id ".ojp-x.j27".
    const tripId = [...new TextEncoder().encode('.ojp-x.j27')];
    const tripDesc = [0x0a, tripId.length, ...tripId];
    const update = [0x0a, tripDesc.length, ...tripDesc];
    const entity = [0x0a, 1, 0x61, 0x1a, update.length, ...update];
    const { feed, calls } = setup([ok([0x12, entity.length, ...entity])]);
    expect((await feed.get('j27')).body.length).toBe(entity.length + 2);
    expect((await feed.get('j26')).body.length).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('serves an empty feed without a key, and asks nobody', async () => {
    const feed = new Feed({ name: 'gtfs-sa', upstream: 'https://example.invalid' }, { minIntervalS: 30, maxStaleS: 300, fetch: (() => { throw new Error('called'); }) as typeof fetch });
    const s = await feed.get();
    expect(s.status).toBe(200);
    expect(s.body[0]).toBe(0x0a);
  });
});
