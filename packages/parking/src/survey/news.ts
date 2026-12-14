/**
 * Survey work package (SV5): the news the tool sends about the survey (signed Pendular, never naming
 * anyone else): opening, reminder, the draw's result for a winner, and the week check after a change.
 */
import type { EmployeeId, IsoDate, SurveyCampaign } from '../types.js';
import type { News } from '../contract/notify.js';
import { L } from '../engine/text.js';
import { fmtDate } from '../format.js';
import type { WeekCheckReason } from './answer.js';

const until = (d: IsoDate) => ({ fr: fmtDate(d, 'fr'), en: fmtDate(d, 'en'), de: fmtDate(d, 'de'), it: fmtDate(d, 'it') });
const answer = L('Répondre', 'Answer', 'Antworten', 'Rispondere');

function rewardLine(c: SurveyCampaign, lang: 'fr' | 'en' | 'de' | 'it'): string {
  if (c.reward.kind !== 'draw') return '';
  const prize = c.reward.prize[lang] ?? c.reward.prize.en ?? c.reward.prize.fr ?? '';
  return { fr: ` Tirage au sort parmi les réponses : ${prize}.`, en: ` Prize draw among the answers: ${prize}.`, de: ` Verlosung unter den Antworten: ${prize}.`, it: ` Estrazione tra le risposte: ${prize}.` }[lang];
}

export function surveyOpenNews(employeeId: EmployeeId, c: SurveyCampaign, to: IsoDate): News {
  const d = until(to);
  return {
    employeeId,
    kind: 'survey',
    title: L(`Enquête sur vos trajets ${c.year}`, `Commute survey ${c.year}`, `Umfrage zum Arbeitsweg ${c.year}`, `Sondaggio sul tragitto ${c.year}`),
    body: {
      fr: `Environ 2 minutes, presque tout est déjà rempli. Ouverte jusqu’au ${d.fr}.${rewardLine(c, 'fr')}`,
      en: `About 2 minutes, most of it filled in already. Open until ${d.en}.${rewardLine(c, 'en')}`,
      de: `Etwa 2 Minuten, das meiste ist schon ausgefüllt. Offen bis ${d.de}.${rewardLine(c, 'de')}`,
      it: `Circa 2 minuti, quasi tutto è già compilato. Aperto fino al ${d.it}.${rewardLine(c, 'it')}`,
    },
    action: { kind: 'survey', label: answer },
  };
}

export function surveyReminderNews(employeeId: EmployeeId, c: SurveyCampaign, to: IsoDate): News {
  const d = until(to);
  return {
    employeeId,
    kind: 'survey',
    title: L(`Enquête sur vos trajets ${c.year} : rappel`, `Commute survey ${c.year}: reminder`, `Umfrage zum Arbeitsweg ${c.year}: Erinnerung`, `Sondaggio sul tragitto ${c.year}: promemoria`),
    body: {
      fr: `Ouverte jusqu’au ${d.fr}.${rewardLine(c, 'fr')}`,
      en: `Open until ${d.en}.${rewardLine(c, 'en')}`,
      de: `Offen bis ${d.de}.${rewardLine(c, 'de')}`,
      it: `Aperto fino al ${d.it}.${rewardLine(c, 'it')}`,
    },
    action: { kind: 'survey', label: answer },
  };
}

export function surveyWinnerNews(employeeId: EmployeeId, c: SurveyCampaign): News {
  const prize = c.reward.kind === 'draw' ? c.reward.prize : L('', '', '', '');
  return {
    employeeId,
    kind: 'survey',
    title: L(`Tirage de l’enquête ${c.year}`, `Survey ${c.year} draw`, `Verlosung der Umfrage ${c.year}`, `Estrazione del sondaggio ${c.year}`),
    body: {
      fr: `Vous avez gagné : ${prize.fr ?? prize.en ?? ''}. Le bureau de la mobilité vous contacte.`,
      en: `You won: ${prize.en ?? prize.fr ?? ''}. The mobility desk will contact you.`,
      de: `Sie haben gewonnen: ${prize.de ?? prize.en ?? prize.fr ?? ''}. Das Mobilitätsbüro meldet sich.`,
      it: `Ha vinto: ${prize.it ?? prize.en ?? prize.fr ?? ''}. L’ufficio mobilità la contatterà.`,
    },
    from: 'desk',
  };
}

export function weekCheckNews(employeeId: EmployeeId, reason: WeekCheckReason): News {
  const why = {
    joiner: L('Après vos premières semaines', 'After your first weeks', 'Nach Ihren ersten Wochen', 'Dopo le sue prime settimane'),
    move: L('Après votre déménagement', 'After your move', 'Nach Ihrem Umzug', 'Dopo il suo trasloco'),
    benefit: L('Après le changement de votre abonnement ou de votre place', 'After the change to your permit or subsidy', 'Nach der Änderung Ihrer Bewilligung oder Ihres Beitrags', 'Dopo il cambio del suo permesso o contributo'),
    workDays: L('Après le changement de vos jours de travail', 'After the change to your work days', 'Nach der Änderung Ihrer Arbeitstage', 'Dopo il cambio dei suoi giorni di lavoro'),
  }[reason];
  return {
    employeeId,
    kind: 'survey',
    title: L('Votre semaine habituelle', 'Your usual week', 'Ihre übliche Woche', 'La sua settimana abituale'),
    body: { fr: `${why.fr} : un écran, déjà rempli.`, en: `${why.en}: one screen, already filled in.`, de: `${why.de}: ein Bildschirm, schon ausgefüllt.`, it: `${why.it}: una schermata, già compilata.` },
    action: { kind: 'weekCheck', label: L('Vérifier', 'Check', 'Prüfen', 'Verificare') },
  };
}
