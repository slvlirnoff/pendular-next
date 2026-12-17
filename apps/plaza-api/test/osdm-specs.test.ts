/** Passenger specifications Plaza sends: the on-demand operator gets the SwissPass number read from SwissPass (x-swisspass), SBB does not. */
import { describe, expect, it } from 'vitest';
import { passengerSpecs } from '../src/partners/osdm.js';
import type { Traveller } from '../src/domain/types.js';

const anna: Traveller = { id: 'T1', firstName: 'Anna', lastName: 'Keller', birthDate: '1984-03-02', card: 'half-fare', cardFrom: { issuer: 'swisspass', number: '508-114-772' } };
const mia: Traveller = { id: 'T2', firstName: 'Mia', lastName: 'Keller', birthDate: '2016-06-21', card: 'none' };

describe('passengerSpecs', () => {
  it('passes the SwissPass number to the operator only, and only when read from SwissPass', () => {
    const [a, m] = passengerSpecs([anna, mia], '2026-12-18', true) as (Record<string, unknown>)[];
    expect(a!['x-swisspass']).toBe('508-114-772');
    expect(m!['x-swisspass']).toBeUndefined();
    expect((passengerSpecs([anna], '2026-12-18', false)[0] as Record<string, unknown>)['x-swisspass']).toBeUndefined();
  });
});
