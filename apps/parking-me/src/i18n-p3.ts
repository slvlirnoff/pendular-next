import type { Dicts } from '@pareto/parking-ui';

/** P3: what the employee reads of the desk's terms and changes on a grant (the change lines are GRANT_WORDS in @pareto/parking). */
export const P3_DICTS: Dicts = {
  fr: {
    'm.p3.condition': 'À envoyer d’ici le {date} : {doc}. Répondez au message du bureau avec le document.',
    'm.p3.conditionMet': 'Document reçu : {doc}.',
    'm.p3.suspended': 'Suspendu du {from} au {to} : pas de tarif, votre place est gardée.',
    'm.p3.plate': 'Plaque à l’entrée : {plate}',
    'm.p3.changes': 'Changements par le bureau',
  },
  en: {
    'm.p3.condition': 'To send by {date}: {doc}. Answer the desk’s message with the document.',
    'm.p3.conditionMet': 'Document received: {doc}.',
    'm.p3.suspended': 'Suspended {from} to {to}: no fee, your place is kept.',
    'm.p3.plate': 'Plate at the gate: {plate}',
    'm.p3.changes': 'Changes by the desk',
  },
  de: {
    'm.p3.condition': 'Bis {date} zu senden: {doc}. Beantworten Sie die Nachricht des Büros mit dem Dokument.',
    'm.p3.conditionMet': 'Dokument erhalten: {doc}.',
    'm.p3.suspended': 'Ausgesetzt vom {from} bis {to}: keine Gebühr, Ihr Platz bleibt.',
    'm.p3.plate': 'Kennzeichen an der Einfahrt: {plate}',
    'm.p3.changes': 'Änderungen durch das Büro',
  },
  it: {
    'm.p3.condition': 'Da inviare entro il {date}: {doc}. Risponda al messaggio dell’ufficio con il documento.',
    'm.p3.conditionMet': 'Documento ricevuto: {doc}.',
    'm.p3.suspended': 'Sospeso dal {from} al {to}: nessuna tariffa, il suo posto resta.',
    'm.p3.plate': 'Targa all’ingresso: {plate}',
    'm.p3.changes': 'Modifiche dell’ufficio',
  },
};
