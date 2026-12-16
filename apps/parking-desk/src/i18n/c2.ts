import type { Dicts } from '@pareto/parking-ui';

/**
 * C2 (fix plan 2): an upheld appeal gives what the offer says (grant, subsidy, a reserve space
 * else top of the waitlist, top of the waitlist), shown on the task card before confirming; PT
 * connections in the arrival window ("2 PT connections between 07:00 and 08:00").
 */
export const C2: Dicts = {
  fr: {
    'd.task.upholdGives': 'Admettre le recours : {what}',
    'd.actHint.upholdAppeal.subsidy': 'accorde la subvention',
    'd.actHint.upholdAppeal.waitlistTop': 'premier·ère sur {n} en liste d’attente',
    'desk.done.upholdAppeal.subsidy': 'Recours admis : la subvention est accordée.',
    'desk.done.upholdAppeal.waitlistTop': 'Recours admis : premier·ère en liste d’attente.',
    'inbox.check.appeal.3': 'Ce que l’admission donne pour cette offre (sous « Admettre »)',
    'd.pt.connections': '{n, plural, =0 {Aucune correspondance TP} one {# correspondance TP} other {# correspondances TP}} entre {from} et {to}',
    'd.pt.connectionsEst': 'Jusqu’à {n, plural, one {# correspondance TP} other {# correspondances TP}} entre {from} et {to}',
    'd.pt.estimatedWhy': 'Au plus, d’après la fréquence du dernier bus ou tram (le trajet ne passe pas plus souvent que lui) ; les arrivées enregistrées par Paths remplacent l’estimation.',
    'd.pt.underMin': 'TP insuffisants (moins de {min})',
    'd.pt.onDay': 'Le {date} : {n, plural, =0 {aucune correspondance TP} one {# correspondance TP} other {# correspondances TP}} entre {from} et {to}',
    'd.pt.recordDiffers': 'le relevé du trajet en compte {n}, sur un autre jour d’horaire',
    'd.pt.onDayAtLeast': 'Le {date} : au moins {n, plural, one {# correspondance TP} other {# correspondances TP}} entre {from} et {to} (la réponse commence plus tard)',
  },
  en: {
    'd.task.upholdGives': 'Upholding the appeal: {what}',
    'd.actHint.upholdAppeal.subsidy': 'attributes the subsidy',
    'd.actHint.upholdAppeal.waitlistTop': 'first of {n} on the waitlist',
    'desk.done.upholdAppeal.subsidy': 'Appeal upheld: the subsidy is attributed.',
    'desk.done.upholdAppeal.waitlistTop': 'Appeal upheld: first on the waitlist.',
    'inbox.check.appeal.3': 'What upholding gives for this offer (under Uphold)',
    'd.pt.connections': '{n, plural, =0 {No PT connection} one {# PT connection} other {# PT connections}} between {from} and {to}',
    'd.pt.connectionsEst': 'Up to {n, plural, one {# PT connection} other {# PT connections}} between {from} and {to}',
    'd.pt.estimatedWhy': 'At most, from how often the last bus or tram runs (the trip cannot run more often than it); arrivals recorded from Paths replace the estimate.',
    'd.pt.underMin': 'bad PT (fewer than {min})',
    'd.pt.onDay': 'On {date}: {n, plural, =0 {no PT connection} one {# PT connection} other {# PT connections}} between {from} and {to}',
    'd.pt.recordDiffers': 'the commute record counts {n}, on another timetable day',
    'd.pt.onDayAtLeast': 'On {date}: at least {n, plural, one {# PT connection} other {# PT connections}} between {from} and {to} (the answer starts later)',
  },
  de: {
    'd.task.upholdGives': 'Einsprache gutheissen: {what}',
    'd.actHint.upholdAppeal.subsidy': 'bewilligt den Beitrag',
    'd.actHint.upholdAppeal.waitlistTop': 'zuerst von {n} auf der Warteliste',
    'desk.done.upholdAppeal.subsidy': 'Einsprache gutgeheissen: der Beitrag wird bewilligt.',
    'desk.done.upholdAppeal.waitlistTop': 'Einsprache gutgeheissen: zuoberst auf der Warteliste.',
    'inbox.check.appeal.3': 'Was das Gutheissen bei diesem Angebot gibt (unter «Gutheissen»)',
    'd.pt.connections': '{n, plural, =0 {Keine ÖV-Verbindung} one {# ÖV-Verbindung} other {# ÖV-Verbindungen}} zwischen {from} und {to}',
    'd.pt.connectionsEst': 'Bis zu {n, plural, one {# ÖV-Verbindung} other {# ÖV-Verbindungen}} zwischen {from} und {to}',
    'd.pt.estimatedWhy': 'Höchstens, aus dem Takt des letzten Busses oder Trams (die Reise fährt nicht öfter als er); von Paths aufgezeichnete Ankünfte ersetzen die Schätzung.',
    'd.pt.underMin': 'schlechter ÖV (weniger als {min})',
    'd.pt.onDay': 'Am {date}: {n, plural, =0 {keine ÖV-Verbindung} one {# ÖV-Verbindung} other {# ÖV-Verbindungen}} zwischen {from} und {to}',
    'd.pt.recordDiffers': 'der Pendelweg-Datensatz zählt {n}, an einem anderen Fahrplantag',
    'd.pt.onDayAtLeast': 'Am {date}: mindestens {n, plural, one {# ÖV-Verbindung} other {# ÖV-Verbindungen}} zwischen {from} und {to} (Antwort beginnt später)',
  },
  it: {
    'd.task.upholdGives': 'Accogliere il ricorso: {what}',
    'd.actHint.upholdAppeal.subsidy': 'concede il sussidio',
    'd.actHint.upholdAppeal.waitlistTop': 'primo su {n} in lista d’attesa',
    'desk.done.upholdAppeal.subsidy': 'Ricorso accolto: il sussidio è concesso.',
    'desk.done.upholdAppeal.waitlistTop': 'Ricorso accolto: in cima alla lista d’attesa.',
    'inbox.check.appeal.3': 'Cosa dà l’accoglimento per questa offerta (sotto «Accogliere»)',
    'd.pt.connections': '{n, plural, =0 {Nessun collegamento TP} one {# collegamento TP} other {# collegamenti TP}} tra le {from} e le {to}',
    'd.pt.connectionsEst': 'Fino a {n, plural, one {# collegamento TP} other {# collegamenti TP}} tra le {from} e le {to}',
    'd.pt.estimatedWhy': 'Al massimo, dalla frequenza dell’ultimo bus o tram (il viaggio non passa più spesso); gli arrivi registrati da Paths sostituiscono la stima.',
    'd.pt.underMin': 'TP insufficienti (meno di {min})',
    'd.pt.onDay': 'Il {date}: {n, plural, =0 {nessun collegamento TP} one {# collegamento TP} other {# collegamenti TP}} tra le {from} e le {to}',
    'd.pt.recordDiffers': 'il rilievo del tragitto ne conta {n}, in un altro giorno d’orario',
    'd.pt.onDayAtLeast': 'Il {date}: almeno {n, plural, one {# collegamento TP} other {# collegamenti TP}} tra le {from} e le {to} (la risposta inizia più tardi)',
  },
};
