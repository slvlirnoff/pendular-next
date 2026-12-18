/**
 * The words on the mocks' ticket documents, in the OSDM issuingLanguage Plaza asks for (the basket's language).
 * English when the language is not one of the four.
 */
export type DocLang = 'en' | 'de' | 'fr' | 'it';
export const docLang = (l?: string): DocLang => {
  const x = (l ?? '').slice(0, 2).toLowerCase();
  return x === 'de' || x === 'fr' || x === 'it' ? x : 'en';
};

const LOCALE: Record<DocLang, string> = { en: 'en-GB', de: 'de-CH', fr: 'fr-CH', it: 'it-CH' };

export const docDay = (iso: string | number | Date, lang: DocLang, year = true) =>
  new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(new Date(iso));
export const docDate = (iso: string | number | Date, lang: DocLang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));

/** dd.mm.yyyy from yyyy-mm-dd, as on Swiss tickets. */
export const birth = (ymd: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}` : ymd);

export const DOC: Record<DocLang, {
  demoTicket: string; demoOnly: string; booking: (code: string, control: string) => string; born: (name: string, date: string) => string; traveller: string; rider: string;
  depArr: (day: string, dep: string, arr: string) => string; single: (cls: 1 | 2) => string; saver: (cls: 1 | 2) => string; validTrains: string; validDay: string; validProduct: (from: string, to?: string) => string;
  stsArea: string; gaArea: string; transferable: string; passNo: (n: string) => string; rides: (n: number, until: string) => string; validFromTo: (a: string, b: string) => string;
  passZone: string; pickup: (day: string, a: string, b: string) => string; shuttle: string; exactTime: string; ride: string;
}> = {
  en: {
    demoTicket: 'DEMO TICKET', demoOnly: 'Demo only: issued by a mock partner of the Plaza demo. Not valid for travel.', booking: (b, c) => `Booking ${b} · control ${c}`,
    born: (n, d) => `${n}, born ${d}`, traveller: 'Traveller', rider: 'Rider', depArr: (d, a, b) => `${d} · dep. ${a} · arr. ${b}`, single: (c) => `Single ticket ${c === 1 ? '1st' : '2nd'} class`, saver: (c) => `Saver ticket ${c === 1 ? '1st' : '2nd'} class`, validTrains: 'Valid on the day of travel, only on the trains shown.',
    validDay: 'Valid on the day of travel along the route shown.', validProduct: (a, b) => `Valid ${a}${b ? ` to ${b}` : ''}, until 05:00 the next morning`,
    stsArea: 'Trains, buses and boats of the Swiss Travel System network. Show with an ID.', gaArea: 'Trains, buses and boats in the GA travelcard area. Show with an ID.',
    transferable: 'Transferable: one field per rider and zone', passNo: (n) => `Pass number ${n}`, rides: (n, u) => `${n} rides, valid until ${u}`, validFromTo: (a, b) => `Valid ${a} to ${b}`,
    passZone: 'mybuxi Gotthard, one zone (odv_31). Give the pass number when you book a ride.', pickup: (d, a, b) => `${d} · pickup ${a}-${b}`, shuttle: 'mybuxi Gotthard on-demand shuttle, zone odv_31',
    exactTime: 'The exact pickup time comes by message before the ride.', ride: 'mybuxi ride',
  },
  de: {
    demoTicket: 'DEMO-BILLETT', demoOnly: 'Nur Demo, von einem simulierten Partner ausgestellt. Nicht gültig für die Reise.', booking: (b, c) => `Buchung ${b} · Kontrolle ${c}`,
    born: (n, d) => `${n}, geboren ${d}`, traveller: 'Reisende Person', rider: 'Fahrgast', depArr: (d, a, b) => `${d} · ab ${a} · an ${b}`, single: (c) => `Einzelbillett ${c}. Klasse`, saver: (c) => `Sparbillett ${c}. Klasse`, validTrains: 'Gültig am Reisetag, nur mit den angegebenen Zügen.',
    validDay: 'Gültig am Reisetag auf der angegebenen Strecke.', validProduct: (a, b) => (b ? `Gültig von ${a} bis ${b}, jeweils bis 05:00 am Folgetag` : `Gültig ${a} bis 05:00 am Folgetag`),
    stsArea: 'Bahn, Bus und Schiff im Swiss Travel System. Nur mit Ausweis gültig.', gaArea: 'Bahn, Bus und Schiff im GA-Bereich. Nur mit Ausweis gültig.',
    transferable: 'Übertragbar: ein Feld pro Fahrgast und Zone', passNo: (n) => `Abo-Nummer ${n}`, rides: (n, u) => `${n} Fahrten, gültig bis ${u}`, validFromTo: (a, b) => `Gültig ${a} bis ${b}`,
    passZone: 'mybuxi Gotthard, eine Zone (odv_31). Geben Sie die Abo-Nummer beim Buchen an.', pickup: (d, a, b) => `${d} · Abholung ${a}–${b}`, shuttle: 'mybuxi-Rufbus Gotthard, Zone odv_31',
    exactTime: 'Die genaue Abholzeit erhalten Sie vor der Fahrt per Nachricht.', ride: 'mybuxi-Fahrt',
  },
  fr: {
    demoTicket: 'BILLET DÉMO', demoOnly: 'Démo uniquement, émis par un partenaire simulé. Non valable pour voyager.', booking: (b, c) => `Réservation ${b} · contrôle ${c}`,
    born: (n, d) => `${n}, né·e le ${d}`, traveller: 'Voyageur', rider: 'Passager', depArr: (d, a, b) => `${d} · dép. ${a} · arr. ${b}`, single: (c) => `Billet simple ${c === 1 ? '1re' : '2e'} classe`, saver: (c) => `Billet dégriffé ${c === 1 ? '1re' : '2e'} classe`, validTrains: 'Valable le jour du voyage, uniquement dans les trains indiqués.',
    validDay: 'Valable le jour du voyage sur le parcours indiqué.', validProduct: (a, b) => `Valable ${a}${b ? ` au ${b}` : ''}, jusqu’à 05:00 le lendemain matin`,
    stsArea: 'Trains, bus et bateaux du Swiss Travel System. Valable avec une pièce d’identité.', gaArea: 'Trains, bus et bateaux dans le rayon de l’AG. Valable avec une pièce d’identité.',
    transferable: 'Transmissible : une case par passager et par zone', passNo: (n) => `Numéro d’abonnement ${n}`, rides: (n, u) => `${n} courses, valable jusqu’au ${u}`, validFromTo: (a, b) => `Valable du ${a} au ${b}`,
    passZone: 'mybuxi Gothard, une zone (odv_31). Indiquez le numéro d’abonnement en réservant.', pickup: (d, a, b) => `${d} · prise en charge ${a}–${b}`, shuttle: 'Navette sur demande mybuxi Gothard, zone odv_31',
    exactTime: 'L’heure exacte de prise en charge arrive par message avant la course.', ride: 'Course mybuxi',
  },
  it: {
    demoTicket: 'BIGLIETTO DEMO', demoOnly: 'Solo demo, emesso da un partner simulato. Non valido per viaggiare.', booking: (b, c) => `Prenotazione ${b} · controllo ${c}`,
    born: (n, d) => `${n}, nato/a il ${d}`, traveller: 'Viaggiatore', rider: 'Passeggero', depArr: (d, a, b) => `${d} · part. ${a} · arr. ${b}`, single: (c) => `Biglietto semplice ${c}ª classe`, saver: (c) => `Biglietto risparmio ${c}ª classe`, validTrains: 'Valido il giorno del viaggio, solo sui treni indicati.',
    validDay: 'Valido il giorno del viaggio sul percorso indicato.', validProduct: (a, b) => `Valido ${a}${b ? ` fino al ${b}` : ''}, fino alle 05:00 del mattino dopo`,
    stsArea: 'Treni, bus e battelli dello Swiss Travel System. Valido con un documento d’identità.', gaArea: 'Treni, bus e battelli nel raggio dell’AG. Valido con un documento d’identità.',
    transferable: 'Trasferibile: una casella per passeggero e zona', passNo: (n) => `Numero dell’abbonamento ${n}`, rides: (n, u) => `${n} corse, valido fino al ${u}`, validFromTo: (a, b) => `Valido dal ${a} al ${b}`,
    passZone: 'mybuxi Gottardo, una zona (odv_31). Indichi il numero dell’abbonamento quando prenota.', pickup: (d, a, b) => `${d} · ritiro ${a}–${b}`, shuttle: 'Navetta a chiamata mybuxi Gottardo, zona odv_31',
    exactTime: 'L’ora esatta del ritiro arriva per messaggio prima della corsa.', ride: 'Corsa mybuxi',
  },
};

/** SBB products and mybuxi passes by code, for the document title. */
export const PRODUCT_NAME: Record<string, Partial<Record<DocLang, string>>> = {
  SBB_DAY_PASS: { de: 'Tageskarte für Halbtax-Inhaber', fr: 'Carte journalière pour titulaires du demi-tarif', it: 'Carta giornaliera per titolari del metà-prezzo' },
  SBB_SAVER_DAY_PASS: { de: 'Spartageskarte', fr: 'Carte journalière dégriffée', it: 'Carta giornaliera risparmio' },
  SWISS_TRAVEL_PASS_3: { de: 'Swiss Travel Pass, 3 Tage', fr: 'Swiss Travel Pass, 3 jours', it: 'Swiss Travel Pass, 3 giorni' },
  SWISS_TRAVEL_PASS_4: { de: 'Swiss Travel Pass, 4 Tage', fr: 'Swiss Travel Pass, 4 jours', it: 'Swiss Travel Pass, 4 giorni' },
  SWISS_TRAVEL_PASS_8: { de: 'Swiss Travel Pass, 8 Tage', fr: 'Swiss Travel Pass, 8 jours', it: 'Swiss Travel Pass, 8 giorni' },
  MYBUXI_WEEK: { de: 'mybuxi-Wochenabo Gotthard', fr: 'Abonnement hebdomadaire mybuxi Gothard', it: 'Abbonamento settimanale mybuxi Gottardo' },
  MYBUXI_MONTH: { de: 'mybuxi-Monatsabo Gotthard', fr: 'Abonnement mensuel mybuxi Gothard', it: 'Abbonamento mensile mybuxi Gottardo' },
  MYBUXI_10: { de: 'mybuxi-10er-Karte Gotthard', fr: 'Carte 10 courses mybuxi Gothard', it: 'Carta 10 corse mybuxi Gottardo' },
};
export const productName = (code: string, english: string, lang: DocLang) => (lang === 'en' ? english : PRODUCT_NAME[code]?.[lang] ?? english);
