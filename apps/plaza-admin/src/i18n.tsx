/** English, German and French; English is the fallback. Every key in all three (i18n.test.ts checks). */
import { createContext, useContext, type ReactNode } from 'react';

export type Lang = 'en' | 'de' | 'fr';
export const LANGS: Lang[] = ['en', 'de', 'fr'];
type Dict = Record<string, string>;

const en: Dict = {
  'demo.title': 'Demo tools', 'demo.dashboard': 'Demo dashboard', 'demo.open': 'Open the admin', 'demo.accounts': 'Staff accounts', 'demo.accountsNote': 'One per role. Click one to sign in.', 'demo.signedInAs': 'Signed in as {name}. Click another account to switch.', 'demo.off': 'Demo accounts are switched off on this server.', 'demo.faultsAdmin': 'Sign in as an admin to switch faults.',
  'od.refundTraveller': 'Refund', 'od.refundFor': 'Refund for {name}', 'od.refundShare': 'Their share', 'od.refundTravellerHelp': "Cancels this traveller's tickets and returns their share, {amount}. The others stay valid.", 'od.cancelNoMoney': 'No money is returned. To return money, use Refund.', 'tv.cancelledN': '{n} cancelled', 'tstatus.valid': 'Valid', 'tstatus.cancelled': 'Cancelled',
  'tv.title': 'Travellers', 'tv.none': 'No travellers', 'tv.booker': 'Booker', 'tv.saved': 'Saved', 'tv.type': 'Fare', 'tv.birth': 'Birth date', 'tv.card': 'Card', 'tv.companions': 'Saved travellers', 'tv.relation': 'Relation', 'tv.anonymised': 'Anonymised', 'ttype.adult': 'Adult', 'ttype.child': 'Child', 'ttype.infant': 'Child under 6', 'card.GA': 'GA', 'card.half_fare': 'Half Fare', 'card.junior': 'Junior card', 'pass.mybuxi-week': 'myBuxi weekly pass', 'pass.mybuxi-month': 'myBuxi monthly pass', 'pass.mybuxi-10': 'myBuxi 10-ride card', 'pass.gotthard-member': 'Gotthard Member Club', 'pass.andermatt-guest': 'Andermatt guest card', 'relation.partner': 'Partner', 'relation.child': 'Child', 'od.refundCovers': '{n} tickets on this booking',
  'app.admin': 'Admin',
  'nav.overview': 'Overview', 'nav.baskets': 'Baskets', 'nav.orders': 'Orders', 'nav.customers': 'Customers', 'nav.rides': 'On-demand rides', 'nav.events': 'Event log', 'nav.reports': 'Reports', 'nav.settings': 'Settings',
  'top.signedInAs': 'Signed in as', 'top.signOut': 'Sign out', 'top.lang': 'Language', 'top.operatorScope': 'Showing {operator} only',
  'role.admin': 'Admin', 'role.support': 'Support', 'role.operator': 'Operator',
  'login.title': 'Staff sign-in', 'login.email': 'E-mail', 'login.password': 'Password', 'login.submit': 'Sign in', 'login.customers': 'Customers sign in on the shop with SwissPass.',
  'c.loading': 'Loading…', 'c.retry': 'Try again', 'c.none': 'Nothing in this period.', 'c.search': 'Search', 'c.all': 'All', 'c.export': 'Export', 'c.cancel': 'Cancel', 'c.close': 'Close', 'c.save': 'Save', 'c.from': 'From', 'c.to': 'To',
  'c.page': 'Page {page} of {pages}', 'c.rows': '{n, plural, one {# row} other {# rows}}', 'c.prev': 'Previous', 'c.next': 'Next', 'c.guest': 'Guest', 'c.reason': 'Reason', 'c.done': 'Done.', 'c.actions': 'Actions',
  'range.7': '7 days', 'range.30': '30 days', 'range.60': '60 days', 'range.custom': 'Dates',
  'fmt.csv': 'CSV', 'fmt.xlsx': 'Excel', 'fmt.json': 'JSON', 'fmt.pdf': 'PDF',
  'kind.train': 'Train', 'kind.ondemand': 'Shuttle', 'kind.pass': 'Pass',
  'source.paths_deeplink': 'Paths link', 'source.catalogue': 'Catalogue', 'source.embed': 'Partner site',
  'bstatus.open': 'Open', 'bstatus.checkout': 'At checkout', 'bstatus.paid': 'Paid', 'bstatus.abandoned': 'Abandoned', 'bstatus.expired': 'Expired',
  'ostatus.paid': 'Paid', 'ostatus.partially_refunded': 'Partly refunded', 'ostatus.refunded': 'Refunded', 'ostatus.failed': 'Failed',
  'kstatus.provisional': 'Provisional', 'kstatus.confirmed': 'Confirmed', 'kstatus.fulfilled': 'Fulfilled', 'kstatus.cancelled': 'Cancelled',
  'esrc.swisspass': 'SwissPass', 'esrc.stripe': 'Stripe', 'esrc.osdm_ondemand': 'On-demand gateway', 'esrc.osdm_smapi': 'SMAPI gateway', 'esrc.shop': 'Shop', 'esrc.admin': 'Admin',
  'edir.outbound': 'Sent', 'edir.inbound': 'Received', 'edir.webhook': 'Webhook', 'edir.internal': 'Internal',
  'ov.revenue': 'Revenue', 'ov.orders': 'Paid orders', 'ov.conversion': 'Conversion', 'ov.avgBasket': 'Average basket', 'ov.refunds': 'Refunds', 'ov.baskets': '{n} baskets', 'ov.refundCount': '{n, plural, one {# refund} other {# refunds}}',
  'ov.revenueByDay': 'Revenue per day', 'ov.feed': 'Latest events', 'ov.allEvents': 'All events',
  'bk.funnel': 'Funnel', 'bk.created': 'Created', 'bk.checkout': 'Checkout started', 'bk.paid': 'Paid', 'bk.drop': '−{pct} from the step before', 'bk.lost': 'Not paid',
  'bk.abandoned': 'Abandoned', 'bk.expired': 'Hold expired', 'bk.open': 'Still open', 'bk.extended': 'Hold extended', 'bk.bySource': 'Entry points', 'bk.mix': 'Basket mix', 'bk.avgValue': 'Average value', 'bk.avgItems': 'Average products',
  'bk.topRoutes': 'Top routes', 'bk.list': 'Baskets', 'bk.mix.combined': 'Train + shuttle', 'bk.mix.train': 'Train only', 'bk.mix.ondemand': 'Shuttle only', 'bk.mix.pass': 'Pass',
  'bk.lastStep': 'Last step', 'bk.value': 'Value', 'bk.products': 'Products', 'bk.conv': 'Paid', 'bk.detail': 'Basket {id}', 'bk.hold': 'Hold until', 'bk.partnerSite': 'Partner site', 'bk.paths': 'Paths request',
  'col.id': 'ID', 'col.created': 'Created', 'col.status': 'Status', 'col.source': 'Entry point', 'col.customer': 'Customer', 'col.total': 'Total', 'col.items': 'Products', 'col.bookings': 'Bookings', 'col.order': 'Order',
  'col.route': 'Route', 'col.count': 'Count', 'col.email': 'E-mail', 'col.orders': 'Orders', 'col.spent': 'Spent', 'col.lastOrder': 'Last order', 'col.swisspass': 'SwissPass', 'col.time': 'Time', 'col.type': 'Type', 'col.duration': 'Duration',
  'col.operator': 'Operator', 'col.amount': 'Amount', 'col.traveller': 'Traveller', 'col.departure': 'Departure', 'col.requested': 'Requested', 'col.proposed': 'Proposed', 'col.price': 'Price', 'col.travellers': 'Travellers', 'col.name': 'Name', 'col.role': 'Role',
  'col.travelCards': 'Travel cards', 'col.zone': 'Zone', 'col.rides': 'Rides', 'col.revenue': 'Revenue', 'col.month': 'Month', 'col.gross': 'Gross', 'col.due': 'Amount due', 'col.day': 'Day', 'col.week': 'Week of', 'col.direction': 'Direction', 'col.reasonCol': 'Reason',
  'or.filter.operator': 'Operator', 'or.filter.kind': 'Product', 'or.filter.status': 'Status', 'or.searchHint': 'Order, name, e-mail, payment id',
  'od.title': 'Order {number}', 'od.customer': 'Customer', 'od.payment': 'Payment', 'od.bookings': 'Bookings', 'od.tickets': 'Tickets', 'od.refunds': 'Refunds', 'od.payoutFailed': 'Stripe refund failed: pay it back by hand', 'od.timeline': 'Timeline', 'od.items': 'Products',
  'od.refund': 'Refund', 'od.cancelBooking': 'Cancel booking', 'od.resend': 'Resend', 'od.resent': 'Ticket sent again.', 'od.stripe': 'Payment intent', 'od.checkoutSession': 'Checkout session', 'od.gatewayId': 'Gateway booking', 'od.raw': 'Request and response',
  'od.refundAll': 'Everything left', 'od.refundPart': 'Amount', 'od.refundBooking': 'Booking', 'od.allBookings': 'All bookings', 'od.supportLimit': 'Support can refund up to CHF 200 at a time.', 'od.cancelConfirm': 'Cancel this booking? The customer is not refunded automatically.', 'od.basket': 'Basket',
  'od.extended': 'Hold extended {n} ×', 'od.resentCount': 'sent again {n} ×', 'od.proposedShift': 'Shuttle time moved by {min} min',
  'cu.searchHint': 'Name, e-mail, SwissPass id', 'cu.swisspass': 'SwissPass', 'cu.guest': 'Guest', 'cu.anonymise': 'Anonymise', 'cu.anonymiseConfirm': 'Remove the name, e-mail, phone and SwissPass id of this customer? Orders stay.', 'cu.anonymised': 'Anonymised on {date}', 'cu.title': 'Customer',
  'ri.rides': 'Shuttle rides', 'ri.shifted': 'Time moved', 'ri.avgShift': 'Average move', 'ri.noOffer': 'Searches with no offer', 'ri.heat': 'Rides per weekday and hour', 'ri.zones': 'Zones', 'ri.reasons': 'Why no offer', 'ri.list': 'Rides',
  'ri.reason.outside_service_hours': 'Outside service hours', 'ri.reason.no_seat': 'No seat', 'ri.reason.min_notice': 'Too short notice', 'ri.reason.unknown': 'Other', 'ri.noAccess': 'No shuttle bookings for this operator.',
  'dow.1': 'Mon', 'dow.2': 'Tue', 'dow.3': 'Wed', 'dow.4': 'Thu', 'dow.5': 'Fri', 'dow.6': 'Sat', 'dow.7': 'Sun',
  'ev.searchHint': 'Type, basket, order', 'ev.failed': 'Failed', 'ev.replay': 'Replay', 'ev.replayed': 'Replayed: {result}', 'ev.source': 'Source', 'ev.hub': 'Partner consoles',
  're.dailySales': 'Daily sales', 're.dailySales.d': 'Orders, revenue and refunds per product and entry point.', 're.settlement': 'Operator settlement', 're.settlement.d': 'Per operator and month: bookings, gross revenue, refunds, amount due. No commission.',
  're.funnel': 'Basket funnel', 're.funnel.d': 'Funnel and drop-off per entry point and week.', 're.utilisation': 'On-demand utilisation', 're.utilisation.d': 'Rides per zone, hour and weekday; searches with no offer.', 're.open': 'Open',
  'st.staff': 'Staff', 'st.addStaff': 'Add staff', 'st.remove': 'Remove', 'st.removeConfirm': 'Remove {name}?', 'st.faults': 'Partner faults', 'st.faultsNote': 'Switches a fault on in the partner mocks for a live demo.', 'st.notConnected': 'The partners hub is not connected: switches are saved here only.',
  'st.fault.ondemand.shuttle_full': 'Shuttle full (on-demand)', 'st.fault.smapi.confirm_timeout': 'Booking confirmation times out (SMAPI)', 'st.fault.stripe.webhook_delay_s': 'Stripe webhook delay, seconds', 'st.pushed': 'Saved ({pushed}).', 'st.audit': 'Audit log', 'st.password': 'Password (8 or more characters)', 'st.operator': 'Operator',
  'audit.login': 'Signed in', 'audit.login_failed': 'Sign-in refused', 'audit.logout': 'Signed out', 'audit.export': 'Export', 'audit.refund': 'Refund', 'audit.cancel_booking': 'Booking cancelled', 'audit.resend_ticket': 'Ticket sent again', 'audit.anonymise_customer': 'Customer anonymised', 'audit.replay_webhook': 'Webhook replayed', 'audit.add_staff': 'Staff added', 'audit.remove_staff': 'Staff removed', 'audit.set_faults': 'Partner faults changed',
};

const de: Dict = {
  'demo.title': 'Demo-Werkzeuge', 'demo.dashboard': 'Demo-Dashboard', 'demo.open': 'Admin öffnen', 'demo.accounts': 'Mitarbeiterkonten', 'demo.accountsNote': 'Eines pro Rolle. Zum Anmelden anklicken.', 'demo.signedInAs': 'Angemeldet als {name}. Zum Wechseln ein anderes Konto anklicken.', 'demo.off': 'Die Demo-Konten sind auf diesem Server ausgeschaltet.', 'demo.faultsAdmin': 'Melden Sie sich als Admin an, um Störungen zu schalten.',
  'od.refundTraveller': 'Erstatten', 'od.refundFor': 'Erstattung für {name}', 'od.refundShare': 'Ihr Anteil', 'od.refundTravellerHelp': 'Storniert die Billette dieser Person und erstattet ihren Anteil, {amount}. Die anderen bleiben gültig.', 'od.cancelNoMoney': 'Es wird kein Geld zurückgezahlt. Dafür «Erstatten» verwenden.', 'tv.cancelledN': '{n} storniert', 'tstatus.valid': 'Gültig', 'tstatus.cancelled': 'Storniert',
  'tv.title': 'Reisende', 'tv.none': 'Keine Reisenden', 'tv.booker': 'Bucher·in', 'tv.saved': 'Gespeichert', 'tv.type': 'Tarif', 'tv.birth': 'Geburtsdatum', 'tv.card': 'Abo', 'tv.companions': 'Gespeicherte Reisende', 'tv.relation': 'Beziehung', 'tv.anonymised': 'Anonymisiert', 'ttype.adult': 'Erwachsen', 'ttype.child': 'Kind', 'ttype.infant': 'Kind unter 6', 'card.GA': 'GA', 'card.half_fare': 'Halbtax', 'card.junior': 'Junior-Karte', 'pass.mybuxi-week': 'myBuxi-Wochenabo', 'pass.mybuxi-month': 'myBuxi-Monatsabo', 'pass.mybuxi-10': 'myBuxi-10er-Karte', 'pass.gotthard-member': 'Gotthard Member Club', 'pass.andermatt-guest': 'Gästekarte Andermatt', 'relation.partner': 'Partner·in', 'relation.child': 'Kind', 'od.refundCovers': '{n} Tickets in dieser Buchung',
  'app.admin': 'Admin',
  'nav.overview': 'Übersicht', 'nav.baskets': 'Warenkörbe', 'nav.orders': 'Bestellungen', 'nav.customers': 'Kundschaft', 'nav.rides': 'Rufbus-Fahrten', 'nav.events': 'Ereignisprotokoll', 'nav.reports': 'Berichte', 'nav.settings': 'Einstellungen',
  'top.signedInAs': 'Angemeldet als', 'top.signOut': 'Abmelden', 'top.lang': 'Sprache', 'top.operatorScope': 'Nur {operator}',
  'role.admin': 'Admin', 'role.support': 'Support', 'role.operator': 'Unternehmen',
  'login.title': 'Anmeldung Mitarbeitende', 'login.email': 'E-Mail', 'login.password': 'Passwort', 'login.submit': 'Anmelden', 'login.customers': 'Kundinnen und Kunden melden sich im Shop mit SwissPass an.',
  'c.loading': 'Wird geladen…', 'c.retry': 'Erneut versuchen', 'c.none': 'Nichts in diesem Zeitraum.', 'c.search': 'Suchen', 'c.all': 'Alle', 'c.export': 'Exportieren', 'c.cancel': 'Abbrechen', 'c.close': 'Schliessen', 'c.save': 'Speichern', 'c.from': 'Von', 'c.to': 'Bis',
  'c.page': 'Seite {page} von {pages}', 'c.rows': '{n, plural, one {# Zeile} other {# Zeilen}}', 'c.prev': 'Zurück', 'c.next': 'Weiter', 'c.guest': 'Gast', 'c.reason': 'Grund', 'c.done': 'Erledigt.', 'c.actions': 'Aktionen',
  'range.7': '7 Tage', 'range.30': '30 Tage', 'range.60': '60 Tage', 'range.custom': 'Daten',
  'fmt.csv': 'CSV', 'fmt.xlsx': 'Excel', 'fmt.json': 'JSON', 'fmt.pdf': 'PDF',
  'kind.train': 'Zug', 'kind.ondemand': 'Rufbus', 'kind.pass': 'Abo',
  'source.paths_deeplink': 'Paths-Link', 'source.catalogue': 'Katalog', 'source.embed': 'Partnerseite',
  'bstatus.open': 'Offen', 'bstatus.checkout': 'An der Kasse', 'bstatus.paid': 'Bezahlt', 'bstatus.abandoned': 'Abgebrochen', 'bstatus.expired': 'Abgelaufen',
  'ostatus.paid': 'Bezahlt', 'ostatus.partially_refunded': 'Teilweise erstattet', 'ostatus.refunded': 'Erstattet', 'ostatus.failed': 'Fehlgeschlagen',
  'kstatus.provisional': 'Provisorisch', 'kstatus.confirmed': 'Bestätigt', 'kstatus.fulfilled': 'Ausgestellt', 'kstatus.cancelled': 'Storniert',
  'esrc.swisspass': 'SwissPass', 'esrc.stripe': 'Stripe', 'esrc.osdm_ondemand': 'Rufbus-Gateway', 'esrc.osdm_smapi': 'SMAPI-Gateway', 'esrc.shop': 'Shop', 'esrc.admin': 'Admin',
  'edir.outbound': 'Gesendet', 'edir.inbound': 'Empfangen', 'edir.webhook': 'Webhook', 'edir.internal': 'Intern',
  'ov.revenue': 'Umsatz', 'ov.orders': 'Bezahlte Bestellungen', 'ov.conversion': 'Konversion', 'ov.avgBasket': 'Durchschnittlicher Warenkorb', 'ov.refunds': 'Rückerstattungen', 'ov.baskets': '{n} Warenkörbe', 'ov.refundCount': '{n, plural, one {# Rückerstattung} other {# Rückerstattungen}}',
  'ov.revenueByDay': 'Umsatz pro Tag', 'ov.feed': 'Letzte Ereignisse', 'ov.allEvents': 'Alle Ereignisse',
  'bk.funnel': 'Trichter', 'bk.created': 'Erstellt', 'bk.checkout': 'Kasse begonnen', 'bk.paid': 'Bezahlt', 'bk.drop': '−{pct} gegenüber dem Schritt davor', 'bk.lost': 'Nicht bezahlt',
  'bk.abandoned': 'Abgebrochen', 'bk.expired': 'Reservation abgelaufen', 'bk.open': 'Noch offen', 'bk.extended': 'Reservation verlängert', 'bk.bySource': 'Einstiege', 'bk.mix': 'Zusammensetzung', 'bk.avgValue': 'Durchschnittlicher Wert', 'bk.avgItems': 'Durchschnittliche Produkte',
  'bk.topRoutes': 'Häufigste Strecken', 'bk.list': 'Warenkörbe', 'bk.mix.combined': 'Zug + Rufbus', 'bk.mix.train': 'Nur Zug', 'bk.mix.ondemand': 'Nur Rufbus', 'bk.mix.pass': 'Abo',
  'bk.lastStep': 'Letzter Schritt', 'bk.value': 'Wert', 'bk.products': 'Produkte', 'bk.conv': 'Bezahlt', 'bk.detail': 'Warenkorb {id}', 'bk.hold': 'Reserviert bis', 'bk.partnerSite': 'Partnerseite', 'bk.paths': 'Paths-Anfrage',
  'col.id': 'ID', 'col.created': 'Erstellt', 'col.status': 'Status', 'col.source': 'Einstieg', 'col.customer': 'Kunde/Kundin', 'col.total': 'Total', 'col.items': 'Produkte', 'col.bookings': 'Buchungen', 'col.order': 'Bestellung',
  'col.route': 'Strecke', 'col.count': 'Anzahl', 'col.email': 'E-Mail', 'col.orders': 'Bestellungen', 'col.spent': 'Ausgegeben', 'col.lastOrder': 'Letzte Bestellung', 'col.swisspass': 'SwissPass', 'col.time': 'Zeit', 'col.type': 'Typ', 'col.duration': 'Dauer',
  'col.operator': 'Unternehmen', 'col.amount': 'Betrag', 'col.traveller': 'Reisende Person', 'col.departure': 'Abfahrt', 'col.requested': 'Gewünscht', 'col.proposed': 'Vorgeschlagen', 'col.price': 'Preis', 'col.travellers': 'Reisende', 'col.name': 'Name', 'col.role': 'Rolle',
  'col.travelCards': 'Abos', 'col.zone': 'Zone', 'col.rides': 'Fahrten', 'col.revenue': 'Umsatz', 'col.month': 'Monat', 'col.gross': 'Brutto', 'col.due': 'Geschuldet', 'col.day': 'Tag', 'col.week': 'Woche ab', 'col.direction': 'Richtung', 'col.reasonCol': 'Grund',
  'or.filter.operator': 'Unternehmen', 'or.filter.kind': 'Produkt', 'or.filter.status': 'Status', 'or.searchHint': 'Bestellung, Name, E-Mail, Zahlungs-ID',
  'od.title': 'Bestellung {number}', 'od.customer': 'Kunde/Kundin', 'od.payment': 'Zahlung', 'od.bookings': 'Buchungen', 'od.tickets': 'Billette', 'od.refunds': 'Rückerstattungen', 'od.payoutFailed': 'Stripe-Rückerstattung fehlgeschlagen: von Hand zurückzahlen', 'od.timeline': 'Verlauf', 'od.items': 'Produkte',
  'od.refund': 'Erstatten', 'od.cancelBooking': 'Buchung stornieren', 'od.resend': 'Erneut senden', 'od.resent': 'Billett erneut gesendet.', 'od.stripe': 'Payment Intent', 'od.checkoutSession': 'Checkout-Session', 'od.gatewayId': 'Gateway-Buchung', 'od.raw': 'Anfrage und Antwort',
  'od.refundAll': 'Gesamter Restbetrag', 'od.refundPart': 'Betrag', 'od.refundBooking': 'Buchung', 'od.allBookings': 'Alle Buchungen', 'od.supportLimit': 'Support kann pro Vorgang bis CHF 200 erstatten.', 'od.cancelConfirm': 'Diese Buchung stornieren? Es wird nicht automatisch erstattet.', 'od.basket': 'Warenkorb',
  'od.extended': 'Reservation {n} × verlängert', 'od.resentCount': '{n} × erneut gesendet', 'od.proposedShift': 'Rufbus-Zeit um {min} Min. verschoben',
  'cu.searchHint': 'Name, E-Mail, SwissPass-ID', 'cu.swisspass': 'SwissPass', 'cu.guest': 'Gast', 'cu.anonymise': 'Anonymisieren', 'cu.anonymiseConfirm': 'Name, E-Mail, Telefon und SwissPass-ID entfernen? Die Bestellungen bleiben.', 'cu.anonymised': 'Anonymisiert am {date}', 'cu.title': 'Kunde/Kundin',
  'ri.rides': 'Rufbus-Fahrten', 'ri.shifted': 'Zeit verschoben', 'ri.avgShift': 'Durchschnittliche Verschiebung', 'ri.noOffer': 'Suchen ohne Angebot', 'ri.heat': 'Fahrten pro Wochentag und Stunde', 'ri.zones': 'Zonen', 'ri.reasons': 'Gründe ohne Angebot', 'ri.list': 'Fahrten',
  'ri.reason.outside_service_hours': 'Ausserhalb der Betriebszeit', 'ri.reason.no_seat': 'Kein Platz', 'ri.reason.min_notice': 'Zu kurzfristig', 'ri.reason.unknown': 'Andere', 'ri.noAccess': 'Keine Rufbus-Buchungen für dieses Unternehmen.',
  'dow.1': 'Mo', 'dow.2': 'Di', 'dow.3': 'Mi', 'dow.4': 'Do', 'dow.5': 'Fr', 'dow.6': 'Sa', 'dow.7': 'So',
  'ev.searchHint': 'Typ, Warenkorb, Bestellung', 'ev.failed': 'Fehlgeschlagen', 'ev.replay': 'Erneut senden', 'ev.replayed': 'Erneut gesendet: {result}', 'ev.source': 'Quelle', 'ev.hub': 'Partner-Konsolen',
  're.dailySales': 'Tagesumsatz', 're.dailySales.d': 'Bestellungen, Umsatz und Rückerstattungen pro Produkt und Einstieg.', 're.settlement': 'Abrechnung pro Unternehmen', 're.settlement.d': 'Pro Unternehmen und Monat: Buchungen, Bruttoumsatz, Rückerstattungen, geschuldeter Betrag. Ohne Kommission.',
  're.funnel': 'Warenkorb-Trichter', 're.funnel.d': 'Trichter und Abbrüche pro Einstieg und Woche.', 're.utilisation': 'Auslastung Rufbus', 're.utilisation.d': 'Fahrten pro Zone, Stunde und Wochentag; Suchen ohne Angebot.', 're.open': 'Öffnen',
  'st.staff': 'Mitarbeitende', 'st.addStaff': 'Person hinzufügen', 'st.remove': 'Entfernen', 'st.removeConfirm': '{name} entfernen?', 'st.faults': 'Partner-Störungen', 'st.faultsNote': 'Schaltet für eine Live-Demo eine Störung in den Partner-Mocks ein.', 'st.notConnected': 'Der Partner-Hub ist nicht verbunden: Die Schalter werden nur hier gespeichert.',
  'st.fault.ondemand.shuttle_full': 'Rufbus voll (On-Demand)', 'st.fault.smapi.confirm_timeout': 'Buchungsbestätigung läuft ab (SMAPI)', 'st.fault.stripe.webhook_delay_s': 'Stripe-Webhook-Verzögerung, Sekunden', 'st.pushed': 'Gespeichert ({pushed}).', 'st.audit': 'Audit-Protokoll', 'st.password': 'Passwort (mindestens 8 Zeichen)', 'st.operator': 'Unternehmen',
  'audit.login': 'Angemeldet', 'audit.login_failed': 'Anmeldung abgelehnt', 'audit.logout': 'Abgemeldet', 'audit.export': 'Export', 'audit.refund': 'Rückerstattung', 'audit.cancel_booking': 'Buchung storniert', 'audit.resend_ticket': 'Billett erneut gesendet', 'audit.anonymise_customer': 'Kundschaft anonymisiert', 'audit.replay_webhook': 'Webhook erneut gesendet', 'audit.add_staff': 'Person hinzugefügt', 'audit.remove_staff': 'Person entfernt', 'audit.set_faults': 'Partner-Störungen geändert',
};

const fr: Dict = {
  'demo.title': 'Outils de démo', 'demo.dashboard': 'Tableau de bord de la démo', 'demo.open': "Ouvrir l'admin", 'demo.accounts': 'Comptes du personnel', 'demo.accountsNote': 'Un par rôle. Cliquez pour vous connecter.', 'demo.signedInAs': 'Connecté·e en tant que {name}. Cliquez sur un autre compte pour changer.', 'demo.off': 'Les comptes de démo sont désactivés sur ce serveur.', 'demo.faultsAdmin': 'Connectez-vous en admin pour activer des pannes.',
  'od.refundTraveller': 'Rembourser', 'od.refundFor': 'Remboursement pour {name}', 'od.refundShare': 'Sa part', 'od.refundTravellerHelp': 'Annule les billets de cette personne et rembourse sa part, {amount}. Les autres restent valables.', 'od.cancelNoMoney': "Aucun montant n'est remboursé. Pour rembourser, utiliser Rembourser.", 'tv.cancelledN': '{n} annulés', 'tstatus.valid': 'Valable', 'tstatus.cancelled': 'Annulé',
  'tv.title': 'Voyageurs', 'tv.none': 'Aucun voyageur', 'tv.booker': 'Réservant·e', 'tv.saved': 'Enregistré', 'tv.type': 'Tarif', 'tv.birth': 'Date de naissance', 'tv.card': 'Abonnement', 'tv.companions': 'Voyageurs enregistrés', 'tv.relation': 'Lien', 'tv.anonymised': 'Anonymisé', 'ttype.adult': 'Adulte', 'ttype.child': 'Enfant', 'ttype.infant': 'Enfant de moins de 6 ans', 'card.GA': 'AG', 'card.half_fare': 'Demi-tarif', 'card.junior': 'Carte Junior', 'pass.mybuxi-week': 'Abonnement hebdomadaire myBuxi', 'pass.mybuxi-month': 'Abonnement mensuel myBuxi', 'pass.mybuxi-10': 'Carte 10 courses myBuxi', 'pass.gotthard-member': 'Gotthard Member Club', 'pass.andermatt-guest': 'Carte d’hôte Andermatt', 'relation.partner': 'Partenaire', 'relation.child': 'Enfant', 'od.refundCovers': '{n} billets dans cette réservation',
  'app.admin': 'Admin',
  'nav.overview': 'Vue d’ensemble', 'nav.baskets': 'Paniers', 'nav.orders': 'Commandes', 'nav.customers': 'Clientèle', 'nav.rides': 'Courses à la demande', 'nav.events': 'Journal', 'nav.reports': 'Rapports', 'nav.settings': 'Réglages',
  'top.signedInAs': 'Connecté·e comme', 'top.signOut': 'Se déconnecter', 'top.lang': 'Langue', 'top.operatorScope': '{operator} seulement',
  'role.admin': 'Admin', 'role.support': 'Support', 'role.operator': 'Entreprise',
  'login.title': 'Connexion du personnel', 'login.email': 'E-mail', 'login.password': 'Mot de passe', 'login.submit': 'Se connecter', 'login.customers': 'La clientèle se connecte dans la boutique avec SwissPass.',
  'c.loading': 'Chargement…', 'c.retry': 'Réessayer', 'c.none': 'Rien sur cette période.', 'c.search': 'Rechercher', 'c.all': 'Tous', 'c.export': 'Exporter', 'c.cancel': 'Annuler', 'c.close': 'Fermer', 'c.save': 'Enregistrer', 'c.from': 'Du', 'c.to': 'Au',
  'c.page': 'Page {page} sur {pages}', 'c.rows': '{n, plural, one {# ligne} other {# lignes}}', 'c.prev': 'Précédent', 'c.next': 'Suivant', 'c.guest': 'Invité·e', 'c.reason': 'Motif', 'c.done': 'Fait.', 'c.actions': 'Actions',
  'range.7': '7 jours', 'range.30': '30 jours', 'range.60': '60 jours', 'range.custom': 'Dates',
  'fmt.csv': 'CSV', 'fmt.xlsx': 'Excel', 'fmt.json': 'JSON', 'fmt.pdf': 'PDF',
  'kind.train': 'Train', 'kind.ondemand': 'Navette', 'kind.pass': 'Abonnement',
  'source.paths_deeplink': 'Lien Paths', 'source.catalogue': 'Catalogue', 'source.embed': 'Site partenaire',
  'bstatus.open': 'Ouvert', 'bstatus.checkout': 'Au paiement', 'bstatus.paid': 'Payé', 'bstatus.abandoned': 'Abandonné', 'bstatus.expired': 'Expiré',
  'ostatus.paid': 'Payée', 'ostatus.partially_refunded': 'Remboursée en partie', 'ostatus.refunded': 'Remboursée', 'ostatus.failed': 'Échouée',
  'kstatus.provisional': 'Provisoire', 'kstatus.confirmed': 'Confirmée', 'kstatus.fulfilled': 'Émise', 'kstatus.cancelled': 'Annulée',
  'esrc.swisspass': 'SwissPass', 'esrc.stripe': 'Stripe', 'esrc.osdm_ondemand': 'Passerelle à la demande', 'esrc.osdm_smapi': 'Passerelle SMAPI', 'esrc.shop': 'Boutique', 'esrc.admin': 'Admin',
  'edir.outbound': 'Envoyé', 'edir.inbound': 'Reçu', 'edir.webhook': 'Webhook', 'edir.internal': 'Interne',
  'ov.revenue': 'Chiffre d’affaires', 'ov.orders': 'Commandes payées', 'ov.conversion': 'Conversion', 'ov.avgBasket': 'Panier moyen', 'ov.refunds': 'Remboursements', 'ov.baskets': '{n} paniers', 'ov.refundCount': '{n, plural, one {# remboursement} other {# remboursements}}',
  'ov.revenueByDay': 'Chiffre d’affaires par jour', 'ov.feed': 'Derniers événements', 'ov.allEvents': 'Tous les événements',
  'bk.funnel': 'Entonnoir', 'bk.created': 'Créés', 'bk.checkout': 'Paiement commencé', 'bk.paid': 'Payés', 'bk.drop': '−{pct} par rapport à l’étape précédente', 'bk.lost': 'Non payés',
  'bk.abandoned': 'Abandonnés', 'bk.expired': 'Réservation expirée', 'bk.open': 'Encore ouverts', 'bk.extended': 'Réservation prolongée', 'bk.bySource': 'Points d’entrée', 'bk.mix': 'Composition', 'bk.avgValue': 'Valeur moyenne', 'bk.avgItems': 'Produits en moyenne',
  'bk.topRoutes': 'Trajets les plus fréquents', 'bk.list': 'Paniers', 'bk.mix.combined': 'Train + navette', 'bk.mix.train': 'Train seul', 'bk.mix.ondemand': 'Navette seule', 'bk.mix.pass': 'Abonnement',
  'bk.lastStep': 'Dernière étape', 'bk.value': 'Valeur', 'bk.products': 'Produits', 'bk.conv': 'Payés', 'bk.detail': 'Panier {id}', 'bk.hold': 'Réservé jusqu’au', 'bk.partnerSite': 'Site partenaire', 'bk.paths': 'Demande Paths',
  'col.id': 'ID', 'col.created': 'Créé', 'col.status': 'Statut', 'col.source': 'Point d’entrée', 'col.customer': 'Client·e', 'col.total': 'Total', 'col.items': 'Produits', 'col.bookings': 'Réservations', 'col.order': 'Commande',
  'col.route': 'Trajet', 'col.count': 'Nombre', 'col.email': 'E-mail', 'col.orders': 'Commandes', 'col.spent': 'Dépensé', 'col.lastOrder': 'Dernière commande', 'col.swisspass': 'SwissPass', 'col.time': 'Heure', 'col.type': 'Type', 'col.duration': 'Durée',
  'col.operator': 'Entreprise', 'col.amount': 'Montant', 'col.traveller': 'Voyageur·se', 'col.departure': 'Départ', 'col.requested': 'Demandé', 'col.proposed': 'Proposé', 'col.price': 'Prix', 'col.travellers': 'Voyageurs', 'col.name': 'Nom', 'col.role': 'Rôle',
  'col.travelCards': 'Abonnements', 'col.zone': 'Zone', 'col.rides': 'Courses', 'col.revenue': 'Chiffre d’affaires', 'col.month': 'Mois', 'col.gross': 'Brut', 'col.due': 'Montant dû', 'col.day': 'Jour', 'col.week': 'Semaine du', 'col.direction': 'Sens', 'col.reasonCol': 'Motif',
  'or.filter.operator': 'Entreprise', 'or.filter.kind': 'Produit', 'or.filter.status': 'Statut', 'or.searchHint': 'Commande, nom, e-mail, ID de paiement',
  'od.title': 'Commande {number}', 'od.customer': 'Client·e', 'od.payment': 'Paiement', 'od.bookings': 'Réservations', 'od.tickets': 'Billets', 'od.refunds': 'Remboursements', 'od.payoutFailed': 'Remboursement Stripe échoué : à rembourser à la main', 'od.timeline': 'Historique', 'od.items': 'Produits',
  'od.refund': 'Rembourser', 'od.cancelBooking': 'Annuler la réservation', 'od.resend': 'Renvoyer', 'od.resent': 'Billet renvoyé.', 'od.stripe': 'Payment intent', 'od.checkoutSession': 'Session de paiement', 'od.gatewayId': 'Réservation passerelle', 'od.raw': 'Requête et réponse',
  'od.refundAll': 'Tout le solde', 'od.refundPart': 'Montant', 'od.refundBooking': 'Réservation', 'od.allBookings': 'Toutes les réservations', 'od.supportLimit': 'Le support peut rembourser jusqu’à CHF 200 par opération.', 'od.cancelConfirm': 'Annuler cette réservation ? Aucun remboursement automatique.', 'od.basket': 'Panier',
  'od.extended': 'Réservation prolongée {n} ×', 'od.resentCount': 'renvoyé {n} ×', 'od.proposedShift': 'Horaire de la navette décalé de {min} min',
  'cu.searchHint': 'Nom, e-mail, ID SwissPass', 'cu.swisspass': 'SwissPass', 'cu.guest': 'Invité·e', 'cu.anonymise': 'Anonymiser', 'cu.anonymiseConfirm': 'Effacer le nom, l’e-mail, le téléphone et l’ID SwissPass ? Les commandes restent.', 'cu.anonymised': 'Anonymisé le {date}', 'cu.title': 'Client·e',
  'ri.rides': 'Courses en navette', 'ri.shifted': 'Horaire décalé', 'ri.avgShift': 'Décalage moyen', 'ri.noOffer': 'Recherches sans offre', 'ri.heat': 'Courses par jour et par heure', 'ri.zones': 'Zones', 'ri.reasons': 'Motifs sans offre', 'ri.list': 'Courses',
  'ri.reason.outside_service_hours': 'Hors des heures de service', 'ri.reason.no_seat': 'Plus de place', 'ri.reason.min_notice': 'Délai trop court', 'ri.reason.unknown': 'Autre', 'ri.noAccess': 'Pas de réservation de navette pour cette entreprise.',
  'dow.1': 'lun', 'dow.2': 'mar', 'dow.3': 'mer', 'dow.4': 'jeu', 'dow.5': 'ven', 'dow.6': 'sam', 'dow.7': 'dim',
  'ev.searchHint': 'Type, panier, commande', 'ev.failed': 'En échec', 'ev.replay': 'Rejouer', 'ev.replayed': 'Rejoué : {result}', 'ev.source': 'Source', 'ev.hub': 'Consoles partenaires',
  're.dailySales': 'Ventes journalières', 're.dailySales.d': 'Commandes, chiffre d’affaires et remboursements par produit et point d’entrée.', 're.settlement': 'Décompte par entreprise', 're.settlement.d': 'Par entreprise et par mois : réservations, chiffre d’affaires brut, remboursements, montant dû. Sans commission.',
  're.funnel': 'Entonnoir des paniers', 're.funnel.d': 'Entonnoir et abandons par point d’entrée et par semaine.', 're.utilisation': 'Utilisation de la navette', 're.utilisation.d': 'Courses par zone, heure et jour ; recherches sans offre.', 're.open': 'Ouvrir',
  'st.staff': 'Personnel', 'st.addStaff': 'Ajouter une personne', 'st.remove': 'Retirer', 'st.removeConfirm': 'Retirer {name} ?', 'st.faults': 'Pannes des partenaires', 'st.faultsNote': 'Active une panne dans les mocks des partenaires pour une démo en direct.', 'st.notConnected': 'Le hub des partenaires n’est pas connecté : les réglages sont seulement enregistrés ici.',
  'st.fault.ondemand.shuttle_full': 'Navette complète (à la demande)', 'st.fault.smapi.confirm_timeout': 'Confirmation de réservation expirée (SMAPI)', 'st.fault.stripe.webhook_delay_s': 'Délai du webhook Stripe, secondes', 'st.pushed': 'Enregistré ({pushed}).', 'st.audit': 'Journal d’audit', 'st.password': 'Mot de passe (8 caractères ou plus)', 'st.operator': 'Entreprise',
  'audit.login': 'Connexion', 'audit.login_failed': 'Connexion refusée', 'audit.logout': 'Déconnexion', 'audit.export': 'Export', 'audit.refund': 'Remboursement', 'audit.cancel_booking': 'Réservation annulée', 'audit.resend_ticket': 'Billet renvoyé', 'audit.anonymise_customer': 'Client·e anonymisé·e', 'audit.replay_webhook': 'Webhook rejoué', 'audit.add_staff': 'Personne ajoutée', 'audit.remove_staff': 'Personne retirée', 'audit.set_faults': 'Pannes des partenaires modifiées',
};

export const DICTS: Record<Lang, Dict> = { en, de, fr };
const LOCALE: Record<Lang, string> = { en: 'en-GB', de: 'de-CH', fr: 'fr-CH' };
export const locale = (l: Lang) => LOCALE[l];

export type T = (key: string, params?: Record<string, string | number>) => string;

function plurals(s: string, lang: Lang, params: Record<string, string | number>): string {
  return s.replace(/\{(\w+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g, (_, k: string, one: string, other: string) => {
    const n = Number(params[k]);
    return (new Intl.PluralRules(LOCALE[lang]).select(n) === 'one' ? one : other).replace('#', String(params[k]));
  });
}
export function translate(lang: Lang, key: string, params: Record<string, string | number> = {}): string {
  const raw = DICTS[lang][key] ?? en[key] ?? key;
  return plurals(raw, lang, params).replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

const Ctx = createContext<{ lang: Lang; t: T; setLang: (l: Lang) => void }>({ lang: 'en', t: (k, p) => translate('en', k, p), setLang: () => undefined });
export function I18n({ lang, setLang, children }: { lang: Lang; setLang: (l: Lang) => void; children: ReactNode }) {
  return <Ctx.Provider value={{ lang, setLang, t: (k, p) => translate(lang, k, p) }}>{children}</Ctx.Provider>;
}
export const useI18n = () => useContext(Ctx);
