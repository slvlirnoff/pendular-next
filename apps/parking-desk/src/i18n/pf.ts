import type { Dicts } from '@pareto/parking-ui';

/**
 * Process flows (Cyprien 11 Dec): appeal against a permit the desk ended or moved, the offered space
 * withdrawn after the answer window, the "How it works" page and the offer's Process tab.
 */
export const PF: Dicts = {
  fr: {
    'inbox.why.expiredOffer': 'Place proposée sans réponse dans le délai : recontacter {name}',
    'desk.done.upholdAppeal.revertedEnd': 'Recours admis : l’abonnement court à nouveau.',
    'desk.done.upholdAppeal.revertedMove': 'Recours admis : l’abonnement revient dans son parking.',
    'd.actHint.upholdAppeal.revert': 'annule le changement fait par le bureau',
  },
  en: {
    'inbox.why.expiredOffer': 'Space offered not answered in time: get back to {name}',
    'desk.done.upholdAppeal.revertedEnd': 'Appeal upheld: the permit runs again.',
    'desk.done.upholdAppeal.revertedMove': 'Appeal upheld: the permit is back in its car park.',
    'd.actHint.upholdAppeal.revert': 'reverts the desk’s change',
  },
  de: {
    'inbox.why.expiredOffer': 'Angebotener Platz nicht rechtzeitig beantwortet: {name} kontaktieren',
    'desk.done.upholdAppeal.revertedEnd': 'Einsprache gutgeheissen: die Bewilligung läuft wieder.',
    'desk.done.upholdAppeal.revertedMove': 'Einsprache gutgeheissen: die Bewilligung ist wieder in ihrem Parking.',
    'd.actHint.upholdAppeal.revert': 'macht die Änderung des Büros rückgängig',
  },
  it: {
    'inbox.why.expiredOffer': 'Posto proposto senza risposta in tempo: ricontattare {name}',
    'desk.done.upholdAppeal.revertedEnd': 'Ricorso accolto: il permesso è di nuovo valido.',
    'desk.done.upholdAppeal.revertedMove': 'Ricorso accolto: il permesso torna nel suo parcheggio.',
    'd.actHint.upholdAppeal.revert': 'annulla la modifica dell’ufficio',
  },
};
