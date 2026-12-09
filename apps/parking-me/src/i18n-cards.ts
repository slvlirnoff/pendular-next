/**
 * Words of the request cards after R3: documents that the decision no longer needs, asking again
 * where an offer has no appeal, and the bike subsidy's period. Merged into DICTS by i18n.ts.
 */
const en = {
  'm.rq.proof.read': 'read by the desk',
  'm.rq.proof.notNeeded': 'not needed any more',
  'm.rq.askAgain': 'Ask again',
  'm.rq.bikeFirst': 'Your first bike subsidy in this {years}-year period.',
  'm.rq.bikeAgain': 'You had a bike subsidy on {d0}: one every {years} years, the next from {d1}.',
};

type Key = keyof typeof en;

const fr: Record<Key, string> = {
  'm.rq.proof.read': 'lu par le bureau',
  'm.rq.proof.notNeeded': 'n’est plus nécessaire',
  'm.rq.askAgain': 'Redemander',
  'm.rq.bikeFirst': 'Votre première subvention vélo de cette période de {years} ans.',
  'm.rq.bikeAgain': 'Vous avez eu une subvention vélo le {d0} : une tous les {years} ans, la prochaine dès le {d1}.',
};

const de: Record<Key, string> = {
  'm.rq.proof.read': 'vom Büro gelesen',
  'm.rq.proof.notNeeded': 'nicht mehr nötig',
  'm.rq.askAgain': 'Neu anfragen',
  'm.rq.bikeFirst': 'Ihr erster Velobeitrag in dieser {years}-Jahres-Periode.',
  'm.rq.bikeAgain': 'Sie hatten am {d0} einen Velobeitrag: einer alle {years} Jahre, der nächste ab {d1}.',
};

const it: Record<Key, string> = {
  'm.rq.proof.read': 'letto dall’ufficio',
  'm.rq.proof.notNeeded': 'non più necessario',
  'm.rq.askAgain': 'Richiedi di nuovo',
  'm.rq.bikeFirst': 'Il suo primo sussidio bici in questo periodo di {years} anni.',
  'm.rq.bikeAgain': 'Ha avuto un sussidio bici il {d0}: uno ogni {years} anni, il prossimo dal {d1}.',
};

export const CARD_DICTS = { en, fr, de, it };
