import type { Dicts } from '@pareto/parking-ui';

/** R6 words: placement notes (d.note.*), history lines the API sends as keys (d.hist.*), events that had no words. */
export const R6: Dicts = {
  en: {
    'd.event.reminded': 'Reminder sent', 'd.event.partnerDeclined': 'Partner declined',
    'd.note.pinnedIn': 'pinned in by the desk', 'd.note.pinnedOut': 'pinned out by the desk', 'd.note.moved': 'moved to another car park by the desk',
    'd.note.overCapacity': 'granted over capacity (the tier grants everyone)', 'd.note.tieAtCutOff': 'tie at the cut-off, decided by the lottery',
    'd.note.floorIn': 'granted by the department floor', 'd.note.floorOut': 'gave way to the department floor',
    'd.note.onceChecked': 'would sit in a higher tier once the desk checks a declared field', 'd.note.ineligible': 'not eligible for the offer, granted as a desk exception',
    'd.note.eligibleOnceChecked': 'eligible once the desk checks a declared field', 'd.note.late': 'late', 'd.note.crew': 'crew {names}',
    'd.hist.replacedBy': 'Replaced by {id}', 'd.hist.askedFor': 'Asked for: {document}', 'd.hist.askedForWhy': 'Asked for: {document}. {reason}',
    'd.hist.reminded': 'Reminded {names}', 'd.hist.proofChecked': '{file}: {facts}', 'd.hist.proofCleared': '{file}: facts cleared',
    'd.more': 'more', 'd.less': 'less',
  },
  fr: {
    'd.event.reminded': 'Relance envoyée', 'd.event.partnerDeclined': 'Partenaire a refusé',
    'd.note.pinnedIn': 'placé·e d’office par le bureau', 'd.note.pinnedOut': 'écarté·e par le bureau', 'd.note.moved': 'déplacé·e vers un autre parking par le bureau',
    'd.note.overCapacity': 'accordé au-delà de la capacité (le palier accorde à tous)', 'd.note.tieAtCutOff': 'égalité à la limite, tranchée par tirage au sort',
    'd.note.floorIn': 'accordé grâce au plancher du département', 'd.note.floorOut': 'a cédé la place au plancher du département',
    'd.note.onceChecked': 'serait dans un palier plus haut une fois un champ déclaré vérifié', 'd.note.ineligible': 'pas éligible à l’offre, accordé par exception du bureau',
    'd.note.eligibleOnceChecked': 'éligible une fois un champ déclaré vérifié', 'd.note.late': 'tardive', 'd.note.crew': 'équipage {names}',
    'd.hist.replacedBy': 'Remplacée par {id}', 'd.hist.askedFor': 'Demandé : {document}', 'd.hist.askedForWhy': 'Demandé : {document}. {reason}',
    'd.hist.reminded': 'Relance à {names}', 'd.hist.proofChecked': '{file} : {facts}', 'd.hist.proofCleared': '{file} : données effacées',
    'd.more': 'plus', 'd.less': 'moins',
  },
  de: {
    'd.event.reminded': 'Erinnerung gesendet', 'd.event.partnerDeclined': 'Partner hat abgelehnt',
    'd.note.pinnedIn': 'vom Büro gesetzt', 'd.note.pinnedOut': 'vom Büro ausgeschlossen', 'd.note.moved': 'vom Büro in ein anderes Parking verschoben',
    'd.note.overCapacity': 'über der Kapazität vergeben (die Stufe vergibt an alle)', 'd.note.tieAtCutOff': 'Gleichstand an der Grenze, per Los entschieden',
    'd.note.floorIn': 'dank Mindestanteil der Abteilung vergeben', 'd.note.floorOut': 'hat dem Mindestanteil der Abteilung Platz gemacht',
    'd.note.onceChecked': 'stünde in einer höheren Stufe, sobald das Büro ein angegebenes Feld prüft', 'd.note.ineligible': 'nicht berechtigt, als Ausnahme des Büros vergeben',
    'd.note.eligibleOnceChecked': 'berechtigt, sobald das Büro ein angegebenes Feld prüft', 'd.note.late': 'verspätet', 'd.note.crew': 'Fahrgemeinschaft {names}',
    'd.hist.replacedBy': 'Ersetzt durch {id}', 'd.hist.askedFor': 'Angefordert: {document}', 'd.hist.askedForWhy': 'Angefordert: {document}. {reason}',
    'd.hist.reminded': 'Erinnert: {names}', 'd.hist.proofChecked': '{file}: {facts}', 'd.hist.proofCleared': '{file}: Angaben gelöscht',
    'd.more': 'mehr', 'd.less': 'weniger',
  },
  it: {
    'd.event.reminded': 'Promemoria inviato', 'd.event.partnerDeclined': 'Il partner ha rifiutato',
    'd.note.pinnedIn': 'inserito dall’ufficio', 'd.note.pinnedOut': 'escluso dall’ufficio', 'd.note.moved': 'spostato in un altro parcheggio dall’ufficio',
    'd.note.overCapacity': 'assegnato oltre la capacità (il livello assegna a tutti)', 'd.note.tieAtCutOff': 'parità al limite, decisa per sorteggio',
    'd.note.floorIn': 'assegnato grazie alla quota minima del reparto', 'd.note.floorOut': 'ha ceduto il posto alla quota minima del reparto',
    'd.note.onceChecked': 'sarebbe in un livello più alto una volta verificato un campo dichiarato', 'd.note.ineligible': 'non ha diritto all’offerta, assegnato come eccezione dell’ufficio',
    'd.note.eligibleOnceChecked': 'ha diritto una volta verificato un campo dichiarato', 'd.note.late': 'tardiva', 'd.note.crew': 'equipaggio {names}',
    'd.hist.replacedBy': 'Sostituita da {id}', 'd.hist.askedFor': 'Richiesto: {document}', 'd.hist.askedForWhy': 'Richiesto: {document}. {reason}',
    'd.hist.reminded': 'Promemoria a {names}', 'd.hist.proofChecked': '{file}: {facts}', 'd.hist.proofCleared': '{file}: dati cancellati',
    'd.more': 'altro', 'd.less': 'meno',
  },
};
