import { describe, expect, it } from 'vitest';
import type { Employee, Site } from '@pareto/parking';
import { paretoLink, pathsLink } from '../src/lib/paths.js';
import { fromQuery as pathsView } from '../../paths/src/lib/url.js';
import { fromQuery as paretoState } from '../../web/src/lib/state.js';

const e = { home: { address: 'Rue du Lac 4, 1400 Yverdon', town: 'Yverdon', location: { lat: 46.778, lon: 6.641 } }, workPattern: { weekdays: ['mon', 'tue', 'thu'], start: '07:30', end: '16:30' } } as unknown as Employee;
const site = { name: 'Lausanne HQ', location: { lat: 46.52, lon: 6.63 }, arrivalWindow: { from: '07:30', to: '08:30' } } as unknown as Site;

describe('Open Paths / Open Pareto deep links (desk)', () => {
  it('Paths opens the trip home → site, arriving by the time on the date, in the desk language', () => {
    const url = new URL(pathsLink(e, site, '2026-12-14', '07:15', 'en')!);
    expect(url.pathname).toBe('/en/');
    const v = pathsView(url.hash.slice(1));
    expect(v.from?.name).toBe('Yverdon');
    expect(v.to?.name).toBe('Lausanne HQ');
    expect(v.time).toEqual({ mode: 'arrive', at: '2026-12-14T07:15' });
  });
  it('Pareto opens this commuter: home, site, arrival window, working days', () => {
    const url = new URL(paretoLink(e, site, { from: '07:00', to: '07:45' }, 'de')!);
    expect(url.pathname).toBe('/de/');
    const s = paretoState(url.search);
    expect(s.home?.label).toBe('Rue du Lac 4, 1400 Yverdon');
    expect(s.work?.label).toBe('Lausanne HQ');
    expect([s.from, s.to]).toEqual(['07:00', '07:45']);
    expect(s.weekdays).toEqual(['mon', 'tue', 'thu']);
  });
  it('no home location: no link', () => {
    expect(paretoLink({ ...e, home: { ...e.home, location: undefined } } as unknown as Employee, site, undefined)).toBeNull();
  });
});
