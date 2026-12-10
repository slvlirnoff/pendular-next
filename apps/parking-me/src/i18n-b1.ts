/**
 * B1 (QW4, run 4): a yearly request's round dates, the Today card of an open yearly request, and a
 * new joiner's first days. Merged into DICTS by i18n.ts; every language has every key.
 */
const en = {
  'm.b1.legendFirstCome': 'Days are granted at once while spaces last. Free days show the spaces left.',
  'm.b1.waitRound': 'Decided by the round on {d0}. Results by {d1}.',
  'm.b1.awaitsRound': 'Waiting for the round of this period: it joins it as soon as the desk sets it up.',
  'm.b1.lateRound': 'Sent after requests closed: after the round on {d0}, you go to the end of the waitlist.',
  'm.b1.ask.title': 'Your request: {offer}',
  'm.b1.ask.round': 'The round runs on {d0}; results by {d1}.',
  'm.b1.ask.noRound': 'No round decides it yet: it joins the round of its period as soon as there is one.',
  'm.b1.ask.late': 'Sent after requests closed: after the round on {d0}, you go to the end of the waitlist.',
  'm.b1.ask.waitlisted': 'On the waitlist, number {n}.',
  'm.b1.ask.waitlistedNoRank': 'On the waitlist.',
  'm.b1.ask.open': 'See the request',
  'm.b1.first.title': 'Parking on your first days',
  'm.b1.first.from': 'You start on {d0}. Until you have a space of your own:',
  'm.b1.first.bookFirstCome': 'Book a day of {offer} ({chf} a day): granted at once while spaces last.',
  'm.b1.first.bookRound': 'Ask for a day of {offer} ({chf} a day): the daily round decides the working day before.',
  'm.b1.first.bookFree': 'Book a day of {offer}: granted at once while spaces last.',
  'm.b1.first.pt': 'Public transport and bike: your trips are on the Commute tab.',
  'm.b1.first.yearly': 'Your yearly request is open: its round decides your space.',
  'm.b1.first.book': 'Book a day',
};
type Key = keyof typeof en;

const fr: Record<Key, string> = {
  'm.b1.legendFirstCome': 'Les jours sont accordés tout de suite tant qu’il reste des places. Les jours libres montrent les places restantes.',
  'm.b1.waitRound': 'Décidé par le tour du {d0}. Résultats d’ici le {d1}.',
  'm.b1.awaitsRound': 'En attente du tour de cette période : la demande y entre dès que le bureau le prépare.',
  'm.b1.lateRound': 'Envoyée après la clôture des demandes : après le tour du {d0}, vous allez en fin de liste d’attente.',
  'm.b1.ask.title': 'Votre demande : {offer}',
  'm.b1.ask.round': 'Le tour a lieu le {d0} ; résultats d’ici le {d1}.',
  'm.b1.ask.noRound': 'Aucun tour ne la décide encore : elle entre dans le tour de sa période dès qu’il existe.',
  'm.b1.ask.late': 'Envoyée après la clôture des demandes : après le tour du {d0}, vous allez en fin de liste d’attente.',
  'm.b1.ask.waitlisted': 'Sur la liste d’attente, numéro {n}.',
  'm.b1.ask.waitlistedNoRank': 'Sur la liste d’attente.',
  'm.b1.ask.open': 'Voir la demande',
  'm.b1.first.title': 'Se garer les premiers jours',
  'm.b1.first.from': 'Vous commencez le {d0}. En attendant une place à vous :',
  'm.b1.first.bookFirstCome': 'Réservez un jour de {offer} ({chf} par jour) : accordé tout de suite tant qu’il reste des places.',
  'm.b1.first.bookRound': 'Demandez un jour de {offer} ({chf} par jour) : le tour quotidien décide la veille ouvrée.',
  'm.b1.first.bookFree': 'Réservez un jour de {offer} : accordé tout de suite tant qu’il reste des places.',
  'm.b1.first.pt': 'Transports publics et vélo : vos trajets sont dans l’onglet Trajet.',
  'm.b1.first.yearly': 'Votre demande annuelle est ouverte : son tour décide de votre place.',
  'm.b1.first.book': 'Réserver un jour',
};

const de: Record<Key, string> = {
  'm.b1.legendFirstCome': 'Tage werden sofort bewilligt, solange Plätze frei sind. Freie Tage zeigen die verbleibenden Plätze.',
  'm.b1.waitRound': 'Die Runde am {d0} entscheidet. Ergebnisse bis {d1}.',
  'm.b1.awaitsRound': 'Wartet auf die Runde dieses Zeitraums: Der Antrag kommt hinein, sobald das Büro sie einrichtet.',
  'm.b1.lateRound': 'Nach Antragsschluss gesendet: Nach der Runde am {d0} kommen Sie ans Ende der Warteliste.',
  'm.b1.ask.title': 'Ihr Antrag: {offer}',
  'm.b1.ask.round': 'Die Runde läuft am {d0}; Ergebnisse bis {d1}.',
  'm.b1.ask.noRound': 'Noch keine Runde entscheidet ihn: Er kommt in die Runde seines Zeitraums, sobald es sie gibt.',
  'm.b1.ask.late': 'Nach Antragsschluss gesendet: Nach der Runde am {d0} kommen Sie ans Ende der Warteliste.',
  'm.b1.ask.waitlisted': 'Auf der Warteliste, Nummer {n}.',
  'm.b1.ask.waitlistedNoRank': 'Auf der Warteliste.',
  'm.b1.ask.open': 'Antrag ansehen',
  'm.b1.first.title': 'Parkieren in den ersten Tagen',
  'm.b1.first.from': 'Sie beginnen am {d0}. Bis Sie einen eigenen Platz haben:',
  'm.b1.first.bookFirstCome': 'Buchen Sie einen Tag {offer} ({chf} pro Tag): sofort bewilligt, solange Plätze frei sind.',
  'm.b1.first.bookRound': 'Fragen Sie einen Tag {offer} an ({chf} pro Tag): Die tägliche Runde entscheidet am Arbeitstag davor.',
  'm.b1.first.bookFree': 'Buchen Sie einen Tag {offer}: sofort bewilligt, solange Plätze frei sind.',
  'm.b1.first.pt': 'ÖV und Velo: Ihre Wege stehen im Tab Arbeitsweg.',
  'm.b1.first.yearly': 'Ihr Jahresantrag ist offen: Seine Runde entscheidet über Ihren Platz.',
  'm.b1.first.book': 'Einen Tag buchen',
};

const it: Record<Key, string> = {
  'm.b1.legendFirstCome': 'I giorni sono concessi subito finché ci sono posti. I giorni liberi mostrano i posti rimasti.',
  'm.b1.waitRound': 'Decide il turno del {d0}. Risultati entro il {d1}.',
  'm.b1.awaitsRound': 'In attesa del turno di questo periodo: la richiesta vi entra appena l’ufficio lo prepara.',
  'm.b1.lateRound': 'Inviata dopo la chiusura delle richieste: dopo il turno del {d0}, va in fondo alla lista d’attesa.',
  'm.b1.ask.title': 'La sua richiesta: {offer}',
  'm.b1.ask.round': 'Il turno si svolge il {d0}; risultati entro il {d1}.',
  'm.b1.ask.noRound': 'Nessun turno la decide ancora: entra nel turno del suo periodo appena esiste.',
  'm.b1.ask.late': 'Inviata dopo la chiusura delle richieste: dopo il turno del {d0}, va in fondo alla lista d’attesa.',
  'm.b1.ask.waitlisted': 'In lista d’attesa, numero {n}.',
  'm.b1.ask.waitlistedNoRank': 'In lista d’attesa.',
  'm.b1.ask.open': 'Vedi la richiesta',
  'm.b1.first.title': 'Parcheggiare i primi giorni',
  'm.b1.first.from': 'Inizia il {d0}. Finché non ha un posto suo:',
  'm.b1.first.bookFirstCome': 'Prenoti un giorno di {offer} ({chf} al giorno): concesso subito finché ci sono posti.',
  'm.b1.first.bookRound': 'Chieda un giorno di {offer} ({chf} al giorno): il turno giornaliero decide il giorno lavorativo prima.',
  'm.b1.first.bookFree': 'Prenoti un giorno di {offer}: concesso subito finché ci sono posti.',
  'm.b1.first.pt': 'Trasporti pubblici e bici: i suoi tragitti sono nella scheda Tragitto.',
  'm.b1.first.yearly': 'La sua richiesta annuale è aperta: il suo turno decide il suo posto.',
  'm.b1.first.book': 'Prenota un giorno',
};

export const B1_DICTS = { en, fr, de, it };
