import { describe, expect, it } from 'vitest';
import { CATEGORY_OF_TYPE, TYPES_OF_CATEGORY, categoryOf, categoryOn, countsInQuota, handlersOf, modulesOfOffer, onPayroll, requestFieldsOf, taxiStateOf } from '../src/contract/categories.js';
import { KIND_DEFAULTS } from '../src/contract/offerDefaults.js';
import { moduleRefusal } from '../src/contract/modules.js';
import { modulesOf } from '../src/config.js';
import type { OfferType } from '../src/types.js';

describe('offer categories (JM task 2)', () => {
  it('gives every type a default category, and every type a home in a setup screen', () => {
    for (const t of Object.keys(KIND_DEFAULTS) as OfferType[]) {
      expect(CATEGORY_OF_TYPE[t], t).toBeTruthy();
      expect(Object.values(TYPES_OF_CATEGORY).some((ts) => ts.includes(t)), t).toBe(true);
    }
    expect(categoryOf({ type: 'yearlyPermit' })).toBe('commute');
    expect(categoryOf({ type: 'ptSubsidy' })).toBe('commute');
    expect(categoryOf({ type: 'visitor' })).toBe('operations');
    expect(categoryOf({ type: 'workDay' })).toBe('business');
    expect(categoryOf({ type: 'taxi' })).toBe('operations');
  });

  it('lets only a generic request pick its category', () => {
    expect(categoryOf({ type: 'genericRequest' })).toBe('business');
    expect(categoryOf({ type: 'genericRequest', category: 'operations' })).toBe('operations');
    expect(categoryOf({ type: 'yearlyPermit', category: 'business' })).toBe('commute');
  });

  it('keeps business and operations off payroll and work days out of the monthly days', () => {
    expect(onPayroll({ type: 'yearlyPermit' })).toBe(true);
    expect(onPayroll({ type: 'workDay' })).toBe(false);
    expect(onPayroll({ type: 'visitor' })).toBe(false);
    expect(countsInQuota({ type: 'occasional' })).toBe(true);
    expect(countsInQuota({ type: 'occasional' }, { work: { costCentre: 'CC-1' } })).toBe(false);
    expect(countsInQuota({ type: 'workDay' })).toBe(false);
  });

  it('says which modules an offer needs (O7)', () => {
    expect(modulesOfOffer({ type: 'visitor' })).toEqual(['parking', 'operations']);
    expect(modulesOfOffer({ type: 'taxi' })).toEqual(['operations']);
    expect(modulesOfOffer({ type: 'placeRequest' })).toEqual([]);
    expect(modulesOfOffer({ type: 'genericRequest', category: 'operations' })).toEqual(['operations']);
    const travelOnly = modulesOf({ modules: { parking: false, fleet: false } });
    expect(categoryOn('commute', travelOnly)).toBe(false);
    expect(categoryOn('business', travelOnly)).toBe(true);
    expect(categoryOn('operations', modulesOf({ modules: { operations: false } }))).toBe(false);
  });

  it('refuses asking for or making an offer whose module is off, not a business request in a travel-only company', () => {
    const travelOnly = modulesOf({ modules: { parking: false, fleet: false } });
    const offers: Record<string, { type: OfferType }> = { place: { type: 'placeRequest' }, yearly: { type: 'yearlyPermit' }, taxi: { type: 'taxi' } };
    const of = (id: string) => offers[id];
    expect(moduleRefusal('POST /api/me/requests', { offerId: 'place' }, travelOnly, of)).toBeNull();
    expect(moduleRefusal('POST /api/me/requests', { offerId: 'yearly' }, travelOnly, of)?.code).toBe('moduleOff');
    expect(moduleRefusal('POST /api/me/requests', { offerId: 'taxi' }, modulesOf({ modules: { operations: false } }), of)?.message).toMatch(/taxis/);
    expect(moduleRefusal('POST /api/offers', { type: 'genericRequest' }, travelOnly, of)).toBeNull();
    expect(moduleRefusal('POST /api/offers', { type: 'occasional' }, travelOnly, of)?.code).toBe('moduleOff');
  });

  it('sends taxis and visitors to reception as well (O8)', () => {
    expect(handlersOf({ type: 'taxi' })).toEqual(['mobilityManager', 'reception']);
    expect(handlersOf({ type: 'placeRequest' })).toEqual(['mobilityManager']);
  });

  it('reads a generic request’s fields in the fixed order (O9) and a taxi’s state', () => {
    expect(requestFieldsOf({})).toEqual(['dates', 'costCentre', 'note']);
    expect(requestFieldsOf({ requestFields: ['note', 'place', 'file'] })).toEqual(['place', 'file', 'note']);
    expect(taxiStateOf({ status: 'submitted', taxi: {} })).toBe('asked');
    expect(taxiStateOf({ status: 'granted', taxi: { booking: { company: 'Taxi Services' } } })).toBe('booked');
    expect(taxiStateOf({ status: 'granted', taxi: { booking: {}, doneAt: '2026-12-15T18:10:00+01:00' } })).toBe('done');
    expect(taxiStateOf({ status: 'cancelled', taxi: {} })).toBe('cancelled');
  });
});
