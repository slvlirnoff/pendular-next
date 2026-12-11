/**
 * R6 (run 5, N-13 to N-15): a yearly round late or still a draft when its period starts, a proof
 * the round left out, a day granted by a daily round, a km claim. Merged into DICTS by i18n.ts.
 */
const en = {
  'travel.claims.done.approvedKm': 'Km allowance approved, {chf} paid with the {month} salary.',
  'm.r6.resultsLate': 'Results are late; the mobility desk publishes them soon.',
  'm.r6.notDecided': 'Your {year} permit is not decided yet; the mobility desk publishes the results soon.',
  'm.r6.notDecidedKept': 'Your {year} permit is not decided yet. Until the results you keep your space at {carPark}, at the same fee.',
  'm.r6.proofWait': 'The mobility desk checks your document; your request is decided once it is checked.',
};

const fr: Record<keyof typeof en, string> = {
  'travel.claims.done.approvedKm': 'Indemnité kilométrique acceptée, {chf} versés avec le salaire de {month}.',
  'm.r6.resultsLate': 'Les résultats ont du retard ; le bureau de la mobilité les publie bientôt.',
  'm.r6.notDecided': 'Votre abonnement {year} n’est pas encore décidé ; le bureau de la mobilité publie bientôt les résultats.',
  'm.r6.notDecidedKept': 'Votre abonnement {year} n’est pas encore décidé. Jusqu’aux résultats, vous gardez votre place à {carPark}, au même tarif.',
  'm.r6.proofWait': 'Le bureau de la mobilité vérifie votre document ; votre demande est décidée une fois la vérification faite.',
};

const de: Record<keyof typeof en, string> = {
  'travel.claims.done.approvedKm': 'Kilometerentschädigung genehmigt, {chf} mit dem Lohn {month} ausbezahlt.',
  'm.r6.resultsLate': 'Die Ergebnisse verspäten sich; das Mobilitätsbüro veröffentlicht sie bald.',
  'm.r6.notDecided': 'Über Ihre Bewilligung {year} ist noch nicht entschieden; das Mobilitätsbüro veröffentlicht die Ergebnisse bald.',
  'm.r6.notDecidedKept': 'Über Ihre Bewilligung {year} ist noch nicht entschieden. Bis zu den Ergebnissen behalten Sie Ihren Platz in {carPark}, zum gleichen Preis.',
  'm.r6.proofWait': 'Das Mobilitätsbüro prüft Ihr Dokument; über Ihren Antrag wird nach der Prüfung entschieden.',
};

const it: Record<keyof typeof en, string> = {
  'travel.claims.done.approvedKm': 'Indennità chilometrica approvata, {chf} pagati con lo stipendio di {month}.',
  'm.r6.resultsLate': 'I risultati sono in ritardo; l’ufficio mobilità li pubblica a breve.',
  'm.r6.notDecided': 'Il suo permesso {year} non è ancora deciso; l’ufficio mobilità pubblica a breve i risultati.',
  'm.r6.notDecidedKept': 'Il suo permesso {year} non è ancora deciso. Fino ai risultati mantiene il suo posto a {carPark}, alla stessa tariffa.',
  'm.r6.proofWait': 'L’ufficio mobilità verifica il suo documento; la sua richiesta viene decisa dopo la verifica.',
};

export const R6_DICTS = { en, fr, de, it };
