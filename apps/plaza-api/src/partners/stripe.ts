/**
 * Stripe Checkout through the official SDK. In the demo the SDK talks to the Stripe mock
 * (STRIPE_API_BASE, e.g. http://localhost:8802); with a real test key and no base it talks to Stripe.
 */
import Stripe from 'stripe';
import type { Basket } from '../domain/types.js';
import type { Log } from './http.js';

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  /** Absent = api.stripe.com */
  apiBase?: string;
  fetch?: typeof fetch;
}

export interface CheckoutLine {
  name: string;
  amount: number;
}

export function stripeGateway(cfg: StripeConfig, log: Log) {
  const u = cfg.apiBase ? new URL(cfg.apiBase) : null;
  const stripe = new Stripe(cfg.secretKey, {
    ...(u ? { host: u.hostname, port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)), protocol: u.protocol.replace(':', '') as 'http' | 'https' } : {}),
    httpClient: Stripe.createFetchHttpClient(cfg.fetch ?? fetch),
    maxNetworkRetries: 1,
  });
  const timed = async <T>(basketId: string, method: string, path: string, summary: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    try {
      const r = await fn();
      log({ source: 'stripe', direction: 'outbound', type: 'call', method, path, status: 200, ms: Date.now() - t0, summary, basketId });
      return r;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode ?? 599;
      log({ source: 'stripe', direction: 'outbound', type: 'call', method, path, status, ms: Date.now() - t0, summary: `${summary} failed`, basketId });
      throw e;
    }
  };
  return {
    async checkout(b: Basket, lines: CheckoutLine[], urls: { success: string; cancel: string }, email?: string) {
      const expires = b.holdUntil ? Math.floor(new Date(b.holdUntil).getTime() / 1000) : undefined;
      return timed(b.id, 'POST', '/v1/checkout/sessions', 'payment page opened', () =>
        stripe.checkout.sessions.create(
          {
            mode: 'payment',
            line_items: lines.map((l) => ({ quantity: 1, price_data: { currency: 'chf', unit_amount: l.amount, product_data: { name: l.name } } })),
            success_url: urls.success,
            cancel_url: urls.cancel,
            client_reference_id: b.id,
            metadata: { basket_id: b.id },
            ...(email ? { customer_email: email } : {}),
            // Stripe wants at least 30 minutes; the mock takes the hold as it is.
            ...(expires && cfg.apiBase ? { expires_at: expires } : {}),
            locale: b.lang,
          },
          { idempotencyKey: `${b.id}-checkout-${b.extended ?? 0}-${b.holdUntil ?? ''}` },
        ),
      );
    },
    session: (basketId: string, id: string) => timed(basketId, 'GET', `/v1/checkout/sessions/${id}`, 'payment read', () => stripe.checkout.sessions.retrieve(id)),
    expire: (basketId: string, id: string) => timed(basketId, 'POST', `/v1/checkout/sessions/${id}/expire`, 'payment page closed', () => stripe.checkout.sessions.expire(id)),
    refund: (basketId: string, paymentIntent: string, amount: number, key: string) =>
      timed(basketId, 'POST', '/v1/refunds', `refund CHF ${(amount / 100).toFixed(2)}`, () => stripe.refunds.create({ payment_intent: paymentIntent, amount }, { idempotencyKey: key })),
    /** Checks the Stripe-Signature header; throws when it does not match. */
    event: (raw: string, signature: string) => stripe.webhooks.constructEvent(raw, signature, cfg.webhookSecret),
  };
}
export type StripeGateway = ReturnType<typeof stripeGateway>;
