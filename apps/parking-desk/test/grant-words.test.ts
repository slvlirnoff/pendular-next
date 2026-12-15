/**
 * Grant words (Cyprien, 10 Dec 2026; JM wording pass, 15 Dec 2026): one word for what a person has
 * (attribution, attribution, Zuteilung, assegnazione), one for the decision (attributed, accordée,
 * bewilligt, concessa), "parking space / place de parc / Parkplatz / posto auto" for the kind, and
 * "fleet vehicle / véhicule de la flotte / Flottenfahrzeug / veicolo della flotta" for the company's vehicles.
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
  // "permit" and "grant" (15 Dec): say "space" and "attribution"; "pool car" is a "fleet car".
  en: [/\b(hold|holds|holding)\b/i, /\bheld\b(?! by video)/i, /\bbenefits held\b/i, /\bpermits?\b/i, /\bgrant(s|ed|ing)?\b/i, /\bpool (car|vehicle|e-bike|bike)s?\b/i],
  // "permis" only for a driving licence or a vehicle registration; "sans droit" = parked without one.
  // "abonnement" only for a PT pass (abonnement TP, demi-tarif, général); never "véhicule/voiture de pool".
  fr: [/\bmacarons?\b/i, /\bpermis\b(?! de (conduire|circulation))/i, /\bautorisations?\b/i, /\bdroits?\b/i, /\babonnements? (de parking|covoiturage|annuels?)\b/i, /\b(véhicule|voiture|vélo)s? (électriques? )?de pool\b/i],
  // The decision is "bewilligt"; what a person has is a "Zuteilung".
  // "Bewilligung" (the thing) is a "Parkplatz"; "Pool…" vehicles are "Flotten…".
  de: [/\b(erteilt|erteilte[nrs]?|gewährt|gewährte[nrs]?|vergeben|vergebene[nrs]?)\b/i, /\bLeistungen?\b/, /bewilligung/i, /\bPool(fahrzeug|auto|velo|-E-Bike)/i],
  it: [/\bvantaggio\b/i, /\bpermess[oi]\b(?! di (guida|circolazione))/i, /\b(veicol[oi]|aut[oi]) (aziendal[ei]|di pool)\b/i],
};

/** Keys where a dropped word means something else. */
const OTHER_MEANING = new Set([
  'person.hist.incident.noRight', // "sans droit": parked with no grant at all
  'd.p8.kind.noRight',
  'm.tab.benefits', // DE "Leistungen": the employee app's Benefits tab
  'd.k4.kw', // DE "Leistung kW": charging power
  'd.pc.zonesPrice', // FR "abonnement annuel": the yearly PT pass
  'd.onb.hr.companyCar', // IT "auto aziendale": a company car of one's own, not a fleet car
  'd.col.companyCar',
  'm.field.companyCar',
]);

/** ICU placeholder names ({granted}, {permits, plural…}) are code, not words. */
const words = (v: string) => v.replace(/\{\s*\w+/g, '{');

const SOURCES = { desk: DESK, reports: REPORT_DICTS, employee: ME, shared: COMMON, errors: ERROR_WORDS, messages: MESSAGE_WORDS };

describe('grant words', () => {
  for (const [name, dicts] of Object.entries(SOURCES)) {
    for (const lang of ['en', 'fr', 'de', 'it'] as Lang[]) {
      it(`${name} (${lang}) uses none of the dropped words`, () => {
        const bad = Object.entries((dicts as Record<Lang, Record<string, string>>)[lang] ?? {})
          .filter(([k, v]) => !OTHER_MEANING.has(k) && DROPPED[lang].some((re) => re.test(words(v))))
          .map(([k, v]) => `${k}: ${v}`);
        expect(bad).toEqual([]);
      });
    }
  }

  it('the grant button says the decision, the list says the thing', () => {
    expect([DESK.en['d.b3.grant.menu'], DESK.fr['d.b3.grant.menu'], DESK.de['d.b3.grant.menu'], DESK.it['d.b3.grant.menu']]).toEqual(['Attribute', 'Accorder', 'Bewilligen', 'Concedere']);
    expect([ME.en['m.ben.mine'], ME.fr['m.ben.mine'], ME.de['m.ben.mine'], ME.it['m.ben.mine']]).toEqual(['My attributions', 'Mes attributions', 'Meine Zuteilungen', 'Le mie assegnazioni']);
    expect([DESK.en['d.grant.permit'], DESK.fr['d.grant.permit'], DESK.de['d.grant.permit'], DESK.it['d.grant.permit']]).toEqual(['parking space', 'place de parc', 'Parkplatz', 'posto auto']);
  });
});
