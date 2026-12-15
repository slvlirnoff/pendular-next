/** R2: the bike subsidy form asks bike or e-bike and the invoice date; the request carries both. */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import type { MyOffer } from '@pareto/parking/contract';
import { routeOf } from '@pareto/parking';
import { bikeItems, emptyForm, missing, requestBody } from '../src/lib/offers.js';

const fx = loadFixtures();
const bike = fx.company.offers.find((o) => o.type === 'bikeSubsidy')!;
const m = { offer: bike, status: 'eligible', reasons: [], givesUp: [] } as MyOffer;
const TODAY = '2026-12-09';

describe('bike subsidy form (R2, A9-02)', () => {
  it('offers bike and e-bike with their caps', () => expect(bikeItems(bike)).toEqual([{ item: 'bike', cap: 300 }, { item: 'ebike', cap: 600 }]));
  it('asks what was bought', () => {
    const f = { ...emptyForm(bike, TODAY), proofs: [{ kind: 'bikeInvoice' as const, fileName: 'f.pdf', fileId: 'F1' }] };
    expect(missing(m, f)).toContain('m.form.miss.item');
    expect(missing(m, { ...f, item: 'ebike' })).toEqual([]);
  });
  it('sends the item and the invoice date; the period asks from today (the attribution starts on the decision day)', () => {
    const f = { ...emptyForm(bike, TODAY), item: 'ebike' as const, invoiceDate: '2026-11-30', proofs: [{ kind: 'bikeInvoice' as const, fileName: 'f.pdf', fileId: 'F1' }] };
    const b = requestBody(m, f, TODAY);
    expect(b.period).toEqual({ from: TODAY, to: '2029-12-08' });
    expect(b.proofs?.[0]).toMatchObject({ item: 'ebike', documentDate: '2026-11-30' });
  });
  it('the form promises what the API does: the desk checks the invoice first', () => expect(routeOf(bike)).toBe('deskChecksFirst'));
});
