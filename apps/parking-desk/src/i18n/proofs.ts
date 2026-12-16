import type { Dicts } from '@pareto/parking-ui';

/** The proof viewer's words (T11, components/ProofViewer.tsx). French first, then EN, DE, IT. */
export const PROOF_DICTS: Dicts = {
  fr: {
    'd.proof.none': 'Aucun document.', 'd.proof.sent': 'envoyé le', 'd.proof.withAppeal': 'joint au recours le', 'd.proof.open': 'Ouvrir', 'd.proof.openReason': 'Ouvrir avec un motif', 'd.proof.reasonNeeded': 'Aucune demande ouverte pour cette personne : ouvrir ce document demande un motif.', 'd.proof.download': 'Télécharger', 'd.proof.hide': 'Masquer', 'd.proof.show': 'Aperçu',
    'd.proof.note': 'Motif : {note}', 'd.proof.nameOnly': 'Nom de fichier seulement : aucun fichier n’a été envoyé avec cette demande.', 'd.proof.failed': 'Le fichier ne s’ouvre pas ({status}).',
    'd.proof.savedWith': 'Enregistré avec la décision.', 'd.proof.reads': 'Contenu du document', 'd.proof.amount': 'Montant (CHF)', 'd.proof.date': 'Date du document', 'd.proof.item': 'Pour', 'd.proof.pick': 'Choisir…', 'd.proof.period': 'Période couverte', 'd.proof.from': 'Du', 'd.proof.to': 'Au',
    'd.proof.item.bike': 'Vélo', 'd.proof.item.ebike': 'Vélo électrique', 'd.proof.item.cargoBike': 'Vélo cargo', 'd.proof.item.ptPass': 'Abonnement TP', 'd.proof.item.other': 'Autre',
    'd.proof.toPay': 'À verser : {chf}', 'd.proof.share': '{pct} % de {amount} = {share}', 'd.proof.capped': 'plafonné à {cap}', 'd.proof.underCap': 'plafond {cap}', 'd.proof.typeAmount': 'Saisissez le montant pour voir ce qui sera versé.', 'd.proof.badAmount': 'Le montant est un nombre, p. ex. 1290.50.',
    'd.proof.ptBasis': 'Abonnement calculé pour le trajet : {fare} · subvention {sub}, quel que soit le prix payé', 'd.proof.ptCovers': 'L’abonnement acheté coûte au moins autant : la subvention reste.', 'd.proof.ptBelow': 'L’abonnement acheté coûte moins que celui du trajet : retirez la subvention.', 'd.proof.ptType': 'Saisissez le montant de la quittance pour le comparer à l’abonnement du trajet.',
    'd.proof.save': 'Enregistrer', 'd.proof.saved': 'Enregistré',
  },
  en: {
    'd.proof.none': 'No document.', 'd.proof.sent': 'sent', 'd.proof.withAppeal': 'attached to the appeal', 'd.proof.open': 'Open', 'd.proof.openReason': 'Open with a reason', 'd.proof.reasonNeeded': 'No open request for this person: opening this document needs a reason.', 'd.proof.download': 'Download', 'd.proof.hide': 'Hide', 'd.proof.show': 'Preview',
    'd.proof.note': 'Reason: {note}', 'd.proof.nameOnly': 'File name only: no file came with this request.', 'd.proof.failed': 'The file does not open ({status}).',
    'd.proof.savedWith': 'Saved with the decision.', 'd.proof.reads': 'Document content', 'd.proof.amount': 'Amount (CHF)', 'd.proof.date': 'Document date', 'd.proof.item': 'For', 'd.proof.pick': 'Pick…', 'd.proof.period': 'Period covered', 'd.proof.from': 'From', 'd.proof.to': 'To',
    'd.proof.item.bike': 'Bike', 'd.proof.item.ebike': 'E-bike', 'd.proof.item.cargoBike': 'Cargo bike', 'd.proof.item.ptPass': 'PT pass', 'd.proof.item.other': 'Other',
    'd.proof.toPay': 'To pay: {chf}', 'd.proof.share': '{pct}% of {amount} = {share}', 'd.proof.capped': 'capped at {cap}', 'd.proof.underCap': 'cap {cap}', 'd.proof.typeAmount': 'Type the amount to see what will be paid.', 'd.proof.badAmount': 'The amount is a number, e.g. 1290.50.',
    'd.proof.ptBasis': 'Pass priced for the commute: {fare} · subsidy {sub}, whatever the price paid', 'd.proof.ptCovers': 'The pass bought costs at least that: the subsidy stays.', 'd.proof.ptBelow': 'The pass bought costs less than the commute’s pass: withdraw the subsidy.', 'd.proof.ptType': 'Type the amount on the receipt to compare it with the commute’s pass.',
    'd.proof.save': 'Save', 'd.proof.saved': 'Saved',
  },
  de: {
    'd.proof.none': 'Kein Dokument.', 'd.proof.sent': 'gesendet am', 'd.proof.withAppeal': 'mit der Einsprache am', 'd.proof.open': 'Öffnen', 'd.proof.openReason': 'Mit Begründung öffnen', 'd.proof.reasonNeeded': 'Kein offenes Gesuch für diese Person: Das Öffnen dieses Dokuments braucht eine Begründung.', 'd.proof.download': 'Herunterladen', 'd.proof.hide': 'Ausblenden', 'd.proof.show': 'Vorschau',
    'd.proof.note': 'Grund: {note}', 'd.proof.nameOnly': 'Nur ein Dateiname: Mit diesem Antrag kam keine Datei.', 'd.proof.failed': 'Die Datei lässt sich nicht öffnen ({status}).',
    'd.proof.savedWith': 'Mit dem Entscheid gespeichert.', 'd.proof.reads': 'Inhalt des Dokuments', 'd.proof.amount': 'Betrag (CHF)', 'd.proof.date': 'Datum des Dokuments', 'd.proof.item': 'Für', 'd.proof.pick': 'Wählen…', 'd.proof.period': 'Gültigkeit', 'd.proof.from': 'Von', 'd.proof.to': 'Bis',
    'd.proof.item.bike': 'Velo', 'd.proof.item.ebike': 'E-Bike', 'd.proof.item.cargoBike': 'Cargovelo', 'd.proof.item.ptPass': 'ÖV-Abo', 'd.proof.item.other': 'Anderes',
    'd.proof.toPay': 'Auszuzahlen: {chf}', 'd.proof.share': '{pct} % von {amount} = {share}', 'd.proof.capped': 'begrenzt auf {cap}', 'd.proof.underCap': 'Obergrenze {cap}', 'd.proof.typeAmount': 'Betrag eingeben, um die Auszahlung zu sehen.', 'd.proof.badAmount': 'Der Betrag ist eine Zahl, z. B. 1290.50.',
    'd.proof.ptBasis': 'Für den Arbeitsweg berechnetes Abo: {fare} · Beitrag {sub}, unabhängig vom bezahlten Preis', 'd.proof.ptCovers': 'Das gekaufte Abo kostet mindestens so viel: der Beitrag bleibt.', 'd.proof.ptBelow': 'Das gekaufte Abo kostet weniger als das Abo des Arbeitswegs: Beitrag entziehen.', 'd.proof.ptType': 'Betrag der Quittung eingeben, um ihn mit dem Abo des Arbeitswegs zu vergleichen.',
    'd.proof.save': 'Speichern', 'd.proof.saved': 'Gespeichert',
  },
  it: {
    'd.proof.none': 'Nessun documento.', 'd.proof.sent': 'inviato il', 'd.proof.withAppeal': 'allegato al ricorso il', 'd.proof.open': 'Apri', 'd.proof.openReason': 'Apri con un motivo', 'd.proof.reasonNeeded': 'Nessuna richiesta aperta per questa persona: aprire questo documento richiede un motivo.', 'd.proof.download': 'Scarica', 'd.proof.hide': 'Nascondi', 'd.proof.show': 'Anteprima',
    'd.proof.note': 'Motivo: {note}', 'd.proof.nameOnly': 'Solo il nome del file: con questa richiesta non è arrivato alcun file.', 'd.proof.failed': 'Il file non si apre ({status}).',
    'd.proof.savedWith': 'Salvato con la decisione.', 'd.proof.reads': 'Contenuto del documento', 'd.proof.amount': 'Importo (CHF)', 'd.proof.date': 'Data del documento', 'd.proof.item': 'Per', 'd.proof.pick': 'Scegliere…', 'd.proof.period': 'Periodo coperto', 'd.proof.from': 'Dal', 'd.proof.to': 'Al',
    'd.proof.item.bike': 'Bicicletta', 'd.proof.item.ebike': 'Bici elettrica', 'd.proof.item.cargoBike': 'Bici cargo', 'd.proof.item.ptPass': 'Abbonamento TP', 'd.proof.item.other': 'Altro',
    'd.proof.toPay': 'Da versare: {chf}', 'd.proof.share': '{pct} % di {amount} = {share}', 'd.proof.capped': 'limitato a {cap}', 'd.proof.underCap': 'tetto {cap}', 'd.proof.typeAmount': 'Inserisca l’importo per vedere cosa sarà versato.', 'd.proof.badAmount': 'L’importo è un numero, p. es. 1290.50.',
    'd.proof.ptBasis': 'Abbonamento calcolato per il tragitto: {fare} · contributo {sub}, qualunque sia il prezzo pagato', 'd.proof.ptCovers': 'L’abbonamento acquistato costa almeno altrettanto: il contributo resta.', 'd.proof.ptBelow': 'L’abbonamento acquistato costa meno di quello del tragitto: revochi il contributo.', 'd.proof.ptType': 'Inserisca l’importo della ricevuta per confrontarlo con l’abbonamento del tragitto.',
    'd.proof.save': 'Salva', 'd.proof.saved': 'Salvato',
  },
};
