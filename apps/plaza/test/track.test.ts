import { describe, expect, it } from 'vitest';
import { pagePath } from '../src/track';

describe('pagePath', () => {
  it('drops ids, query and hash', () => {
    expect(pagePath('/basket/B-7F3K9Q2XH4?step=pay&t=secret')).toBe('/basket/:id');
    expect(pagePath('/order/B-7F3K9Q2XH4?paid=cs_test_1')).toBe('/order/:id');
    expect(pagePath('/basket/new?payload=eyJsZWdzIjpbXX0&lang=fr')).toBe('/basket/new');
    expect(pagePath('/ride?zone=odv_31&from=46.6,8.5&fromName=Andermatt')).toBe('/ride');
    expect(pagePath('/account#x')).toBe('/account');
    expect(pagePath('/')).toBe('/');
  });
});
