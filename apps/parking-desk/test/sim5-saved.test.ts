/** Sim run 5 (T-001, Claire): right after a decision, A2 shows the request as the decide answer saved it. */
import { describe, expect, it } from 'vitest';
import type { RequestDetail } from '@pareto/parking/contract';
import { shownDetail } from '../src/lib/task.js';

const detail = (status: string): RequestDetail => ({ request: { id: 'R-01026', status } }) as unknown as RequestDetail;

describe('shownDetail', () => {
  it('shows the saved request while the reload has not landed (Attributed, not To check)', () => {
    const before = detail('needsCheck');
    const saved = { id: 'R-01026', lines: ['Attributed on appeal'], request: detail('granted').request, base: before };
    expect(shownDetail(before, saved).request.status).toBe('granted');
  });
  it('shows the reloaded data once it lands, and ignores another request or a save without answer', () => {
    const before = detail('needsCheck');
    const after = detail('granted');
    expect(shownDetail(after, { id: 'R-01026', lines: [], request: detail('waitlisted').request, base: before })).toBe(after);
    expect(shownDetail(before, { id: 'R-09999', lines: [], request: detail('granted').request, base: before })).toBe(before);
    expect(shownDetail(before, { id: 'R-01026', lines: [], base: before })).toBe(before);
    expect(shownDetail(before, null)).toBe(before);
  });
});
