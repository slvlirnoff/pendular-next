/**
 * Words of company slots (T6): the Book screen's slot picker, price per slot, partial release.
 * Merged into DICTS by i18n.ts; every language has every key (test/i18n.test.ts).
 */
const en = {
  'm.book.slot': 'Which slot',
  'm.book.slotPrice': '{slot}, {from} to {to}: {chf} a day.',
  'm.book.slotFree': '{slot}, {from} to {to}: free.',
  'm.book.releaseSlot': 'What to release',
  'm.book.slotLeft': '{n} left',
};
type Key = keyof typeof en;

const fr: Record<Key, string> = {
  'm.book.slot': 'Quel créneau',
  'm.book.slotPrice': '{slot}, de {from} à {to} : {chf} le jour.',
  'm.book.slotFree': '{slot}, de {from} à {to} : gratuit.',
  'm.book.releaseSlot': 'Que libérer',
  'm.book.slotLeft': '{n} libres',
};

const de: Record<Key, string> = {
  'm.book.slot': 'Welches Zeitfenster',
  'm.book.slotPrice': '{slot}, {from} bis {to}: {chf} pro Tag.',
  'm.book.slotFree': '{slot}, {from} bis {to}: gratis.',
  'm.book.releaseSlot': 'Was freigeben',
  'm.book.slotLeft': '{n} frei',
};

const it: Record<Key, string> = {
  'm.book.slot': 'Quale fascia',
  'm.book.slotPrice': '{slot}, dalle {from} alle {to}: {chf} al giorno.',
  'm.book.slotFree': '{slot}, dalle {from} alle {to}: gratis.',
  'm.book.releaseSlot': 'Cosa liberare',
  'm.book.slotLeft': '{n} liberi',
};

export const SLOT_DICTS = { en, fr, de, it };
