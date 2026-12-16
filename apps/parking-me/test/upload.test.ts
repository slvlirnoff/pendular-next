/** T11: what the employee's file picker accepts before sending. */
import { describe, expect, it } from 'vitest';
import { fileProblem, fmtSize } from '../src/lib/upload.js';

describe('proof upload', () => {
  it('takes PDF, JPG and PNG up to 5 MB', () => {
    expect(fileProblem({ type: 'application/pdf', size: 200_000, name: 'a.pdf' })).toBeNull();
    expect(fileProblem({ type: 'image/jpeg', size: 4_000_000, name: 'a.jpg' })).toBeNull();
    expect(fileProblem({ type: '', size: 10, name: 'scan.PNG' })).toBeNull();
    expect(fileProblem({ type: 'image/heic', size: 10, name: 'a.heic' })).toBe('m.up.badType');
    expect(fileProblem({ type: 'application/pdf', size: 5 * 1024 * 1024 + 1, name: 'a.pdf' })).toBe('m.up.tooBig');
  });
  it('says sizes', () => {
    expect(fmtSize(340_000)).toBe('340 kB');
    expect(fmtSize(1_240_000)).toBe('1.2 MB');
  });
});
