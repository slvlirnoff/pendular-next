import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generate, serialize } from '../../../data/demo/synth.js';
import { DEMO_DIR } from '../src/node/loadFixtures.js';

describe('synthetic demo data', () => {
  it('is deterministic', () => {
    const a = generate({ employees: 40, hectareRadiusKm: 2 });
    const b = generate({ employees: 40, hectareRadiusKm: 2 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('the synthetic files on disk are what the generator writes (pnpm demo:synth)', () => {
    const files = generate();
    for (const [name, data] of Object.entries(files)) {
      const p = join(DEMO_DIR, name);
      expect(existsSync(p), name).toBe(true);
      const text = readFileSync(p, 'utf8');
      if (/"source":\s*"recorded"/.test(text.slice(0, 200))) continue;
      expect(text === serialize(name, data), `${name} differs: run pnpm demo:synth`).toBe(true);
    }
  });
});
