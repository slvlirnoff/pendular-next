/** T11: proof helpers shared by the API, the fixture API and the desk. */
import { describe, expect, it } from 'vitest';
import { applyProofFacts, base64Size, fromBase64, payableFor, proofFactsProblem, samplePdf, sniffMime, textPdf, toBase64, withSampleFile } from '../src/proofs.js';
import type { Offer, Proof } from '../src/types.js';

const bike: Pick<Offer, 'type' | 'subsidy'> = { type: 'bikeSubsidy', subsidy: { capChf: 600, per: 'purchase', everyYears: 3, itemCaps: { bike: 300 } } };
const pt: Pick<Offer, 'type' | 'subsidy'> = { type: 'ptSubsidy', subsidy: { pct: 50, capChf: 600, per: 'year' } };
const proof: Proof = { id: 'P-3', kind: 'bikeInvoice', fileName: 'facture_velo.pdf', uploadedAt: '2026-12-08T19:02:00+01:00' };

describe('payableFor', () => {
  it('caps a bike at 300 and an e-bike at 600', () => {
    expect(payableFor(bike, { amountChf: 3290, item: 'ebike' })).toMatchObject({ chf: 600, capped: true, capChf: 600 });
    expect(payableFor(bike, { amountChf: 890, item: 'bike' })).toMatchObject({ chf: 300, capped: true, capChf: 300 });
    expect(payableFor(bike, { amountChf: 250, item: 'bike' })).toMatchObject({ chf: 250, capped: false });
  });
  it('takes the item caps from the offer (C1), none in code', () => {
    const noItemCaps: Pick<Offer, 'type' | 'subsidy'> = { type: 'bikeSubsidy', subsidy: { capChf: 600, per: 'purchase', everyYears: 3 } };
    expect(payableFor(noItemCaps, { amountChf: 890, item: 'bike' })).toMatchObject({ chf: 600, capped: true, capChf: 600 });
    const lower: Pick<Offer, 'type' | 'subsidy'> = { type: 'bikeSubsidy', subsidy: { capChf: 600, per: 'purchase', everyYears: 3, itemCaps: { bike: 200 } } };
    expect(payableFor(lower, { amountChf: 890, item: 'bike' })).toMatchObject({ chf: 200, capChf: 200 });
  });
  it('pays half a PT pass up to 600', () => {
    expect(payableFor(pt, { amountChf: 890 })).toMatchObject({ chf: 445, beforeCapChf: 445, pct: 50, capped: false });
    expect(payableFor(pt, { amountChf: 2080 })).toMatchObject({ chf: 600, beforeCapChf: 1040, capped: true });
  });
  it('is null without an amount or a subsidy', () => {
    expect(payableFor(pt, {})).toBeNull();
    expect(payableFor({ type: 'yearlyPermit' } as Offer, { amountChf: 10 })).toBeNull();
  });
});

describe('files', () => {
  it('knows a PDF, a PNG and a JPEG by their first bytes', () => {
    expect(sniffMime(textPdf([{ text: 'x', size: 10 }]))).toBe('application/pdf');
    expect(sniffMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(new Uint8Array([0x4d, 0x5a]))).toBeNull();
  });
  it('round-trips base64', () => {
    const b = new Uint8Array([0, 1, 2, 250, 255, 128]);
    expect(fromBase64(toBase64(b))).toEqual(b);
    expect(base64Size(toBase64(b))).toBe(b.length);
    expect(fromBase64('not base64!')).toBeNull();
  });
  it('makes a sample PDF with a correct cross-reference table', () => {
    const bytes = samplePdf({ proof, employee: { firstName: 'Nina', lastName: 'Rochat', home: { address: 'Rue X 1', postcode: '1000', town: 'Lausanne', quality: 'exact' } as never } });
    const s = new TextDecoder('latin1').decode(bytes);
    expect(s).toContain('Nina Rochat');
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const first = Number(/xref\n0 \d+\n0000000000 65535 f \n(\d{10})/.exec(s)![1]);
    expect(s.slice(first, first + 7)).toBe('1 0 obj');
  });
});

describe('proof facts', () => {
  it('attaches a sample file to a seeded proof once', () => {
    const p = withSampleFile(proof, (id) => `/api/files/${id}`);
    expect(p).toMatchObject({ fileId: 'S-P-3', fileUrl: '/api/files/S-P-3', mimeType: 'application/pdf', fileName: 'facture_velo.pdf' });
    expect(withSampleFile({ ...proof, fileName: 'card.jpg' }, (id) => id).fileName).toBe('card.pdf');
    expect(withSampleFile(p, () => 'other')).toBe(p);
  });
  it('sets, keeps and clears', () => {
    const a = applyProofFacts(proof, { amountChf: 100, item: 'bike' });
    expect(applyProofFacts(a, { item: null, documentDate: '2026-12-01' })).toMatchObject({ amountChf: 100, documentDate: '2026-12-01' });
    expect(applyProofFacts(a, { item: null }).item).toBeUndefined();
  });
  it('checks the body', () => {
    expect(proofFactsProblem({ amountChf: 10, documentDate: '2026-12-01', item: 'ptPass', coversPeriod: { from: '2027-01-01', to: '2027-12-31' } })).toBeNull();
    expect(proofFactsProblem({ amountChf: '10' })).toMatch(/amountChf/);
    expect(proofFactsProblem({ coversPeriod: { from: '2027-12-31', to: '2027-01-01' } })).toMatch(/coversPeriod/);
  });
});
