/** Sim run 5 (T-005, Claire): after "Remind now" the campaign tab showed "Unsaved changes" though nothing was edited. */
import { describe, expect, it } from 'vitest';
import { shownDraft } from '../src/lib/draft.js';

const before = { dates: [{ id: 'reminder-3', on: '2026-12-10' }, { id: 'close', on: '2026-12-14' }] };
const after = { dates: [{ id: 'reminder-3', on: '2026-12-10' }, { id: 'reminder-now', on: '2026-12-14' }, { id: 'close', on: '2026-12-14' }] };

describe('shownDraft', () => {
  it('nothing edited: shows the saved campaign as reloaded, never unsaved', () => {
    expect(shownDraft(null, before)).toEqual({ draft: before, dirty: false });
    // The reload after a reminder adds a dated line: still nothing to save.
    expect(shownDraft(null, after)).toEqual({ draft: after, dirty: false });
  });
  it('an edit is unsaved until it matches the saved campaign', () => {
    const moved = { dates: [{ id: 'reminder-3', on: '2026-12-10' }, { id: 'close', on: '2026-12-15' }] };
    expect(shownDraft(moved, before)).toEqual({ draft: moved, dirty: true });
    expect(shownDraft({ ...before }, before).dirty).toBe(false);
  });
});
