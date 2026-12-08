import { describe, expect, it } from 'vitest';
import { Calls } from '../src/calls.js';
import { Feed } from '../src/feeds.js';

describe('Calls', () => {
  it('notes how calls went: answered, answered with nothing, failed', () => {
    let t = Date.parse('2026-12-08T08:00:00Z');
    const calls = new Calls(() => t);
    calls.answered(120);
    t += 60_000;
    calls.answered(80, true);
    t += 60_000;
    calls.failed('HTTP 503', 15_000);
    expect(calls.state).toMatchObject({
      calls: 3,
      ok: 1,
      empty: 1,
      errors: 1,
      lastOkAt: '2026-12-08T08:00:00.000Z',
      // Nothing published for a train is still an answer of the service.
      lastAnswerAt: '2026-12-08T08:01:00.000Z',
      lastErrorAt: '2026-12-08T08:02:00.000Z',
      lastError: 'HTTP 503',
      lastMs: 15_000,
      recent: ['ok', 'empty', 'error'],
    });
  });

  it('keeps the last twenty', () => {
    const calls = new Calls();
    for (let i = 0; i < 25; i++) calls.answered(1);
    calls.failed('x', 1);
    expect(calls.state.recent).toHaveLength(20);
    expect(calls.state.recent.at(-1)).toBe('error');
    expect(calls.state.calls).toBe(26);
  });
});

describe('Feed', () => {
  it('says when it was last asked for, by timetable year: that MOTIS takes it', async () => {
    let t = Date.parse('2026-12-08T08:00:00Z');
    const feed = new Feed({ name: 'gtfs-rt', upstream: 'https://example.invalid/rt', token: 'k' }, { minIntervalS: 30, maxStaleS: 300, now: () => new Date(t), log: () => {}, fetch: (async () => new Response(Uint8Array.from([0x0a, 0x00]))) as typeof fetch });
    await feed.get('j27');
    t += 20_000;
    await feed.get('j26');
    expect(feed.state.askedAt).toEqual({ j27: '2026-12-08T08:00:00.000Z', j26: '2026-12-08T08:00:20.000Z' });
    expect(feed.state.fetches).toBe(1);
  });
});
