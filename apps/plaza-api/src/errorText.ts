/**
 * The shop's and Pocket's error messages in the customer's language. The browser sends its language
 * in X-Plaza-Lang; English is the message the code throws. A message with names or amounts in it
 * carries a key and its values (ShopError's `text`); a fixed message is looked up by its English words.
 * Text from an operator (an OSDM problem) stays as the operator wrote it.
 */
import type { Lang } from './domain/types.js';

type Tr = { de: string; fr: string; it: string };

/** Fixed messages, by their English words. */
const FIXED: Record<string, Tr> = {
  'this ticket was already paid back': { de: 'Dieses Billett wurde bereits erstattet.', fr: 'Ce billet a déjà été remboursé.', it: 'Questo biglietto è già stato rimborsato.' },
  'unknown travel card': { de: 'Unbekannte Ermässigungskarte.', fr: 'Carte de réduction inconnue.', it: 'Carta di riduzione sconosciuta.' },
  'enter the e-mail of the person booking': { de: 'Geben Sie die E-Mail der buchenden Person ein.', fr: 'Indiquez l’e-mail de la personne qui réserve.', it: 'Indichi l’e-mail di chi prenota.' },
  'pick the first day of the pass': { de: 'Wählen Sie den ersten Tag des Abos.', fr: 'Choisissez le premier jour de l’abonnement.', it: 'Scelga il primo giorno dell’abbonamento.' },
  'pick the zones of the pass': { de: 'Wählen Sie die Zonen des Abos.', fr: 'Choisissez les zones de l’abonnement.', it: 'Scelga le zone dell’abbonamento.' },
  'pick the first day': { de: 'Wählen Sie den ersten Tag.', fr: 'Choisissez le premier jour.', it: 'Scelga il primo giorno.' },
  'enter a valid e-mail': { de: 'Geben Sie eine gültige E-Mail-Adresse ein.', fr: 'Indiquez une adresse e-mail valable.', it: 'Indichi un indirizzo e-mail valido.' },
  'the basket is empty': { de: 'Der Warenkorb ist leer.', fr: 'Le panier est vide.', it: 'Il carrello è vuoto.' },
  'the Junior travelcard is for children aged 6 to 15': { de: 'Die Junior-Karte gilt für Kinder von 6 bis 15 Jahren.', fr: 'La carte Junior est pour les enfants de 6 à 15 ans.', it: 'La carta Junior è per bambini dai 6 ai 15 anni.' },
  'a child with a Junior travelcard travels with someone aged 16 or older': { de: 'Ein Kind mit Junior-Karte reist mit einer Person ab 16 Jahren.', fr: 'Un enfant avec la carte Junior voyage avec une personne de 16 ans ou plus.', it: 'Un bambino con la carta Junior viaggia con una persona di almeno 16 anni.' },
  'already paid': { de: 'Bereits bezahlt.', fr: 'Déjà payé.', it: 'Già pagato.' },
  'basket can no longer be changed': { de: 'Der Warenkorb kann nicht mehr geändert werden.', fr: 'Le panier ne peut plus être modifié.', it: 'Il carrello non può più essere modificato.' },
  'this pick-up arrives too late for the train': { de: 'Mit dieser Abholung erreichen Sie den Zug nicht.', fr: 'Avec cette prise en charge, vous manquez le train.', it: 'Con questo ritiro non arriva in tempo per il treno.' },
  'no offer': { de: 'Kein Angebot.', fr: 'Aucune offre.', it: 'Nessuna offerta.' },
  'no payment': { de: 'Keine Zahlung.', fr: 'Aucun paiement.', it: 'Nessun pagamento.' },
  'there is no card payment to refund': { de: 'Es gibt keine Kartenzahlung, die erstattet werden kann.', fr: 'Il n’y a pas de paiement par carte à rembourser.', it: 'Non c’è un pagamento con carta da rimborsare.' },
  'ask for a refund first': { de: 'Fragen Sie zuerst eine Erstattung an.', fr: 'Demandez d’abord un remboursement.', it: 'Chieda prima un rimborso.' },
  'add at least one traveller': { de: 'Fügen Sie mindestens eine reisende Person hinzu.', fr: 'Ajoutez au moins un voyageur.', it: 'Aggiunga almeno un viaggiatore.' },
  'add the travellers first': { de: 'Fügen Sie zuerst die Reisenden hinzu.', fr: 'Ajoutez d’abord les voyageurs.', it: 'Aggiunga prima i viaggiatori.' },
  'basket not found': { de: 'Warenkorb nicht gefunden.', fr: 'Panier introuvable.', it: 'Carrello non trovato.' },
  'no PDF for this ticket': { de: 'Für dieses Billett gibt es kein PDF.', fr: 'Pas de PDF pour ce billet.', it: 'Nessun PDF per questo biglietto.' },
  'no such ride': { de: 'Fahrt nicht gefunden.', fr: 'Course introuvable.', it: 'Corsa non trovata.' },
  'no such ticket on this order': { de: 'Dieses Billett gehört nicht zu dieser Bestellung.', fr: 'Ce billet ne fait pas partie de cette commande.', it: 'Questo biglietto non fa parte di questo ordine.' },
  'no such ticket': { de: 'Billett nicht gefunden.', fr: 'Billet introuvable.', it: 'Biglietto non trovato.' },
  'no such traveller': { de: 'Reisende Person nicht gefunden.', fr: 'Voyageur introuvable.', it: 'Viaggiatore non trovato.' },
  'hold the seats first': { de: 'Reservieren Sie zuerst die Plätze.', fr: 'Réservez d’abord les places.', it: 'Riservi prima i posti.' },
  'nothing is held': { de: 'Es sind keine Plätze reserviert.', fr: 'Aucune place n’est retenue.', it: 'Nessun posto è riservato.' },
  'nothing is pending on this ticket': { de: 'Für dieses Billett ist nichts offen.', fr: 'Rien n’est en attente pour ce billet.', it: 'Nulla è in sospeso per questo biglietto.' },
  'every ticket of this part is already refunded': { de: 'Alle Billette dieses Teils sind bereits erstattet.', fr: 'Tous les billets de cette partie sont déjà remboursés.', it: 'Tutti i biglietti di questa parte sono già rimborsati.' },
  'nothing to refund': { de: 'Nichts zu erstatten.', fr: 'Rien à rembourser.', it: 'Niente da rimborsare.' },
  'pick a pass': { de: 'Wählen Sie ein Abo.', fr: 'Choisissez un abonnement.', it: 'Scelga un abbonamento.' },
  'unknown pass or card': { de: 'Unbekanntes Abo oder unbekannte Karte.', fr: 'Abonnement ou carte inconnus.', it: 'Abbonamento o carta sconosciuti.' },
  'unknown pass': { de: 'Unbekanntes Abo.', fr: 'Abonnement inconnu.', it: 'Abbonamento sconosciuto.' },
  'a pass is paid on its own; book the ride after it': { de: 'Ein Abo wird einzeln bezahlt. Buchen Sie die Fahrt danach.', fr: 'Un abonnement se paie seul. Réservez la course ensuite.', it: 'Un abbonamento si paga da solo. Prenoti la corsa dopo.' },
  'a pass is for one person: give only the holder': { de: 'Ein Abo gilt für eine Person: Geben Sie nur die Inhaberin oder den Inhaber an.', fr: 'Un abonnement est pour une personne : indiquez seulement le titulaire.', it: 'Un abbonamento è per una persona: indichi solo il titolare.' },
  'from and to are the same': { de: 'Start und Ziel sind gleich.', fr: 'Le départ et l’arrivée sont identiques.', it: 'Partenza e arrivo sono uguali.' },
  'pick a place from the list': { de: 'Wählen Sie einen Ort aus der Liste.', fr: 'Choisissez un lieu dans la liste.', it: 'Scelga un luogo dalla lista.' },
  'pick a product': { de: 'Wählen Sie ein Produkt.', fr: 'Choisissez un produit.', it: 'Scelga un prodotto.' },
  'unknown product': { de: 'Unbekanntes Produkt.', fr: 'Produit inconnu.', it: 'Prodotto sconosciuto.' },
  'the refund offer ran out, ask again': { de: 'Das Erstattungsangebot ist abgelaufen. Fragen Sie erneut an.', fr: 'L’offre de remboursement a expiré. Redemandez-la.', it: 'L’offerta di rimborso è scaduta. La richieda di nuovo.' },
  'accept the terms to pay': { de: 'Akzeptieren Sie die AGB, um zu bezahlen.', fr: 'Acceptez les conditions pour payer.', it: 'Accetti le condizioni per pagare.' },
  'pick a date and a time': { de: 'Wählen Sie Datum und Zeit.', fr: 'Choisissez une date et une heure.', it: 'Scelga data e ora.' },
  'every traveller needs a name and a date of birth': { de: 'Jede reisende Person braucht Namen und Geburtsdatum.', fr: 'Chaque voyageur a besoin d’un nom et d’une date de naissance.', it: 'Ogni viaggiatore ha bisogno di nome e data di nascita.' },
  // Pocket
  'enter the date of birth': { de: 'Geben Sie das Geburtsdatum ein.', fr: 'Indiquez la date de naissance.', it: 'Indichi la data di nascita.' },
  'this link has expired or was used': { de: 'Dieser Link ist abgelaufen oder wurde schon verwendet.', fr: 'Ce lien a expiré ou a déjà été utilisé.', it: 'Questo link è scaduto o è già stato usato.' },
  'enter the first and last name': { de: 'Geben Sie Vor- und Nachnamen ein.', fr: 'Indiquez le prénom et le nom.', it: 'Indichi nome e cognome.' },
  'you can only add profiles for children under 18': { de: 'Sie können nur Profile für Kinder unter 18 anlegen.', fr: 'Vous ne pouvez ajouter que des profils d’enfants de moins de 18 ans.', it: 'Può aggiungere solo profili di bambini sotto i 18 anni.' },
  'no such permission': { de: 'Berechtigung nicht gefunden.', fr: 'Autorisation introuvable.', it: 'Autorizzazione non trovata.' },
  'no such person': { de: 'Person nicht gefunden.', fr: 'Personne introuvable.', it: 'Persona non trovata.' },
  'not one of your people': { de: 'Diese Person gehört nicht zu Ihren Personen.', fr: 'Cette personne ne fait pas partie de vos personnes.', it: 'Questa persona non è tra le sue persone.' },
  'this is your own link': { de: 'Das ist Ihr eigener Link.', fr: 'C’est votre propre lien.', it: 'È il suo link.' },
  'this is your own link: send it to the person who books for you': { de: 'Das ist Ihr eigener Link: Senden Sie ihn der Person, die für Sie bucht.', fr: 'C’est votre propre lien : envoyez-le à la personne qui réserve pour vous.', it: 'È il suo link: lo invii alla persona che prenota per lei.' },
  'no such provider': { de: 'Anbieter nicht gefunden.', fr: 'Fournisseur introuvable.', it: 'Fornitore non trovato.' },
  'sign in with SwissPass first': { de: 'Melden Sie sich zuerst mit SwissPass an.', fr: 'Connectez-vous d’abord avec SwissPass.', it: 'Acceda prima con SwissPass.' },
  'walking speed: slow, normal or fast': { de: 'Gehtempo: langsam, normal oder schnell.', fr: 'Vitesse de marche : lente, normale ou rapide.', it: 'Velocità a piedi: lenta, normale o veloce.' },
};

/** Messages with values, by key. */
const KEYED: Record<string, Tr> = {
  card_changed_none: { de: 'SwissPass zeigt für {name} keine gültige Ermässigungskarte mehr. Die Preise sind angepasst: Prüfen Sie sie und buchen Sie erneut.', fr: 'Le SwissPass de {name} ne montre plus de carte de réduction valable. Les prix sont mis à jour : vérifiez-les et réservez à nouveau.', it: 'Lo SwissPass di {name} non mostra più una carta di riduzione valida. I prezzi sono aggiornati: li verifichi e prenoti di nuovo.' },
  card_changed_ga: { de: 'SwissPass zeigt für {name} kein gültiges GA mehr. Die Preise sind angepasst: Prüfen Sie sie und buchen Sie erneut.', fr: 'Le SwissPass de {name} ne montre plus d’AG valable. Les prix sont mis à jour : vérifiez-les et réservez à nouveau.', it: 'Lo SwissPass di {name} non mostra più un AG valido. I prezzi sono aggiornati: li verifichi e prenoti di nuovo.' },
  'card_changed_half-fare': { de: 'SwissPass zeigt für {name} kein gültiges Halbtax mehr. Die Preise sind angepasst: Prüfen Sie sie und buchen Sie erneut.', fr: 'Le SwissPass de {name} ne montre plus de demi-tarif valable. Les prix sont mis à jour : vérifiez-les et réservez à nouveau.', it: 'Lo SwissPass di {name} non mostra più un metà-prezzo valido. I prezzi sono aggiornati: li verifichi e prenoti di nuovo.' },
  card_changed_junior: { de: 'SwissPass zeigt für {name} keine gültige Junior-Karte mehr. Die Preise sind angepasst: Prüfen Sie sie und buchen Sie erneut.', fr: 'Le SwissPass de {name} ne montre plus de carte Junior valable. Les prix sont mis à jour : vérifiez-les et réservez à nouveau.', it: 'Lo SwissPass di {name} non mostra più una carta Junior valida. I prezzi sono aggiornati: li verifichi e prenoti di nuovo.' },
  pass_unshared: { de: 'Das Abo von {name} ist nicht mehr aus Pocket freigegeben. Die Preise sind angepasst: Prüfen Sie sie und buchen Sie erneut.', fr: 'L’abonnement de {name} n’est plus partagé depuis Pocket. Les prix sont mis à jour : vérifiez-les et réservez à nouveau.', it: 'L’abbonamento di {name} non è più condiviso da Pocket. I prezzi sono aggiornati: li verifichi e prenoti di nuovo.' },
  child_alone: { de: 'Ohne {name} würden nur Kinder reisen. Erstatten Sie stattdessen das ganze Billett.', fr: 'Sans {name}, seuls des enfants voyageraient. Remboursez plutôt le billet entier.', it: 'Senza {name} viaggerebbero solo bambini. Rimborsi invece l’intero biglietto.' },
  nothing_left: { de: '{name} hat kein Billett mehr, das erstattet werden kann.', fr: '{name} n’a plus de billet à rembourser.', it: '{name} non ha più biglietti da rimborsare.' },
  pass_number: { de: 'Geben Sie die Nummer des Abos oder der Karte von {name} ein.', fr: 'Indiquez le numéro de l’abonnement ou de la carte de {name}.', it: 'Indichi il numero dell’abbonamento o della carta di {name}.' },
  pass_number_anon: { de: 'Geben Sie die Nummer des Abos oder der Karte ein.', fr: 'Indiquez le numéro de l’abonnement ou de la carte.', it: 'Indichi il numero dell’abbonamento o della carta.' },
  refund_pending: { de: 'Die Billette sind annulliert, aber die Erstattung von {amount} auf Ihre Karte hat nicht geklappt. Versuchen Sie es gleich nochmals; sonst erstattet Ihnen der Plaza-Support den Betrag.', fr: 'Les billets sont annulés, mais le remboursement de {amount} sur votre carte n’a pas abouti. Réessayez dans un instant ; sinon le support Plaza vous le rembourse.', it: 'I biglietti sono annullati, ma il rimborso di {amount} sulla sua carta non è riuscito. Riprovi tra un momento; altrimenti il supporto Plaza glielo rimborsa.' },
  extend_failed: { de: 'Der Zug konnte nicht länger reserviert werden: {problem}', fr: 'Le train n’a pas pu être retenu plus longtemps : {problem}', it: 'Non è stato possibile riservare il treno più a lungo: {problem}' },
  refund_not_confirmed_by: { de: '{operator} hat die Erstattung nicht bestätigt: {problem}', fr: '{operator} n’a pas confirmé le remboursement : {problem}', it: '{operator} non ha confermato il rimborso: {problem}' },
  refund_not_confirmed: { de: 'Die Erstattung wurde nicht bestätigt ({problem}). Die Billette bleiben gültig.', fr: 'Le remboursement n’a pas été confirmé ({problem}). Les billets restent valables.', it: 'Il rimborso non è stato confermato ({problem}). I biglietti restano validi.' },
  refund_partial: { de: '{amount} erstattet; nicht erstattet: {problem}', fr: '{amount} remboursés ; non remboursé : {problem}', it: '{amount} rimborsati; non rimborsato: {problem}' },
};

export interface ErrorText {
  key: string;
  values?: Record<string, string>;
}

const fill = (s: string, v: Record<string, string> = {}) => s.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);

/** The customer's language from X-Plaza-Lang, else English. */
export function requestLang(header: string | undefined): Lang {
  const l = (header ?? '').slice(0, 2).toLowerCase();
  return l === 'de' || l === 'fr' || l === 'it' ? l : 'en';
}

/** The message in `lang`; the English message when there is no translation. */
export function errorText(lang: Lang, message: string, text?: ErrorText): string {
  if (lang === 'en') return message;
  const tr = text ? KEYED[text.key] : FIXED[message];
  return tr ? fill(tr[lang], text?.values) : message;
}

export const ERROR_TEXTS = { FIXED, KEYED };
