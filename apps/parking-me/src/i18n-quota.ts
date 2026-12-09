/** R1 words: days over the monthly quota on the Book screen, merged into DICTS in i18n.ts. Every language has every key. */
const en = {
  'm.book.splitDesk': '{within} within your days, {over} sent to the mobility desk to decide.',
  'm.book.allDesk': 'Over your {total} days this month: the mobility desk decides, day by day.',
  'm.book.askDesk': 'Ask the desk for {n} extra days',
  'm.book.askDesk1': 'Ask the desk for this extra day',
  'm.book.overQuotaStrict': 'This offer allows {total} days a month: days over it cannot be asked.',
  'm.book.doneDesk': 'Sent to the mobility desk (over your days this month): {days}. You will see its answer here.',
};
const fr: typeof en = {
  'm.book.splitDesk': '{within} dans vos jours, {over} envoyé(s) au bureau de la mobilité pour décision.',
  'm.book.allDesk': 'Au-delà de vos {total} jours ce mois : le bureau de la mobilité décide, jour par jour.',
  'm.book.askDesk': 'Demander {n} jours en plus au bureau',
  'm.book.askDesk1': 'Demander ce jour en plus au bureau',
  'm.book.overQuotaStrict': 'Cette offre permet {total} jours par mois : on ne peut pas demander plus.',
  'm.book.doneDesk': 'Envoyé au bureau de la mobilité (au-delà de vos jours ce mois) : {days}. Vous verrez sa réponse ici.',
};
const de: typeof en = {
  'm.book.splitDesk': '{within} innerhalb Ihrer Tage, {over} an die Mobilitätsstelle zum Entscheid.',
  'm.book.allDesk': 'Über Ihren {total} Tagen diesen Monat: die Mobilitätsstelle entscheidet Tag für Tag.',
  'm.book.askDesk': '{n} zusätzliche Tage bei der Stelle anfragen',
  'm.book.askDesk1': 'Diesen zusätzlichen Tag bei der Stelle anfragen',
  'm.book.overQuotaStrict': 'Dieses Angebot erlaubt {total} Tage im Monat: mehr kann nicht angefragt werden.',
  'm.book.doneDesk': 'An die Mobilitätsstelle gesendet (über Ihren Tagen diesen Monat): {days}. Die Antwort sehen Sie hier.',
};
const it: typeof en = {
  'm.book.splitDesk': '{within} nei suoi giorni, {over} inviati all’ufficio mobilità per la decisione.',
  'm.book.allDesk': 'Oltre i suoi {total} giorni questo mese: decide l’ufficio mobilità, giorno per giorno.',
  'm.book.askDesk': 'Chiedere {n} giorni in più all’ufficio',
  'm.book.askDesk1': 'Chiedere questo giorno in più all’ufficio',
  'm.book.overQuotaStrict': 'Questa offerta permette {total} giorni al mese: non se ne possono chiedere di più.',
  'm.book.doneDesk': 'Inviato all’ufficio mobilità (oltre i suoi giorni questo mese): {days}. Vedrà la risposta qui.',
};

export const QUOTA_DICTS = { en, fr, de, it };
