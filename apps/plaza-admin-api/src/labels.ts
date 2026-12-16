/** Column and sheet titles for exports, in English, German and French. */
export type Lang = 'en' | 'de' | 'fr';
const L: Record<string, [string, string, string]> = {
  baskets: ['Baskets', 'Warenkörbe', 'Paniers'],
  orders: ['Orders', 'Bestellungen', 'Commandes'],
  customers: ['Customers', 'Kundschaft', 'Clientèle'],
  events: ['Event log', 'Ereignisprotokoll', 'Journal des événements'],
  refunds: ['Refunds', 'Rückerstattungen', 'Remboursements'],
  'daily-sales': ['Daily sales', 'Tagesumsatz', 'Ventes journalières'],
  settlement: ['Operator settlement', 'Abrechnung pro Unternehmen', 'Décompte par entreprise'],
  funnel: ['Basket funnel', 'Warenkorb-Trichter', 'Entonnoir des paniers'],
  utilisation: ['On-demand utilisation', 'Auslastung Rufbus', 'Utilisation du transport à la demande'],
  zones: ['Zones', 'Zonen', 'Zones'],
  no_offer: ['Searches with no offer', 'Suchen ohne Angebot', 'Recherches sans offre'],
  settlement_note: ['No commission is deducted. Amount due = gross revenue minus refunds.', 'Ohne Kommission. Geschuldet = Bruttoumsatz minus Rückerstattungen.', 'Sans commission. Montant dû = chiffre d’affaires brut moins remboursements.'],
  id: ['ID', 'ID', 'ID'], number: ['Order', 'Bestellung', 'Commande'], created_at: ['Created', 'Erstellt', 'Créé'], status: ['Status', 'Status', 'Statut'],
  source: ['Entry point', 'Einstieg', 'Point d’entrée'], partner_site: ['Partner site', 'Partnerseite', 'Site partenaire'], customer: ['Customer', 'Kunde/Kundin', 'Client·e'],
  travellers: ['Travellers', 'Reisende', 'Voyageurs'], kinds: ['Products', 'Produkte', 'Produits'], items: ['Products', 'Produkte', 'Produits'], value: ['Value CHF', 'Wert CHF', 'Valeur CHF'], extended_count: ['Extensions', 'Verlängerungen', 'Prolongations'],
  last_step: ['Last step', 'Letzter Schritt', 'Dernière étape'], order_id: ['Order ID', 'Bestell-ID', 'ID commande'], email: ['E-mail', 'E-Mail', 'E-mail'],
  total_chf: ['Total CHF', 'Total CHF', 'Total CHF'], bookings: ['Bookings', 'Buchungen', 'Réservations'], name: ['Name', 'Name', 'Nom'],
  swisspass_uid: ['SwissPass ID', 'SwissPass-ID', 'ID SwissPass'], travel_cards: ['Travel cards', 'Abos', 'Abonnements'], spent: ['Spent CHF', 'Ausgegeben CHF', 'Dépensé CHF'],
  last_order: ['Last order', 'Letzte Bestellung', 'Dernière commande'], ts: ['Time', 'Zeit', 'Heure'], direction: ['Direction', 'Richtung', 'Sens'], type: ['Type', 'Typ', 'Type'],
  duration_ms: ['Duration ms', 'Dauer ms', 'Durée ms'], basket_id: ['Basket', 'Warenkorb', 'Panier'], order_number: ['Order', 'Bestellung', 'Commande'], payload: ['Details', 'Details', 'Détails'],
  day: ['Day', 'Tag', 'Jour'], kind: ['Product', 'Produkt', 'Produit'], revenue: ['Revenue CHF', 'Umsatz CHF', 'Chiffre d’affaires CHF'], amount: ['Amount CHF', 'Betrag CHF', 'Montant CHF'],
  month: ['Month', 'Monat', 'Mois'], operator: ['Operator', 'Unternehmen', 'Entreprise'], gross: ['Gross CHF', 'Brutto CHF', 'Brut CHF'], due: ['Amount due CHF', 'Geschuldet CHF', 'Montant dû CHF'],
  week: ['Week of', 'Woche ab', 'Semaine du'], created: ['Created', 'Erstellt', 'Créés'], checkout: ['Checkout', 'Kasse', 'Paiement'], paid: ['Paid', 'Bezahlt', 'Payés'],
  abandoned: ['Abandoned', 'Abgebrochen', 'Abandonnés'], expired: ['Expired', 'Abgelaufen', 'Expirés'], extended: ['Extended', 'Verlängert', 'Prolongés'], conversion: ['Conversion', 'Konversion', 'Conversion'],
  dow: ['Weekday (1 = Mon)', 'Wochentag (1 = Mo)', 'Jour (1 = lun)'], hour: ['Hour', 'Stunde', 'Heure'], n: ['Count', 'Anzahl', 'Nombre'], zone: ['Zone', 'Zone', 'Zone'], reason: ['Reason', 'Grund', 'Motif'],
};
export function label(lang: Lang, key: string): string {
  const v = L[key];
  return v ? v[lang === 'de' ? 1 : lang === 'fr' ? 2 : 0] : key;
}
