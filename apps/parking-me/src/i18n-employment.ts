/** T13 words: a joiner's first day and survey invitation, a leaver's last day. Merged into DICTS in i18n.ts. */
const en = {
  'm.emp.startsOn': 'Welcome! Your first day is {day}. You can already ask for what you need from then on: a late permit request goes to the end of the waitlist.',
  'm.emp.leavesOn': 'Your last working day is {day}. What you hold ends that day; requests for later are closed.',
  'm.emp.surveyInvite': 'Tell us how you plan to come to work: about 5 minutes.',
  'm.sv.joiner': 'Welcome survey: open until {to}.',
};
const fr: typeof en = {
  'm.emp.startsOn': 'Bienvenue ! Votre premier jour est le {day}. Vous pouvez déjà demander ce qu’il vous faut dès ce jour-là : une demande d’abonnement tardive va en fin de liste d’attente.',
  'm.emp.leavesOn': 'Votre dernier jour de travail est le {day}. Ce que vous avez s’arrête ce jour-là ; les demandes pour après sont clôturées.',
  'm.emp.surveyInvite': 'Dites-nous comment vous pensez venir au travail : environ 5 minutes.',
  'm.sv.joiner': 'Sondage de bienvenue : ouvert jusqu’au {to}.',
};
const de: typeof en = {
  'm.emp.startsOn': 'Willkommen! Ihr erster Arbeitstag ist {day}. Sie können schon jetzt beantragen, was Sie ab dann brauchen: Ein später Antrag für eine Bewilligung kommt ans Ende der Warteliste.',
  'm.emp.leavesOn': 'Ihr letzter Arbeitstag ist {day}. Was Sie haben, endet an diesem Tag; Anträge für später werden geschlossen.',
  'm.emp.surveyInvite': 'Sagen Sie uns, wie Sie zur Arbeit kommen wollen: etwa 5 Minuten.',
  'm.sv.joiner': 'Willkommensumfrage: offen bis {to}.',
};
const it: typeof en = {
  'm.emp.startsOn': 'Benvenuto/a! Il suo primo giorno è il {day}. Può già chiedere ciò che le serve da quel giorno: una richiesta tardiva di permesso va in fondo alla lista d’attesa.',
  'm.emp.leavesOn': 'Il suo ultimo giorno di lavoro è il {day}. Ciò che ha termina quel giorno; le richieste per dopo sono chiuse.',
  'm.emp.surveyInvite': 'Ci dica come pensa di venire al lavoro: circa 5 minuti.',
  'm.sv.joiner': 'Sondaggio di benvenuto: aperto fino al {to}.',
};
export const EMPLOYMENT_DICTS = { en, fr, de, it };
