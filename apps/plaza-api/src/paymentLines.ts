/** The lines of the payment page (Stripe Checkout), in the basket's language. */
import { SBB_PRODUCT_NAMES } from './catalogue.js';
import type { Lang, SbbProduct, Segment } from './domain/types.js';

const PRODUCT: Record<Exclude<Lang, 'en'>, Record<SbbProduct, string>> = {
  de: { SBB_DAY_PASS: 'Tageskarte (Halbtax)', SBB_SAVER_DAY_PASS: 'Spartageskarte', SWISS_TRAVEL_PASS_3: 'Swiss Travel Pass, 3 Tage', SWISS_TRAVEL_PASS_4: 'Swiss Travel Pass, 4 Tage', SWISS_TRAVEL_PASS_8: 'Swiss Travel Pass, 8 Tage' },
  fr: { SBB_DAY_PASS: 'Carte journalière (demi-tarif)', SBB_SAVER_DAY_PASS: 'Carte journalière dégriffée', SWISS_TRAVEL_PASS_3: 'Swiss Travel Pass, 3 jours', SWISS_TRAVEL_PASS_4: 'Swiss Travel Pass, 4 jours', SWISS_TRAVEL_PASS_8: 'Swiss Travel Pass, 8 jours' },
  it: { SBB_DAY_PASS: 'Carta giornaliera (metà-prezzo)', SBB_SAVER_DAY_PASS: 'Carta giornaliera risparmio', SWISS_TRAVEL_PASS_3: 'Swiss Travel Pass, 3 giorni', SWISS_TRAVEL_PASS_4: 'Swiss Travel Pass, 4 giorni', SWISS_TRAVEL_PASS_8: 'Swiss Travel Pass, 8 giorni' },
};

const W = {
  en: { train: 'Train', ride: 'mybuxi ride', cls: (c: number) => (c === 1 ? '1st class' : '2nd class'), people: (n: number) => (n === 1 ? '1 traveller' : `${n} travellers`), seats: (n: number) => (n === 1 ? '1 seat' : `${n} seats`) },
  de: { train: 'Zug', ride: 'mybuxi-Fahrt', cls: (c: number) => `${c}. Klasse`, people: (n: number) => (n === 1 ? '1 Person' : `${n} Personen`), seats: (n: number) => (n === 1 ? '1 Platz' : `${n} Plätze`) },
  fr: { train: 'Train', ride: 'Course mybuxi', cls: (c: number) => (c === 1 ? '1re classe' : '2e classe'), people: (n: number) => (n === 1 ? '1 voyageur' : `${n} voyageurs`), seats: (n: number) => (n === 1 ? '1 place' : `${n} places`) },
  it: { train: 'Treno', ride: 'Corsa mybuxi', cls: (c: number) => `${c}ª classe`, people: (n: number) => (n === 1 ? '1 viaggiatore' : `${n} viaggiatori`), seats: (n: number) => (n === 1 ? '1 posto' : `${n} posti`) },
} as const;

export function paymentLine(lang: Lang, s: Segment, travellers: number, holder: string): string {
  const w = W[lang] ?? W.en;
  if (s.kind === 'train') return `${w.train} ${s.from.name} → ${s.to.name}, ${w.people(travellers)}`;
  if (s.product) return `${lang === 'en' ? SBB_PRODUCT_NAMES[s.product.code] : PRODUCT[lang][s.product.code]}, ${w.cls(s.product.travelClass === 1 ? 1 : 2)}, ${w.people(travellers)}`;
  if (s.kind === 'pass') return `${s.from.name}, ${holder}`;
  return `${w.ride} ${s.from.name} → ${s.to.name}, ${w.seats(s.seats ?? travellers)}`;
}
