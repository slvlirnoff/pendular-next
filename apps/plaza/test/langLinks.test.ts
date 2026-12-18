import { describe, expect, it } from 'vitest';
import { chooseLang, pathsHref, withLang } from '../src/langLinks';

describe('the language between the apps', () => {
  it('opens Paths in the language as its first segment', () => {
    expect(pathsHref('/paths/', 'de')).toBe('/paths/de/');
    expect(pathsHref('/paths', 'it')).toBe('/paths/it/');
    expect(pathsHref('https://plaza-demo.example/paths/', 'en', '?plan=1&o=abc')).toBe('https://plaza-demo.example/paths/en/?plan=1&o=abc');
  });

  it('adds ?lang= to the shop and Pocket, before a "#"', () => {
    expect(withLang('/', 'de')).toBe('/?lang=de');
    expect(withLang('https://pocket.example/', 'fr')).toBe('https://pocket.example/?lang=fr');
    expect(withLang('/pocket/?x=1#tickets', 'it')).toBe('/pocket/?x=1&lang=it#tickets');
    expect(withLang('/?lang=en', 'de')).toBe('/?lang=de');
  });

  it('follows the link, then the language kept, then the browser', () => {
    expect(chooseLang('de', 'fr', false, 'en-GB')).toBe('de');
    expect(chooseLang(null, 'fr', false, 'en-GB')).toBe('fr');
    expect(chooseLang(null, null, false, 'it-CH')).toBe('it');
    expect(chooseLang('xx', null, false, 'ja')).toBe('en');
  });

  it('coming back with Back, shows the language chosen since', () => {
    expect(chooseLang('de', 'fr', true, 'en')).toBe('fr');
    expect(chooseLang('de', null, true, 'en')).toBe('de');
  });
});
