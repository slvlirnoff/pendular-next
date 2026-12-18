/** The order status a customer sees on Me: an order whose lines all ended reads Refund pending, then Refunded. */
import { describe, expect, it } from 'vitest';
import { customerStatus } from '../src/shop.js';
import type { Basket } from '../src/domain/types.js';

const order = (tickets: object[], booking = 'confirmed') => ({ status: 'confirmed', segments: [{ kind: 'pass', booking: { status: booking }, tickets }] }) as unknown as Basket;

describe('customer order status', () => {
  it('keeps confirmed while a ticket is valid', () => {
    expect(customerStatus(order([{ fulfillmentId: 'f1', status: 'active' }]))).toBe('confirmed');
  });
  it('reads refund pending after an operator cancel, refunded once paid back or refunded in the shop', () => {
    expect(customerStatus(order([{ fulfillmentId: 'f1', status: 'cancelled', cancelledBy: 'operator', refundPending: { amount: 6000, currency: 'CHF' } }]))).toBe('refund_pending');
    expect(customerStatus(order([{ fulfillmentId: 'f1', status: 'cancelled', cancelledBy: 'operator', refunded: { amount: { amount: 6000, currency: 'CHF' }, by: 'support' } }]))).toBe('refunded');
    expect(customerStatus(order([{ fulfillmentId: 'f1', status: 'active' }], 'refunded'))).toBe('refunded');
  });
});
