import type { Dicts } from '@pareto/parking-ui';

/** Process flows (Cyprien 11 Dec): appeal against the desk ending or moving a permit. */
export const PF_DICTS: Dicts = {
  fr: {
    'm.pf.surveyFirst': 'Répondez d’abord à l’enquête sur vos trajets pour demander cette offre.',
    'm.pf.openSurvey': 'Répondre à l’enquête',
    'm.pf.appealEnd': 'Recours contre la fin possible jusqu’au {date}',
    'm.pf.appealMove': 'Recours contre le déplacement possible jusqu’au {date}',
  },
  en: {
    'm.pf.surveyFirst': 'Answer the commute survey first to ask for this offer.',
    'm.pf.openSurvey': 'Answer the survey',
    'm.pf.appealEnd': 'Appeal against the end possible until {date}',
    'm.pf.appealMove': 'Appeal against the move possible until {date}',
  },
  de: {
    'm.pf.surveyFirst': 'Beantworten Sie zuerst die Umfrage zum Arbeitsweg, um dieses Angebot zu beantragen.',
    'm.pf.openSurvey': 'Umfrage beantworten',
    'm.pf.appealEnd': 'Einsprache gegen das Ende möglich bis {date}',
    'm.pf.appealMove': 'Einsprache gegen die Verschiebung möglich bis {date}',
  },
  it: {
    'm.pf.surveyFirst': 'Risponda prima al sondaggio sul tragitto per chiedere questa offerta.',
    'm.pf.openSurvey': 'Rispondere al sondaggio',
    'm.pf.appealEnd': 'Ricorso contro la fine possibile fino al {date}',
    'm.pf.appealMove': 'Ricorso contro lo spostamento possibile fino al {date}',
  },
};
