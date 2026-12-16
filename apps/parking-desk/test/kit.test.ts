/** N0: the shared pieces' markup (parking-ui has no react-dom; its pure tests are in packages/parking-ui/test/kit.test.ts). */
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('location', { search: '?lang=en', hash: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { documentElement: {} });
});

describe('shared pieces (N0)', () => {
  const wrap = async (el: ReturnType<typeof h>) => {
    const { I18nProvider } = await import('@pareto/parking-ui');
    return renderToStaticMarkup(h(I18nProvider, { dicts: { fr: {}, en: {}, de: {}, it: {} } }, el));
  };
  it('ScreenHead keeps the screen id out of the text', async () => {
    const { ScreenHead } = await import('@pareto/parking-ui');
    const html = await wrap(h(ScreenHead, { id: 'A13', title: 'Person' }));
    expect(html).toContain('data-screen="A13"');
    expect(html.replace(/<[^>]+>/g, '')).toBe('Person');
  });
  it('Tabs are buttons, or links when items have an address', async () => {
    const { Tabs } = await import('@pareto/parking-ui');
    const b = await wrap(h(Tabs, { label: 'View', value: 'b', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', count: 3 }] }));
    expect(b).toContain('role="tablist"');
    expect(b).toMatch(/aria-selected="true"[^>]*><span>B<\/span><span class="pd-tabs-n">3/);
    const a = await wrap(h(Tabs, { label: 'View', value: 'a', items: [{ id: 'a', label: 'A', href: '#a' }, { id: 'b', label: 'B', href: '#b' }] }));
    expect(a).toContain('<a href="#a" aria-current="page">');
  });
  it('DataTable scrolls in its box and keeps numbers on one line', async () => {
    const { DataTable } = await import('@pareto/parking-ui');
    const html = await wrap(h(DataTable<{ id: string; chf: number }>, { rows: [{ id: 'R-00001', chf: -110 }], rowKey: (r) => r.id, columns: [{ key: 'id', head: 'Id', cell: (r) => r.id, nowrap: true }, { key: 'chf', head: 'CHF', cell: (r) => r.chf, num: true }], actions: () => [{ label: 'Open', href: '#r' }, { label: 'Refuse', onClick: () => {} }] }));
    expect(html).toContain('class="pd-tablebox"');
    expect(html).toContain('<td class="pd-nw">R-00001</td>');
    expect(html).toContain('<td class="num pd-nw">-110</td>');
    expect(html).toContain('aria-haspopup="menu"');
  });
  it('DateField shows dd.mm.yyyy and TimeField 24 h', async () => {
    const { DateField, TimeField } = await import('@pareto/parking-ui');
    const d = await wrap(h(DateField, { value: '2026-12-11', onChange: () => {} }));
    expect(d).toContain('value="11.12.2026"');
    expect(d).toContain('placeholder="dd.mm.yyyy"');
    const t = await wrap(h(TimeField, { value: '17:05', onChange: () => {} }));
    expect(t).toContain('value="17:05"');
  });
});
