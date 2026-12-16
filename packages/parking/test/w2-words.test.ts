import { describe, expect, it } from 'vitest';
import { newsLink, newsPath, withoutEcho } from '../src/contract/notify.js';
import { financeBasisText } from '../src/contract/financeBasis.js';

describe('W2 (run 5) e-mail and finance words', () => {
  it('drops the title head the body repeats, in each language, and keeps other bodies as they are', () => {
    const title = { fr: 'Accordé : Parking occasionnel', en: 'Attributed: Occasional parking', de: 'Bewilligt: Gelegentliches Parken', it: 'Concesso: Parcheggio occasionale' };
    const body = { fr: 'Accordé : ven. 11 décembre, garage Lausanne HQ.', en: 'Attributed: Fri 11 Dec, Lausanne HQ garage.', de: 'Ihr Platz ist reserviert.', it: 'Concesso: ven 11 dic.' };
    const out = withoutEcho(title, body);
    expect(out.fr).toBe('Ven. 11 décembre, garage Lausanne HQ.');
    expect(out.en).toBe('Fri 11 Dec, Lausanne HQ garage.');
    expect(out.de).toBe('Ihr Platz ist reserviert.');
    expect(out.it).toBe('Ven 11 dic.');
    // A title without a colon leaves the body alone.
    expect(withoutEcho({ ...title, en: 'Granted' }, body).en).toBe(body.en);
  });

  it('builds the e-mail link from the company address or the demo one', () => {
    const n = { kind: 'decision', requestId: 'R-00012' } as Parameters<typeof newsPath>[0];
    expect(newsPath(n)).toBe('#/benefits/requests/R-00012');
    expect(newsLink(n)).toBe('https://pendular.demo/#/benefits/requests/R-00012');
    expect(newsLink(n, 'https://parking.example.ch')).toBe('https://parking.example.ch/#/benefits/requests/R-00012');
  });

  it('writes the finance basis as a key with figures', () => {
    expect(financeBasisText('ptSubsidy', { people: 239, lines: 239, ptPct: 50, ptCapChf: 600 })).toEqual({ key: 'r.fin.b.ptSubsidyCap', params: { n: 239, pct: 50, cap: 'CHF 600' } });
    expect(financeBasisText('permitFee', { people: 270, lines: 270, perCarPark: [['Lausanne HQ garage', 230], ['Renens', 40]] })?.key).toBe('r.fin.b.permitFeeWhere');
  });
});
