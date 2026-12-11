/**
 * Layout review (11 Dec 2026, L0): spacing and type come from the shared classes (pd-stack, pd-row,
 * pd-cardhead, …), not from inline `style={{…}}`. Existing screens are cleaned as they are touched:
 * a file may only lower its count. When you remove inline styles, lower the file's number in
 * layout-inline-baseline.json (or run the line in that file's "how" field).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('location', { search: '?lang=en', hash: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { documentElement: {} });
});

const root = join(__dirname, '..', '..', '..');
const DIRS = ['apps/parking-desk/src', 'apps/parking-me/src', 'packages/parking-ui/src'];
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
  });

export function inlineCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of DIRS)
    for (const f of files(join(root, d))) {
      const n = (readFileSync(f, 'utf8').match(/style=\{\{/g) ?? []).length;
      if (n) out[relative(root, f)] = n;
    }
  return out;
}

describe('inline styles only go down (layout review L0)', () => {
  const base = JSON.parse(readFileSync(join(__dirname, 'layout-inline-baseline.json'), 'utf8')) as { counts: Record<string, number> };
  const now = inlineCounts();
  it('no file has more inline styles than its baseline (new files: none)', () => {
    const over = Object.entries(now)
      .filter(([f, n]) => n > (base.counts[f] ?? 0))
      .map(([f, n]) => `${f}: ${n} (baseline ${base.counts[f] ?? 0})`);
    expect(over).toEqual([]);
  });
});

describe('shared layout pieces render (layout review L0)', () => {
  const wrap = async (el: unknown) => {
    const { createElement: h } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { I18nProvider } = await import('@pareto/parking-ui');
    return renderToStaticMarkup(h(I18nProvider, { dicts: { fr: {}, en: {}, de: {}, it: {} } }, el as never));
  };
  it('FormActions puts Cancel before the main button', async () => {
    const { createElement: h } = await import('react');
    const { FormActions } = await import('@pareto/parking-ui');
    const html = await wrap(h(FormActions, { onCancel: () => {} }, h('button', { className: 'pd-btn pri' }, 'Save')));
    expect(html.indexOf('pd-btn pri')).toBeGreaterThan(html.indexOf('pd-btn"'));
  });
  it('FileInput never shows the browser words', async () => {
    const { createElement: h } = await import('react');
    const { FileInput } = await import('@pareto/parking-ui');
    const html = await wrap(h(FileInput, { onFiles: () => {} }));
    expect(html).toContain('pd-file-input');
    expect(html).not.toContain('No file chosen');
  });
  it('Segmented and FilterChips mark the chosen item', async () => {
    const { createElement: h } = await import('react');
    const { Segmented, FilterChips } = await import('@pareto/parking-ui');
    const seg = await wrap(h(Segmented, { label: 'View', value: 'b', onChange: () => {}, items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }));
    expect(seg).toContain('aria-checked="true"><span>B');
    const chips = await wrap(h(FilterChips, { label: 'Kind', value: ['b'], multi: true, onChange: () => {}, items: [{ id: 'a', label: 'A', count: 2 }, { id: 'b', label: 'B', count: 3 }] }));
    expect(chips).toContain('class="pd-chip on" aria-pressed="true"><span>B');
  });
  it('ScreenHead shows the way back and the status', async () => {
    const { createElement: h } = await import('react');
    const { ScreenHead, Crumb } = await import('@pareto/parking-ui');
    const html = await wrap(h(ScreenHead, { title: 'Grant', status: 'Current', crumb: h(Crumb, { items: [{ label: 'Grants', href: '#/grants' }, { label: 'G-00001' }] }) }));
    expect(html).toMatch(/pd-crumb.*Grants.*<h1>Grant<\/h1>.*Current/);
  });
});
