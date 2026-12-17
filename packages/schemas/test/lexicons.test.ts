import { Lexicons } from '@atproto/lexicon';
import { describe, expect, it } from 'vitest';
import { NSID, type Alert, type Companion, type Pass, type Profile, type Ticket } from '../src/index.js';
import { LEXICONS } from '../src/lexicons.js';

const lex = new Lexicons(LEXICONS as never);
const at = '2026-12-17T16:00:00.000Z';

const ticket: Ticket = {
  $type: NSID.ticket,
  fulfillmentId: 'ff_abc123',
  provider: { id: 'mybuxi', name: 'mybuxi Gotthard', code: '9039' },
  bookingId: 'bk_1',
  bookingCode: 'MBX42',
  passenger: { ref: 'T2', firstName: 'Luca', lastName: 'Bianchi', account: 'acct:luca' },
  purchaser: { ref: 'purchaser', account: 'acct:anna' },
  kind: 'ride',
  summary: 'Ride Andermatt → Realp',
  legs: [{ from: 'Andermatt, Bahnhof', to: 'Realp', departure: at, arrival: at, mode: 'ondemand' }],
  price: { amount: 800, currency: 'CHF' },
  barcode: { format: 'qr', data: 'DEMO|9039|MBX42|ff_abc123' },
  controlNumber: 'A1B2C3D4',
  status: 'cancelled',
  cancelledBy: 'operator',
  cancelReason: 'passenger_hotline_cancel',
  issuedAt: at,
  statusChangedAt: at,
  extras: [{ $type: `${NSID.ticket}#rideStatus`, status: 'CANCELLED' }],
};

describe('shared schemas (Lexicon files)', () => {
  it('a ticket, a pass, a profile and a companion grant are valid records', () => {
    const pass: Pass = { $type: NSID.pass, issuer: { id: 'swisspass', name: 'SwissPass' }, kind: 'ga', number: 'GA-123', holder: { firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03' }, travelClass: 2, validFrom: at, validUntil: at, status: 'active', statusChangedAt: at };
    const profile: Profile = { $type: NSID.profile, firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', walkSpeed: 'slow', stepFree: true, savedPlaces: [{ name: 'Home', latE6: 46_633_000, lonE6: 8_594_000 }] };
    const companion: Companion = { $type: NSID.companion, grantee: 'acct:anna', scopes: ['booking_profile', 'passes', 'tickets_cobooked'], createdAt: at };
    expect(() => lex.assertValidRecord(NSID.ticket, ticket)).not.toThrow();
    expect(() => lex.assertValidRecord(NSID.pass, pass)).not.toThrow();
    expect(() => lex.assertValidRecord(NSID.profile, profile)).not.toThrow();
    expect(() => lex.assertValidRecord(NSID.companion, companion)).not.toThrow();
  });

  it('refuses floats for money and coordinates, and walk speeds outside the list', () => {
    expect(() => lex.assertValidRecord(NSID.ticket, { ...ticket, price: { amount: 8.5, currency: 'CHF' } })).toThrow();
    expect(() => lex.assertValidRecord(NSID.profile, { $type: NSID.profile, firstName: 'A', lastName: 'B', savedPlaces: [{ name: 'x', latE6: 46.6 }] })).toThrow();
    expect(() => lex.assertValidRecord(NSID.profile, { $type: NSID.profile, firstName: 'A', lastName: 'B', walkSpeed: 'very fast' })).toThrow();
  });

  it('a ticket needs its fulfillment id and status', () => {
    const { fulfillmentId: _f, ...rest } = ticket;
    expect(() => lex.assertValidRecord(NSID.ticket, rest)).toThrow();
  });

  it('extras are an open union: an operator extra the schema does not know passes', () => {
    expect(() => lex.assertValidRecord(NSID.ticket, { ...ticket, extras: [{ $type: 'ch.example.operator#note', code: 'x' }] })).not.toThrow();
  });

  it('alerts: a refund with its amount, a trip change, and a kind a wallet does not know yet', () => {
    const refund: Alert = { $type: NSID.alert, kind: 'refund_due', publisher: { id: 'plaza', name: 'Plaza' }, person: { firstName: 'Luca', lastName: 'Bianchi' }, summary: 'Ride Andermatt → Realp', amount: { amount: 800, currency: 'CHF' }, reason: 'passenger_hotline_cancel', subject: { ticket: 'ff_abc123', order: 'P-2026-0042' }, url: 'https://plaza-demo.example/account', createdAt: at };
    const trip: Alert = { $type: NSID.alert, kind: 'trip_changed', publisher: { id: 'mybuxi', name: 'mybuxi Gotthard', code: '9039' }, summary: 'Ride Andermatt → Realp', ride: { status: 'WINDOW_NARROWED', windowStart: at, windowEnd: at }, subject: { booking: 'bk_1' }, createdAt: at };
    expect(() => lex.assertValidRecord(NSID.alert, refund)).not.toThrow();
    expect(() => lex.assertValidRecord(NSID.alert, trip)).not.toThrow();
    expect(() => lex.assertValidRecord(NSID.alert, { ...trip, kind: 'seat_upgraded', text: 'You were moved to 1st class' })).not.toThrow();
    expect(() => lex.assertValidRecord(NSID.alert, { ...refund, amount: { amount: 8.5, currency: 'CHF' } })).toThrow();
    const { publisher: _p, ...noPublisher } = refund;
    expect(() => lex.assertValidRecord(NSID.alert, noPublisher)).toThrow();
  });
});
