import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPartners, waitFor } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18200); });
afterAll(async () => { await p.close(); });

describe('Stripe mock with the official SDK', () => {
  it('creates a checkout, pays on the hosted page, and sends webhooks the SDK verifies; refunds', async () => {
    const stripe = new Stripe('sk_test_mock_plaza', { host: '127.0.0.1', port: 18202, protocol: 'http' });
    const s = await stripe.checkout.sessions.create({
      mode: 'payment', client_reference_id: 'B-PAY1', metadata: { basket_id: 'B-PAY1' },
      success_url: 'http://localhost:5177/paid?session={CHECKOUT_SESSION_ID}', cancel_url: 'http://localhost:5177/basket',
      line_items: [
        { quantity: 1, price_data: { currency: 'chf', unit_amount: 3320, product_data: { name: 'Train ticket' } } },
        { quantity: 1, price_data: { currency: 'chf', unit_amount: 800, product_data: { name: 'mybuxi ride' } } },
      ],
    });
    expect(s.amount_total).toBe(4120);
    expect(s.url).toContain('/pay/cs_test_');
    // Declined first (the console's decline_all switch: the page takes only the demo card).
    await fetch(`${p.url(0)}/faults`, { method: 'POST', body: JSON.stringify({ partner: 'stripe', name: 'decline_all', value: true }) });
    let r = await fetch(s.url!, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    expect(r.headers.get('location')).toContain('error=declined');
    await fetch(`${p.url(0)}/faults`, { method: 'POST', body: JSON.stringify({ partner: 'stripe', name: 'decline_all', value: false }) });
    // Then pays.
    r = await fetch(s.url!, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    expect(r.headers.get('location')).toBe(`http://localhost:5177/paid?session=${s.id}`);
    const done = await stripe.checkout.sessions.retrieve(s.id);
    expect(done).toMatchObject({ status: 'complete', payment_status: 'paid' });
    const hook = await waitFor(() => p.received.find((x) => x.body.includes('checkout.session.completed')));
    const ev = stripe.webhooks.constructEvent(hook.body, hook.headers['stripe-signature']!, 'whsec_mock_plaza');
    expect(ev.type).toBe('checkout.session.completed');
    expect((ev.data.object as Stripe.Checkout.Session).client_reference_id).toBe('B-PAY1');
    expect(p.received.some((x) => x.body.includes('payment_intent.payment_failed'))).toBe(true);
    const refund = await stripe.refunds.create({ payment_intent: done.payment_intent as string, amount: 800 });
    expect(refund.status).toBe('succeeded');
    await waitFor(() => p.received.find((x) => x.body.includes('charge.refunded')));
    await expect(stripe.refunds.create({ payment_intent: done.payment_intent as string, amount: 5000 })).rejects.toThrow(/Refund amount/);
  });

  it('refuses a missing or live key', async () => {
    const stripe = new Stripe('sk_live_nope', { host: '127.0.0.1', port: 18202, protocol: 'http' });
    await expect(stripe.checkout.sessions.retrieve('cs_test_x')).rejects.toThrow(/Invalid API Key/);
  });
});
