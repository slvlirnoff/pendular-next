/**
 * Survey work package (SV0, Q7): ready, translated questions the desk can add to a campaign. The desk
 * may change a copy; the bank itself is the tool's. Business travel sits here (off by default, as
 * noted on 10 Dec for the survey work package).
 */
import type { SurveyQuestion } from '../types.js';
import { L } from '../engine/text.js';

const yesMaybeNo = [L('Oui', 'Yes', 'Ja', 'Sì'), L('Peut-être', 'Maybe', 'Vielleicht', 'Forse'), L('Non', 'No', 'Nein', 'No')];

export const SURVEY_BANK: (Omit<SurveyQuestion, 'id' | 'bankId'> & { bankId: string })[] = [
  {
    bankId: 'workTrips',
    text: L('À quelle fréquence faites-vous des déplacements professionnels ?', 'How often do you travel for work?', 'Wie oft sind Sie beruflich unterwegs?', 'Con quale frequenza viaggia per lavoro?'),
    kind: 'one',
    choices: [L('Jamais', 'Never', 'Nie', 'Mai'), L('Quelques fois par an', 'A few times a year', 'Einige Male im Jahr', 'Qualche volta all’anno'), L('Chaque mois', 'Every month', 'Jeden Monat', 'Ogni mese'), L('Chaque semaine', 'Every week', 'Jede Woche', 'Ogni settimana')],
    ask: 'all',
  },
  {
    bankId: 'workTripModes',
    text: L('Comment faites-vous vos déplacements professionnels ?', 'How do you make your work trips?', 'Womit machen Sie Ihre Geschäftsreisen?', 'Come fa i suoi viaggi di lavoro?'),
    kind: 'many',
    choices: [L('Train', 'Train', 'Bahn', 'Treno'), L('Voiture de la flotte', 'Fleet car', 'Flottenfahrzeug', 'Auto della flotta'), L('Ma voiture', 'My own car', 'Eigenes Auto', 'La mia auto'), L('Avion', 'Plane', 'Flugzeug', 'Aereo'), L('Vélo ou à pied', 'Bike or on foot', 'Velo oder zu Fuss', 'Bici o a piedi')],
    ask: 'all',
  },
  {
    bankId: 'bikeParking',
    text: L('Le parking vélo sur le site vous convient-il ?', 'Does the bike parking at the site meet your needs?', 'Genügen die Veloabstellplätze am Standort?', 'Il parcheggio bici in sede le basta?'),
    kind: 'scale',
    ask: 'all',
  },
  {
    bankId: 'fixedDaysCarpool',
    text: L('Partageriez-vous une voiture avec des collègues certains jours fixes ?', 'Would you share a car with colleagues on fixed days?', 'Würden Sie an festen Tagen ein Auto mit Kolleginnen und Kollegen teilen?', 'Condividerebbe un’auto con colleghi in giorni fissi?'),
    kind: 'one',
    choices: yesMaybeNo,
    ask: 'carDay',
  },
  {
    bankId: 'lunch',
    text: L('Quittez-vous le site à midi ?', 'Do you leave the site at lunchtime?', 'Verlassen Sie den Standort über Mittag?', 'Lascia la sede a pranzo?'),
    kind: 'one',
    choices: [L('Jamais', 'Never', 'Nie', 'Mai'), L('Parfois', 'Sometimes', 'Manchmal', 'A volte'), L('Souvent', 'Often', 'Oft', 'Spesso')],
    ask: 'all',
  },
  {
    bankId: 'other',
    text: L('Autre chose sur vos trajets ?', 'Anything else about getting to work?', 'Sonst noch etwas zum Arbeitsweg?', 'Altro sul tragitto casa-lavoro?'),
    kind: 'text',
    ask: 'all',
  },
];
