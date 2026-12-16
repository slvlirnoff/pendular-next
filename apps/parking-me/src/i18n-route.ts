/**
 * Words of the routing fix (R2): what happens next after asking, one sentence per route from the
 * engine's `routeOf`, so the form, the confirmation and the card say the same thing; the bike
 * subsidy's item and invoice date. Merged into DICTS by i18n.ts; every language has every key.
 */
const en = {
  'm.route.round': 'Decided in the allocation round; you will see your rank and why.',
  'm.route.lateWaitlist': 'The round has closed: you go to the end of the waitlist.',
  'm.route.firstCome': 'Attributed in the order requests arrive while spaces last, else the waitlist.',
  'm.route.instant': 'Attributed at once if the rules fit.',
  'm.route.instantSpotCheck': 'Attributed at once if the rules fit; the desk may check your receipt later.',
  'm.route.deskChecksFirst': 'The desk checks your document within 5 working days, then attributes it.',
  'm.route.deskReview': 'The desk reads it and answers within 5 working days.',
  'm.route.partners': 'Your partners confirm first; then it is attributed at once if the rules fit.',
  'm.next.round': '{name}: sent. It is decided in the allocation round.',
  'm.next.lateWaitlist': '{name}: sent after the closing date. It comes after the requests sent in time; you get the result when the round is published.',
  'm.next.firstCome': '{name}: sent. It is attributed in the order requests arrive.',
  'm.next.instant': '{name}: sent.',
  'm.next.instantSpotCheck': '{name}: sent. The desk may check your receipt later.',
  'm.next.deskChecksFirst': '{name}: sent. The desk checks your document within 5 working days, then attributes it.',
  'm.next.deskReview': '{name}: sent. The desk answers within 5 working days.',
  'm.next.partners': '{name}: sent. Your partners confirm first; then it is attributed at once if the rules fit.',
  'm.form.bikeItem': 'Item bought',
  'm.form.item.bike': 'A bike (up to CHF {cap})', 'm.form.item.ebike': 'An e-bike (up to CHF {cap})',
  'm.form.invoiceDate': 'Date on the invoice', 'm.form.invoiceDateHelp': 'The subsidy covers 3 years from the day the desk attributes it.',
  'm.form.miss.item': 'Say whether it is a bike or an e-bike.', 'm.form.miss.invoiceDate': 'Enter the date on the invoice (today at the latest).',
};
export type RouteKey = keyof typeof en;

const fr: Record<RouteKey, string> = {
  'm.route.round': 'Décidé au tour d’attribution ; vous verrez votre rang et pourquoi.',
  'm.route.lateWaitlist': 'Le tour est clos : vous allez en fin de liste d’attente.',
  'm.route.firstCome': 'Accordé dans l’ordre d’arrivée tant qu’il reste des places, sinon liste d’attente.',
  'm.route.instant': 'Accordé tout de suite si les règles sont remplies.',
  'm.route.instantSpotCheck': 'Accordé tout de suite si les règles sont remplies ; le bureau peut vérifier votre quittance ensuite.',
  'm.route.deskChecksFirst': 'Le bureau vérifie votre justificatif dans les 5 jours ouvrés, puis accorde la demande.',
  'm.route.deskReview': 'Le bureau lit la demande et répond dans les 5 jours ouvrés.',
  'm.route.partners': 'Vos partenaires confirment d’abord ; ensuite c’est accordé tout de suite si les règles sont remplies.',
  'm.next.round': '{name} : envoyé. C’est décidé au tour d’attribution.',
  'm.next.lateWaitlist': '{name} : envoyé après la date de clôture. La demande passe après celles envoyées à temps ; vous recevez le résultat à la publication du tour.',
  'm.next.firstCome': '{name} : envoyé. C’est accordé dans l’ordre d’arrivée.',
  'm.next.instant': '{name} : envoyé.',
  'm.next.instantSpotCheck': '{name} : envoyé. Le bureau peut vérifier votre quittance ensuite.',
  'm.next.deskChecksFirst': '{name} : envoyé. Le bureau vérifie votre justificatif dans les 5 jours ouvrés, puis accorde la demande.',
  'm.next.deskReview': '{name} : envoyé. Le bureau répond dans les 5 jours ouvrés.',
  'm.next.partners': '{name} : envoyé. Vos partenaires confirment d’abord ; ensuite c’est accordé tout de suite si les règles sont remplies.',
  'm.form.bikeItem': 'Article acheté',
  'm.form.item.bike': 'Un vélo (jusqu’à CHF {cap})', 'm.form.item.ebike': 'Un vélo électrique (jusqu’à CHF {cap})',
  'm.form.invoiceDate': 'Date de la facture', 'm.form.invoiceDateHelp': 'La subvention couvre 3 ans dès le jour où le bureau de la mobilité l’accorde.',
  'm.form.miss.item': 'Indiquez s’il s’agit d’un vélo ou d’un vélo électrique.', 'm.form.miss.invoiceDate': 'Indiquez la date de la facture (aujourd’hui au plus tard).',
};

const de: Record<RouteKey, string> = {
  'm.route.round': 'In der Zuteilungsrunde entschieden; Sie sehen Ihren Rang und warum.',
  'm.route.lateWaitlist': 'Die Runde ist geschlossen: Sie kommen ans Ende der Warteliste.',
  'm.route.firstCome': 'In der Reihenfolge der Anträge bewilligt, solange Plätze frei sind, sonst Warteliste.',
  'm.route.instant': 'Sofort bewilligt, wenn die Regeln passen.',
  'm.route.instantSpotCheck': 'Sofort bewilligt, wenn die Regeln passen; das Büro kann Ihre Quittung später prüfen.',
  'm.route.deskChecksFirst': 'Das Büro prüft Ihren Beleg innert 5 Arbeitstagen und bewilligt dann den Antrag.',
  'm.route.deskReview': 'Das Büro liest den Antrag und antwortet innert 5 Arbeitstagen.',
  'm.route.partners': 'Zuerst bestätigen Ihre Partner; dann wird sofort bewilligt, wenn die Regeln passen.',
  'm.next.round': '{name}: gesendet. Entschieden wird in der Zuteilungsrunde.',
  'm.next.lateWaitlist': '{name}: nach Antragsschluss gesendet. Der Antrag kommt nach den rechtzeitig gesendeten; Sie erhalten das Ergebnis, wenn die Runde veröffentlicht ist.',
  'm.next.firstCome': '{name}: gesendet. Bewilligt wird in der Reihenfolge der Anträge.',
  'm.next.instant': '{name}: gesendet.',
  'm.next.instantSpotCheck': '{name}: gesendet. Das Büro kann Ihre Quittung später prüfen.',
  'm.next.deskChecksFirst': '{name}: gesendet. Das Büro prüft Ihren Beleg innert 5 Arbeitstagen und bewilligt dann den Antrag.',
  'm.next.deskReview': '{name}: gesendet. Das Büro antwortet innert 5 Arbeitstagen.',
  'm.next.partners': '{name}: gesendet. Zuerst bestätigen Ihre Partner; dann wird sofort bewilligt, wenn die Regeln passen.',
  'm.form.bikeItem': 'Gekaufter Artikel',
  'm.form.item.bike': 'Ein Velo (bis CHF {cap})', 'm.form.item.ebike': 'Ein E-Bike (bis CHF {cap})',
  'm.form.invoiceDate': 'Datum der Rechnung', 'm.form.invoiceDateHelp': 'Der Beitrag gilt 3 Jahre ab dem Tag, an dem das Mobilitätsbüro ihn bewilligt.',
  'm.form.miss.item': 'Geben Sie an, ob es ein Velo oder ein E-Bike ist.', 'm.form.miss.invoiceDate': 'Geben Sie das Rechnungsdatum ein (spätestens heute).',
};

const it: Record<RouteKey, string> = {
  'm.route.round': 'Deciso al turno di assegnazione; vedrà il suo rango e perché.',
  'm.route.lateWaitlist': 'Il turno è chiuso: va in fondo alla lista d’attesa.',
  'm.route.firstCome': 'Concesso nell’ordine di arrivo finché ci sono posti, altrimenti lista d’attesa.',
  'm.route.instant': 'Concesso subito se le regole sono soddisfatte.',
  'm.route.instantSpotCheck': 'Concesso subito se le regole sono soddisfatte; l’ufficio può verificare la ricevuta dopo.',
  'm.route.deskChecksFirst': 'L’ufficio verifica il documento entro 5 giorni lavorativi, poi concede la richiesta.',
  'm.route.deskReview': 'L’ufficio legge la richiesta e risponde entro 5 giorni lavorativi.',
  'm.route.partners': 'Prima confermano i suoi partner; poi è concesso subito se le regole sono soddisfatte.',
  'm.next.round': '{name}: inviato. Si decide al turno di assegnazione.',
  'm.next.lateWaitlist': '{name}: inviato dopo la data di chiusura. La richiesta viene dopo quelle inviate in tempo; riceve il risultato quando il turno è pubblicato.',
  'm.next.firstCome': '{name}: inviato. È concesso nell’ordine di arrivo.',
  'm.next.instant': '{name}: inviato.',
  'm.next.instantSpotCheck': '{name}: inviato. L’ufficio può verificare la ricevuta dopo.',
  'm.next.deskChecksFirst': '{name}: inviato. L’ufficio verifica il documento entro 5 giorni lavorativi, poi concede la richiesta.',
  'm.next.deskReview': '{name}: inviato. L’ufficio risponde entro 5 giorni lavorativi.',
  'm.next.partners': '{name}: inviato. Prima confermano i suoi partner; poi è concesso subito se le regole sono soddisfatte.',
  'm.form.bikeItem': 'Articolo acquistato',
  'm.form.item.bike': 'Una bici (fino a CHF {cap})', 'm.form.item.ebike': 'Una e-bike (fino a CHF {cap})',
  'm.form.invoiceDate': 'Data della fattura', 'm.form.invoiceDateHelp': 'Il sussidio copre 3 anni dal giorno in cui l’ufficio mobilità lo concede.',
  'm.form.miss.item': 'Indichi se è una bici o una e-bike.', 'm.form.miss.invoiceDate': 'Indichi la data della fattura (al più tardi oggi).',
};

export const ROUTE_DICTS = { en, fr, de, it };
