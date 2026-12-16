/**
 * Words of company slots (T6): the Book screen's slot picker, price per slot, partial release.
 * Merged into DICTS by i18n.ts; every language has every key (test/i18n.test.ts).
 */
const en = {
  'm.book.slot': 'Slot',
  'm.book.slotPrice': '{slot}, {from} to {to}: {chf} a day.',
  'm.book.slotFree': '{slot}, {from} to {to}: free.',
  'm.book.releaseSlot': 'Slot',
};
type Key = keyof typeof en;

const fr: Record<Key, string> = {
  'm.book.slot': 'Créneau',
  'm.book.slotPrice': '{slot}, de {from} à {to} : {chf} le jour.',
  'm.book.slotFree': '{slot}, de {from} à {to} : gratuit.',
  'm.book.releaseSlot': 'Créneau',
};

const de: Record<Key, string> = {
  'm.book.slot': 'Zeitfenster',
  'm.book.slotPrice': '{slot}, {from} bis {to}: {chf} pro Tag.',
  'm.book.slotFree': '{slot}, {from} bis {to}: gratis.',
  'm.book.releaseSlot': 'Zeitfenster',
};

const it: Record<Key, string> = {
  'm.book.slot': 'Fascia',
  'm.book.slotPrice': '{slot}, dalle {from} alle {to}: {chf} al giorno.',
  'm.book.slotFree': '{slot}, dalle {from} alle {to}: gratis.',
  'm.book.releaseSlot': 'Fascia',
};

export const SLOT_DICTS = { en, fr, de, it };
