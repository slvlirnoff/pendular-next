/** Pilot run 3 (Claire): the address search says when the typed house number is not in the register. */
import { describe, expect, it } from 'vitest';
import { missingNumber } from '../src/components/AddressSearch.js';

const street = (n: number) => ({ label: `Avenue de Gratta-Paille ${n}, 1018 Lausanne`, kind: 'address' });

describe('missingNumber', () => {
  it('names a typed number the register does not offer (Gratta-Paille 23: 1 to 8)', () => {
    const hits = [1, 2, 3, 4, 5, 6, 7, 8].map(street);
    expect(missingNumber('Avenue de Gratta-Paille 23', hits)).toBe('23');
    expect(missingNumber('Avenue de Gratta-Paille 23, 1018 Lausanne', hits)).toBe('23');
    expect(missingNumber('Avenue de Gratta-Paille 23 1018 Lausanne', hits)).toBe('23');
  });
  it('is quiet when the number is offered, or none was typed', () => {
    expect(missingNumber('Avenue de Gratta-Paille 5', [street(5), street(50)])).toBe(null);
    expect(missingNumber('Chemin du Blessoney 14', [{ label: 'Chemin du Blessoney 14, 1092 Belmont-sur-Lausanne', kind: 'address' }])).toBe(null);
    expect(missingNumber('Avenue de Gratta-Paille, 1018 Lausanne', [street(1)])).toBe(null);
    expect(missingNumber('Rue de la Broye 3b', [{ label: 'Rue de la Broye 3b, 1530 Payerne', kind: 'address' }])).toBe(null);
  });
  it('does not take a number for one of 50 or 2.1', () => {
    expect(missingNumber('Avenue de Gratta-Paille 2', [street(21), { label: 'Avenue de Gratta-Paille 2.1, 1018 Lausanne', kind: 'address' }])).toBe('2');
  });
});
