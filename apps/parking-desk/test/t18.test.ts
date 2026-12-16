/** T18: desk words for messages, the shared thread words, and the composer's body. */
import { describe, expect, it } from 'vitest';
import { COMMON, translator } from '@pareto/parking-ui';
import { DICTS } from '../src/i18n.js';
import { messageBody, parseDays } from '../src/components/DeskMessages.js';

describe('T18 words', () => {
  it('the shared words are in COMMON, and the inbox why of a message translates', () => {
    for (const l of ['fr', 'en', 'de', 'it'] as const) {
      expect(COMMON[l]!['c.msg.title']).toBeTruthy();
      const t = translator(l, DICTS);
      expect(t('inbox.why.message', { excerpt: 'Hello' })).toContain('Hello');
      expect(t('c.msg.unread', { n: 2 })).toContain('2');
    }
  });
});

describe('T18 composer', () => {
  const offer = { carParkId: 'renens-lot', spaceId: ' -1/42 ', from: '2026-12-14', to: '2026-12-31', days: '' };
  it('reads typed days', () => {
    expect(parseDays('2026-12-15, 2026-12-14;nope 2026-12-15')).toEqual(['2026-12-14', '2026-12-15']);
  });
  it('builds each kind of body', () => {
    expect(messageBody('clarify', ' Still 06:00? ', 'other', offer)).toEqual({ kind: 'clarify', body: 'Still 06:00?' });
    expect(messageBody('askDocument', '', 'disabilityCard', offer)).toEqual({ kind: 'askDocument', body: '', document: 'disabilityCard' });
    expect(messageBody('offerSpace', 'Free', 'other', offer)).toEqual({ kind: 'offerSpace', body: 'Free', proposal: { carParkId: 'renens-lot', spaceId: '-1/42', period: { from: '2026-12-14', to: '2026-12-31' } } });
    // Days win over the period.
    expect(messageBody('offerSpace', '', 'other', { ...offer, spaceId: '', days: '2026-12-15' }).proposal).toEqual({ carParkId: 'renens-lot', dates: ['2026-12-15'] });
  });
});
