/**
 * Grant words (Cyprien, 10 Dec 2026): one word for what a person has (grant, attribution,
 * Zuteilung, assegnazione), one for the decision (granted, accordée, bewilligt, concessa), and
 * "parking permit / abonnement de parking / Parkbewilligung / permesso di parcheggio" for the kind.
 * Fails on the dropped words in the desk, the reports, the employee app and the shared words.
 */
import { describe, expect, it } from 'vitest';
import { COMMON, ERROR_WORDS, MESSAGE_WORDS } from '@pareto/parking-ui';
import { DICTS as DESK } from '../src/i18n.js';
import { REPORT_DICTS } from '../src/reports/i18n.js';
import { DICTS as ME } from '../../parking-me/src/i18n.js';

type Lang = 'en' | 'fr' | 'de' | 'it';

/** Dropped words, per language. The exceptions are other meanings (a video meeting, a driving licence, eligibility, power). */
const DROPPED: Record<Lang, RegExp[]> = {
  // "hold", "held", "holds": say "has", "grant". "Held by video" is a meeting.
  en: [/\b(hold|holds|holding)\b/i, /\bheld\b(?! by video)/i, /\bbenefits held\b/i],
  // "permis" only for a driving licence or a vehicle registration; "sans droit" = parked without one.
  fr: [/\bmacarons?\b/i, /\bpermis\b(?! de (conduire|circulation))/i, /\bautorisations?\b/i, /\bdroits?\b/i],
  // The decision is "bewilligt"; what a person has is a "Zuteilung".
  de: [/\b(erteilt|erteilte[nrs]?|gewährt|gewährte[nrs]?|vergeben|vergebene[nrs]?)\b/i, /\bLeistungen?\b/],
  it: [/\bvantaggio\b/i],
};

/** Keys where a dropped word means something else. */
const OTHER_MEANING = new Set([
  'person.hist.incident.noRight', // "sans droit": parked with no grant at all
  'd.p8.kind.noRight',
  'm.tab.benefits', // DE "Leistungen": the employee app's Benefits tab
  'd.k4.kw', // DE "Leistung kW": charging power
]);

const SOURCES = { desk: DESK, reports: REPORT_DICTS, employee: ME, shared: COMMON, errors: ERROR_WORDS, messages: MESSAGE_WORDS };

describe('grant words', () => {
  for (const [name, dicts] of Object.entries(SOURCES)) {
    for (const lang of ['en', 'fr', 'de', 'it'] as Lang[]) {
      it(`${name} (${lang}) uses none of the dropped words`, () => {
        const bad = Object.entries((dicts as Record<Lang, Record<string, string>>)[lang] ?? {})
          .filter(([k, v]) => !OTHER_MEANING.has(k) && DROPPED[lang].some((re) => re.test(v)))
          .map(([k, v]) => `${k}: ${v}`);
        expect(bad).toEqual([]);
      });
    }
  }

  it('the grant button says the decision, the list says the thing', () => {
    expect([DESK.en['d.b3.grant.menu'], DESK.fr['d.b3.grant.menu'], DESK.de['d.b3.grant.menu'], DESK.it['d.b3.grant.menu']]).toEqual(['Grant', 'Accorder', 'Bewilligen', 'Concedere']);
    expect([ME.en['m.ben.mine'], ME.fr['m.ben.mine'], ME.de['m.ben.mine'], ME.it['m.ben.mine']]).toEqual(['My grants', 'Mes attributions', 'Meine Zuteilungen', 'Le mie assegnazioni']);
    expect([DESK.en['d.grant.permit'], DESK.fr['d.grant.permit'], DESK.de['d.grant.permit'], DESK.it['d.grant.permit']]).toEqual(['parking permit', 'abonnement de parking', 'Parkbewilligung', 'permesso di parcheggio']);
  });
});
