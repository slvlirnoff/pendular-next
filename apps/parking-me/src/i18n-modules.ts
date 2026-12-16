/**
 * Modules (14 Dec 2026): the employee app's words for a company that runs no parking (or no
 * carpooling): no permit, space or gate in them. Merged into DICTS by i18n.ts.
 */
const en = {
  'm.mo.emp.startsOn': 'Your first day is {day}.',
  'm.mo.com.home': 'Address',
  'm.mo.changedSub': 'Moving, or something else to tell the desk',
  'm.mo.email.each.sub': 'Decisions and questions, as they happen.',
  'm.mo.email.digest.sub': 'A summary at the end of the day.',
  'm.mo.commute.foot': 'Door to door. Costs per year include passes, fuel and wear.',
  'm.mo.veh.none': 'No vehicle declared.',
};

const fr: Record<keyof typeof en, string> = {
  'm.mo.emp.startsOn': 'Votre premier jour est le {day}.',
  'm.mo.com.home': 'Adresse',
  'm.mo.changedSub': 'Déménagement, ou autre chose à dire au bureau',
  'm.mo.email.each.sub': 'Décisions et questions, au fur et à mesure.',
  'm.mo.email.digest.sub': 'Un résumé en fin de journée.',
  'm.mo.commute.foot': 'Porte à porte. Les coûts par an comprennent abonnements, carburant et usure.',
  'm.mo.veh.none': 'Aucun véhicule déclaré.',
};

const de: Record<keyof typeof en, string> = {
  'm.mo.emp.startsOn': 'Ihr erster Arbeitstag ist {day}.',
  'm.mo.com.home': 'Adresse',
  'm.mo.changedSub': 'Umzug oder etwas anderes für das Büro',
  'm.mo.email.each.sub': 'Entscheide und Fragen, sobald es sie gibt.',
  'm.mo.email.digest.sub': 'Eine Zusammenfassung am Ende des Tages.',
  'm.mo.commute.foot': 'Von Tür zu Tür. Die Kosten pro Jahr enthalten Abos, Treibstoff und Verschleiss.',
  'm.mo.veh.none': 'Kein Fahrzeug angegeben.',
};

const it: Record<keyof typeof en, string> = {
  'm.mo.emp.startsOn': 'Il suo primo giorno è il {day}.',
  'm.mo.com.home': 'Indirizzo',
  'm.mo.changedSub': 'Trasloco, o altro da dire all’ufficio',
  'm.mo.email.each.sub': 'Decisioni e domande, man mano che arrivano.',
  'm.mo.email.digest.sub': 'Un riepilogo a fine giornata.',
  'm.mo.commute.foot': 'Porta a porta. I costi annui comprendono abbonamenti, carburante e usura.',
  'm.mo.veh.none': 'Nessun veicolo dichiarato.',
};

export const MODULE_DICTS = { en, fr, de, it };
