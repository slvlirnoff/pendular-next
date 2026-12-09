/** T11: the desk's proof viewer, its words and the amount to pay. */
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Proof } from '@pareto/parking';
import { PROOF_DICTS } from '../src/i18n/proofs.js';

beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('location', { search: '?lang=en', hash: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { documentElement: {} });
});

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const invoice: Proof = { id: 'P-3', kind: 'bikeInvoice', fileName: 'facture_velo.pdf', uploadedAt: '2026-12-08T19:02:00+01:00', fileId: 'S-P-3', fileUrl: '/api/files/S-P-3', mimeType: 'application/pdf' };
const bike = { type: 'bikeSubsidy' as const, subsidy: { capChf: 600, per: 'purchase' as const } };

describe('proof viewer words', () => {
  it('has every key, with the same placeholders, in the four languages', () => {
    const en = PROOF_DICTS.en!;
    for (const l of ['fr', 'de', 'it'] as const) {
      expect(Object.keys(PROOF_DICTS[l]!).sort()).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) expect(params(PROOF_DICTS[l]![k]!), `${l} ${k}`).toEqual(params(v));
    }
  });
});

describe('proof helpers', () => {
  it('lists request and appeal proofs once, appeal ones marked', async () => {
    const { proofsOf } = await import('../src/components/ProofViewer.js');
    const a = { ...invoice, id: 'A1', kind: 'shiftSchedule' as const };
    const list = proofsOf({ proofs: [invoice, a], appeal: { at: '', text: '', proofs: [a] } });
    expect(list.map((x) => [x.proof.id, x.fromAppeal])).toEqual([['P-3', false], ['A1', true]]);
  });
  it('reads Swiss amounts and builds the body', async () => {
    const { parseChf, factsBody } = await import('../src/components/ProofViewer.js');
    expect(parseChf("3'290.50")).toBe(3290.5);
    expect(parseChf('1290,5')).toBe(1290.5);
    expect(parseChf('abc')).toBeNull();
    expect(factsBody({ amount: '890', date: '2026-12-01', item: '', from: '2027-01-01', to: '2027-12-31' }, 'ptReceipt')).toEqual({ amountChf: 890, documentDate: '2026-12-01', item: null, coversPeriod: { from: '2027-01-01', to: '2027-12-31' } });
  });
  it('says what is paid and the cap', async () => {
    const { payLine } = await import('../src/components/ProofViewer.js');
    const t = (k: string, v: Record<string, string | number> = {}) => PROOF_DICTS.en![k]!.replace(/\{(\w+)\}/g, (_, x) => String(v[x]));
    expect(payLine({ chf: 600, beforeCapChf: 730, pct: 50, capChf: 600, capped: true }, 1460, 'en', t)).toMatch(/To pay: CHF 600 · 50% of CHF 1.460 = CHF 730 · capped at CHF 600/);
  });
});

describe('ProofViewer', () => {
  it('shows each document with its state, and the facts form for an invoice', async () => {
    const { I18nProvider, ApiProvider } = await import('@pareto/parking-ui');
    const { DICTS } = await import('../src/i18n.js');
    const { ProofViewer } = await import('../src/components/ProofViewer.js');
    const html = renderToStaticMarkup(
      h(ApiProvider, { defaultUser: 'desk-mobility', storageKey: 't', children: h(I18nProvider, { dicts: DICTS, children: h(ProofViewer, { request: { id: 'R-1', proofs: [{ ...invoice, amountChf: 3290, item: 'ebike' }, { ...invoice, id: 'P-4', kind: 'disabilityCard', fileName: 'card.jpg', fileUrl: undefined, fileId: undefined }] }, offer: bike }) }) }),
    );
    expect(html).toContain('Bike invoice');
    expect(html).toContain('to check');
    expect(html).toContain('What the document says');
    expect(html).toContain('To pay: CHF 600');
    expect(html).toContain('File name only');
  });
});
