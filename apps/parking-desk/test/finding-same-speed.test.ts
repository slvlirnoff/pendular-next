import { describe, expect, it } from 'vitest';
import type { Finding } from '@pareto/parking/contract';
import { sentenceKey } from '../src/reports/Findings.js';
import { REPORT_DICTS } from '../src/reports/i18n.js';

const f = (id: string, extra: number) => ({ id, facts: { n: 6, t: 2.7, extra, km: 5.3, max: 46 } }) as unknown as Finding;

describe('a limit learned as 0 min', () => {
  it('reads "no slower than the car", not "at most 0 min slower"', () => {
    expect(sentenceKey(f('bike', 0))).toBe('r.fd.bike.sentenceSame');
    expect(sentenceKey(f('ptInReach', 0))).toBe('r.fd.ptInReach.sentenceSame');
    expect(sentenceKey(f('bike', 4))).toBe('r.fd.bike.sentence');
    expect(sentenceKey(f('shortWalk', 0))).toBe('r.fd.shortWalk.sentence');
    for (const lang of Object.keys(REPORT_DICTS)) {
      const s = (REPORT_DICTS as Record<string, Record<string, string>>)[lang];
      expect(s['r.fd.bike.sentenceSame']).not.toContain('{extra}');
      expect(s['r.fd.ptInReach.sentenceSame']).toContain('{max}');
    }
  });
});
