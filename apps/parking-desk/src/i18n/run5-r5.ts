import type { Dicts } from '@pareto/parking-ui';

/** Run 5 fix bundle R5 (desk offers, fleet, modules): the desk's new words. */
export const RUN5_R5: Dicts = {
  fr: {
    'd.r5.tieDrawn': 'Égalité départagée par tirage au sort (tirage {seed})',
    'd.r5.pinTakes': 'Prend la place de {name}',
    'd.r5.lostToPin': 'perd sa place : {name} forcé·e dedans',
  },
  en: {
    'd.r5.tieDrawn': 'Tie decided by the seeded lottery (seed {seed})',
    'd.r5.pinTakes': 'Takes the space of {name}',
    'd.r5.lostToPin': 'loses the space: {name} pinned in',
  },
  de: {
    'd.r5.tieDrawn': 'Gleichstand per Los entschieden (Ziehung {seed})',
    'd.r5.pinTakes': 'Nimmt den Platz von {name}',
    'd.r5.lostToPin': 'verliert den Platz: {name} fix hinein',
  },
  it: {
    'd.r5.tieDrawn': 'Parità decisa per sorteggio (estrazione {seed})',
    'd.r5.pinTakes': 'Prende il posto di {name}',
    'd.r5.lostToPin': 'perde il posto: {name} forzato dentro',
  },
};
