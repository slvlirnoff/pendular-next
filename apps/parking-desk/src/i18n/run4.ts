import type { Dicts } from '@pareto/parking-ui';

/** Usage simulation run 4 (Claire): an address change in the person's history, with who asked and the old address. */
const ORIGINS = ['employee', 'hr', 'desk', 'appeal', 'ask', 'upload'] as const;
type Words = Record<(typeof ORIGINS)[number], string>;

const lines = (move: Words, correction: Words, approved: string, refused: string): Record<string, string> => ({
  ...Object.fromEntries(ORIGINS.map((o) => [`person.hist.address.move.${o}`, move[o]])),
  ...Object.fromEntries(ORIGINS.map((o) => [`person.hist.address.correction.${o}`, correction[o]])),
  'person.hist.address.approved': approved,
  'person.hist.address.refused': refused,
});

export const RUN4: Dicts = {
  en: { 'person.wait.roundLate': 'Late: end of the waitlist; results when the desk publishes', 'd.r4.reopen': 'Reopen', 'd.r4.addressHistory': 'Address changes', ...lines(
    { employee: 'Move asked in the app: {from} → {to}, from {date}', hr: 'Move entered by HR: {from} → {to}, from {date}', desk: 'Move entered by the desk: {from} → {to}, from {date}', appeal: 'Move given in an appeal: {from} → {to}, from {date}', ask: 'Move given in answer to an address check: {from} → {to}, from {date}', upload: 'Move from the HR file: {from} → {to}, from {date}' },
    { employee: 'Address correction asked in the app: {from} → {to}', hr: 'Address corrected by HR: {from} → {to}', desk: 'Address corrected by the desk: {from} → {to}', appeal: 'Address correction given in an appeal: {from} → {to}', ask: 'Address correction given in answer to an address check: {from} → {to}', upload: 'Address corrected from the HR file: {from} → {to}' },
    'Address change approved: {from} → {to}',
    'Address change refused: {to}',
  ) },
  fr: { 'person.wait.roundLate': 'Tardive : fin de la liste d’attente ; résultats quand le bureau publie', 'd.r4.reopen': 'Rouvrir', 'd.r4.addressHistory': 'Changements d’adresse', ...lines(
    { employee: 'Déménagement demandé dans l’app : {from} → {to}, dès le {date}', hr: 'Déménagement saisi par les RH : {from} → {to}, dès le {date}', desk: 'Déménagement saisi par le bureau : {from} → {to}, dès le {date}', appeal: 'Déménagement indiqué dans un recours : {from} → {to}, dès le {date}', ask: 'Déménagement indiqué en réponse à une vérification d’adresse : {from} → {to}, dès le {date}', upload: 'Déménagement du fichier RH : {from} → {to}, dès le {date}' },
    { employee: 'Correction d’adresse demandée dans l’app : {from} → {to}', hr: 'Adresse corrigée par les RH : {from} → {to}', desk: 'Adresse corrigée par le bureau : {from} → {to}', appeal: 'Correction d’adresse indiquée dans un recours : {from} → {to}', ask: 'Correction d’adresse en réponse à une vérification : {from} → {to}', upload: 'Adresse corrigée depuis le fichier RH : {from} → {to}' },
    'Changement d’adresse accepté : {from} → {to}',
    'Changement d’adresse refusé : {to}',
  ) },
  de: { 'person.wait.roundLate': 'Verspätet: Ende der Warteliste; Ergebnis, wenn das Büro veröffentlicht', 'd.r4.reopen': 'Wieder öffnen', 'd.r4.addressHistory': 'Adressänderungen', ...lines(
    { employee: 'Umzug in der App gemeldet: {from} → {to}, ab {date}', hr: 'Umzug von HR erfasst: {from} → {to}, ab {date}', desk: 'Umzug vom Büro erfasst: {from} → {to}, ab {date}', appeal: 'Umzug in einem Rekurs angegeben: {from} → {to}, ab {date}', ask: 'Umzug als Antwort auf eine Adressprüfung: {from} → {to}, ab {date}', upload: 'Umzug aus der HR-Datei: {from} → {to}, ab {date}' },
    { employee: 'Adresskorrektur in der App gemeldet: {from} → {to}', hr: 'Adresse von HR korrigiert: {from} → {to}', desk: 'Adresse vom Büro korrigiert: {from} → {to}', appeal: 'Adresskorrektur in einem Rekurs angegeben: {from} → {to}', ask: 'Adresskorrektur als Antwort auf eine Prüfung: {from} → {to}', upload: 'Adresse aus der HR-Datei korrigiert: {from} → {to}' },
    'Adressänderung angenommen: {from} → {to}',
    'Adressänderung abgelehnt: {to}',
  ) },
  it: { 'person.wait.roundLate': 'Tardiva: in fondo alla lista d’attesa; risultati quando l’ufficio pubblica', 'd.r4.reopen': 'Riapri', 'd.r4.addressHistory': 'Cambi d’indirizzo', ...lines(
    { employee: 'Trasloco indicato nell’app: {from} → {to}, dal {date}', hr: 'Trasloco inserito dalle RU: {from} → {to}, dal {date}', desk: 'Trasloco inserito dall’ufficio: {from} → {to}, dal {date}', appeal: 'Trasloco indicato in un ricorso: {from} → {to}, dal {date}', ask: 'Trasloco indicato in risposta a una verifica dell’indirizzo: {from} → {to}, dal {date}', upload: 'Trasloco dal file RU: {from} → {to}, dal {date}' },
    { employee: 'Correzione dell’indirizzo chiesta nell’app: {from} → {to}', hr: 'Indirizzo corretto dalle RU: {from} → {to}', desk: 'Indirizzo corretto dall’ufficio: {from} → {to}', appeal: 'Correzione dell’indirizzo indicata in un ricorso: {from} → {to}', ask: 'Correzione dell’indirizzo in risposta a una verifica: {from} → {to}', upload: 'Indirizzo corretto dal file RU: {from} → {to}' },
    'Cambio d’indirizzo accettato: {from} → {to}',
    'Cambio d’indirizzo rifiutato: {to}',
  ) },
};
