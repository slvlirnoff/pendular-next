import type { Dicts } from '@pareto/parking-ui';

/** Run 5 fix bundle R5: the employee app's new words. */
export const R5_DICTS: Dicts = {
  fr: {
    // Usage sim (run 3): next year's permit while this year's runs; carpool invitations and reminders.
    'm.us.heldUntil': 'Votre abonnement actuel court jusqu’au {date}. Cette demande est pour la période suivante ({from} – {to}).',
    'm.us.invitedOn': 'invité·e le {day}',
    'm.us.remindedOn': 'relancé·e le {day} à {time}',
    'm.us.remindSent': 'Rappel envoyé à {names} le {day} à {time}.',
    'm.us.remindAgain': 'Déjà relancé·e. Vous pourrez relancer dès le {day} à {time}.',
    'm.r5.nextFrom': 'Prochaine demande possible dès le {date} (une tous les {n} ans)',
  },
  en: {
    // Usage sim (run 3): next year's permit while this year's runs; carpool invitations and reminders.
    'm.us.heldUntil': 'Your current permit runs until {date}. This request is for the next period ({from} – {to}).',
    'm.us.invitedOn': 'invited on {day}',
    'm.us.remindedOn': 'reminded on {day} at {time}',
    'm.us.remindSent': 'Reminder sent to {names} on {day} at {time}.',
    'm.us.remindAgain': 'Already reminded. You can remind again from {day} at {time}.',
    'm.r5.nextFrom': 'Next possible from {date} (one every {n} years)',
  },
  de: {
    // Usage sim (run 3): next year's permit while this year's runs; carpool invitations and reminders.
    'm.us.heldUntil': 'Ihre aktuelle Bewilligung läuft bis {date}. Dieser Antrag gilt für die nächste Periode ({from} – {to}).',
    'm.us.invitedOn': 'eingeladen am {day}',
    'm.us.remindedOn': 'erinnert am {day} um {time}',
    'm.us.remindSent': 'Erinnerung an {names} gesendet am {day} um {time}.',
    'm.us.remindAgain': 'Bereits erinnert. Erneut erinnern ab {day} um {time}.',
    'm.r5.nextFrom': 'Nächster Antrag ab {date} möglich (einer alle {n} Jahre)',
  },
  it: {
    // Usage sim (run 3): next year's permit while this year's runs; carpool invitations and reminders.
    'm.us.heldUntil': 'Il suo permesso attuale vale fino al {date}. Questa richiesta è per il periodo successivo ({from} – {to}).',
    'm.us.invitedOn': 'invitato/a il {day}',
    'm.us.remindedOn': 'sollecitato/a il {day} alle {time}',
    'm.us.remindSent': 'Promemoria inviato a {names} il {day} alle {time}.',
    'm.us.remindAgain': 'Già sollecitato/a. Potrà sollecitare di nuovo dal {day} alle {time}.',
    'm.r5.nextFrom': 'Prossima richiesta possibile dal {date} (una ogni {n} anni)',
  },
};
