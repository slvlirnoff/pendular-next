/** Round campaign (Cyprien 15 Dec): only a request for the round's offer counts as "asked". */
import { describe, expect, it } from 'vitest';
import { askedSet } from '../src/contract/campaign.js';
import type { ParkingRequest, Round } from '../src/types.js';

const round = { id: 'RY', offerId: 'yearly', opensAt: '2026-10-01T08:00:00Z' } as Round;
const req = (id: string, x: Partial<ParkingRequest>) => ({ id, employeeId: id, offerId: 'yearly', status: 'submitted', createdAt: '2026-10-05T09:00:00Z', ...x }) as ParkingRequest;

describe('campaign: who has asked', () => {
  it('counts the round’s requests and the offer’s since it opened, not a day booking', () => {
    const asked = askedSet(round, [
      req('A', { roundId: 'RY' }),
      req('B', {}),
      req('C', { offerId: 'day', dates: ['2026-10-06'] }),
      req('D', { createdAt: '2026-09-01T09:00:00Z' }),
      req('E', { roundId: 'RY', status: 'cancelled' }),
    ]);
    expect([...asked].sort()).toEqual(['A', 'B']);
  });
});
