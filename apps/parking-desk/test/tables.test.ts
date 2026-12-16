/** Tables review (TB7): the audit log's one search box reads a person or an item. */
import { describe, expect, it } from 'vitest';
import { auditSearch } from '../src/screens/Audit.js';

const names = { 'E-0001': 'Inès Morel', 'E-0002': 'Léa Thévenaz', 'E-0003': 'Léa Martin' };

describe('audit search box', () => {
  it('reads an E- id or a name that fits one person as the person', () => {
    expect(auditSearch('e-0002', names)).toEqual({ person: 'E-0002', item: '' });
    expect(auditSearch('Inès', names)).toEqual({ person: 'E-0001', item: '' });
    expect(auditSearch('léa martin', names)).toEqual({ person: 'E-0003', item: '' });
  });
  it('reads any other id as an item, and a name that fits several as nothing yet', () => {
    expect(auditSearch('r-01029', names)).toEqual({ person: '', item: 'R-01029' });
    expect(auditSearch('Léa', names)).toEqual({ person: '', item: '' });
    expect(auditSearch('', names)).toEqual({ person: '', item: '' });
  });
});
