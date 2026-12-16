import { useApp } from '../App';
import type { Lang } from '../i18n';

/** The conditions the payment step links to: what Plaza does, in the words of the shop's own rules. */
const TEXT: Record<Lang, { title: string; parts: [string, string][] }> = {
  en: {
    title: 'Terms and privacy',
    parts: [
      ['Who sells', 'Plaza sells train tickets and on-demand shuttle rides on behalf of the operators: SBB for trains (Alliance SwissPass tariffs), myBuxi for the Gotthard shuttles. Each operator’s conditions of carriage apply to the journey.'],
      ['Seats held', 'When you continue to payment, the seats are held for 15 minutes. “More time” holds them longer. A hold that runs out releases the seats.'],
      ['Payment', 'You pay by card, TWINT or wallet on Stripe’s payment page. Plaza never sees or stores the card number. A trip fully covered by passes is booked without payment.'],
      ['Refunds', 'You can refund a whole ticket, or only one traveller’s tickets. The amount and any fee are shown before you confirm, as the operator offers them. Weekly and monthly passes are refunded in full before their first day, a 10-ride card until its first ride. Money goes back to the card used.'],
      ['Personal data', 'The names and birth dates of the travellers go to the operators, who print them on the tickets. The e-mail address of the person booking receives the tickets. Signing in with SwissPass is optional; Plaza then keeps your orders and the travellers you booked for.'],
    ],
  },
  de: {
    title: 'AGB und Datenschutz',
    parts: [
      ['Verkauf', 'Plaza verkauft Bahnbillette und Rufbusfahrten im Auftrag der Transportunternehmen: SBB für die Bahn (Tarife Alliance SwissPass), myBuxi für die Rufbusse am Gotthard. Für die Reise gelten die Beförderungsbedingungen des jeweiligen Unternehmens.'],
      ['Reservierte Plätze', 'Wenn Sie zur Zahlung weitergehen, werden die Plätze 15 Minuten reserviert. «Mehr Zeit» verlängert die Reservierung. Läuft sie ab, werden die Plätze freigegeben.'],
      ['Zahlung', 'Sie zahlen mit Karte, TWINT oder Wallet auf der Zahlungsseite von Stripe. Plaza sieht und speichert keine Kartennummer. Eine Reise, die ganz durch Abos gedeckt ist, wird ohne Zahlung gebucht.'],
      ['Erstattungen', 'Sie können ein ganzes Billett oder nur die Billette einer reisenden Person erstatten. Betrag und allfällige Gebühr sehen Sie vor dem Bestätigen, wie das Unternehmen sie anbietet. Wochen- und Monatsabos werden vor dem ersten Tag voll erstattet, die 10er-Karte bis zur ersten Fahrt. Das Geld geht auf die verwendete Karte zurück.'],
      ['Personendaten', 'Namen und Geburtsdaten der Reisenden gehen an die Transportunternehmen, die sie auf die Billette drucken. Die E-Mail-Adresse der buchenden Person erhält die Billette. Die Anmeldung mit SwissPass ist freiwillig; Plaza speichert dann Ihre Bestellungen und die Reisenden, für die Sie gebucht haben.'],
    ],
  },
  fr: {
    title: 'Conditions et confidentialité',
    parts: [
      ['Vente', 'Plaza vend des billets de train et des courses de navette sur demande au nom des entreprises de transport : CFF pour le train (tarifs Alliance SwissPass), myBuxi pour les navettes du Gothard. Les conditions de transport de chaque entreprise s’appliquent au voyage.'],
      ['Places retenues', 'Quand vous passez au paiement, les places sont retenues 15 minutes. « Plus de temps » prolonge la réservation. Une réservation échue libère les places.'],
      ['Paiement', 'Vous payez par carte, TWINT ou wallet sur la page de paiement de Stripe. Plaza ne voit ni ne garde le numéro de carte. Un trajet entièrement couvert par des abonnements est réservé sans paiement.'],
      ['Remboursements', 'Vous pouvez rembourser un billet entier ou seulement les billets d’un voyageur. Le montant et les frais éventuels s’affichent avant de confirmer, tels que l’entreprise les propose. Les abonnements hebdomadaires et mensuels sont remboursés en entier avant leur premier jour, la carte 10 courses jusqu’à sa première course. L’argent revient sur la carte utilisée.'],
      ['Données personnelles', 'Les noms et dates de naissance des voyageurs vont aux entreprises de transport, qui les impriment sur les billets. L’adresse e-mail de la personne qui réserve reçoit les billets. La connexion SwissPass est facultative ; Plaza garde alors vos commandes et les voyageurs pour qui vous avez réservé.'],
    ],
  },
  it: {
    title: 'Condizioni e privacy',
    parts: [
      ['Vendita', 'Plaza vende biglietti del treno e corse di navetta a chiamata per conto delle imprese di trasporto: FFS per il treno (tariffe Alliance SwissPass), myBuxi per le navette del Gottardo. Al viaggio si applicano le condizioni di trasporto di ciascuna impresa.'],
      ['Posti riservati', 'Quando passa al pagamento, i posti sono riservati per 15 minuti. «Più tempo» prolunga la riserva. Una riserva scaduta libera i posti.'],
      ['Pagamento', 'Paga con carta, TWINT o wallet sulla pagina di pagamento di Stripe. Plaza non vede né conserva il numero della carta. Un viaggio coperto interamente da abbonamenti è prenotato senza pagamento.'],
      ['Rimborsi', 'Può rimborsare un biglietto intero o solo i biglietti di un viaggiatore. L’importo e l’eventuale tassa appaiono prima di confermare, come li offre l’impresa. Gli abbonamenti settimanali e mensili sono rimborsati per intero prima del primo giorno, la carta 10 corse fino alla prima corsa. Il denaro torna sulla carta usata.'],
      ['Dati personali', 'Nomi e date di nascita dei viaggiatori vanno alle imprese di trasporto, che li stampano sui biglietti. L’indirizzo e-mail di chi prenota riceve i biglietti. L’accesso con SwissPass è facoltativo; Plaza conserva allora i suoi ordini e i viaggiatori per cui ha prenotato.'],
    ],
  },
};

export function TermsPage() {
  const { lang } = useApp();
  const x = TEXT[lang] ?? TEXT.en;
  return (
    <section className="card card-pad stack terms">
      <h1>{x.title}</h1>
      {x.parts.map(([h, p]) => (
        <div key={h} className="stack-4">
          <h2>{h}</h2>
          <p className="small" style={{ margin: 0 }}>{p}</p>
        </div>
      ))}
    </section>
  );
}
