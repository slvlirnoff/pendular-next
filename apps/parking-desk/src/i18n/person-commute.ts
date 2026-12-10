import type { Dicts } from '@pareto/parking-ui';

/** Person page Commute card: PT zones, P+Rail options and Pareto's yearly comparison. */
export const PERSON_COMMUTE: Dicts = {
  fr: {
    'd.pc.zonesPrice': 'Nombre de zones déduit du prix de l’abonnement annuel : Pareto donnera le sien au prochain calcul du trajet.',
    'd.pc.zones': '{n, plural, one {# zone} other {# zones}} {network}',
    'd.pc.zonesArea': 'Nombre de zones du quartier du domicile (carte Prism) : Pareto donnera le sien au prochain calcul du trajet.',
    'd.pc.drive': '{min} min en voiture jusqu’à la gare',
    'd.pc.yearly': 'Coût par an (Pareto)',
    'd.pc.door': 'Porte à porte',
    'd.pc.perYear': 'Par an',
    'd.pc.co2': 'CO₂ par an',
    'd.pc.via': 'P+Rail {station}',
  },
  en: {
    'd.pc.zonesPrice': 'Zone count read from the yearly pass price: Pareto gives its own at the next commute update.',
    'd.pc.zones': '{n, plural, one {# zone} other {# zones}} {network}',
    'd.pc.zonesArea': 'Zone count of the home’s area (Prism map): Pareto gives its own at the next commute update.',
    'd.pc.drive': '{min} min by car to the station',
    'd.pc.yearly': 'Cost per year (Pareto)',
    'd.pc.door': 'Door to door',
    'd.pc.perYear': 'Per year',
    'd.pc.co2': 'CO₂ per year',
    'd.pc.via': 'P+Rail {station}',
  },
  de: {
    'd.pc.zonesPrice': 'Zonenzahl aus dem Preis des Jahresabos abgeleitet: Pareto liefert die eigene bei der nächsten Berechnung des Arbeitswegs.',
    'd.pc.zones': '{n, plural, one {# Zone} other {# Zonen}} {network}',
    'd.pc.zonesArea': 'Zonenzahl der Wohngegend (Prism-Karte): Pareto liefert die eigene bei der nächsten Berechnung des Arbeitswegs.',
    'd.pc.drive': '{min} Min. mit dem Auto zum Bahnhof',
    'd.pc.yearly': 'Kosten pro Jahr (Pareto)',
    'd.pc.door': 'Haus zu Haus',
    'd.pc.perYear': 'Pro Jahr',
    'd.pc.co2': 'CO₂ pro Jahr',
    'd.pc.via': 'P+Rail {station}',
  },
  it: {
    'd.pc.zonesPrice': 'Numero di zone dedotto dal prezzo dell’abbonamento annuale: Pareto darà il suo al prossimo calcolo del tragitto.',
    'd.pc.zones': '{n, plural, one {# zona} other {# zone}} {network}',
    'd.pc.zonesArea': 'Numero di zone della zona di domicilio (mappa Prism): Pareto darà il suo al prossimo calcolo del tragitto.',
    'd.pc.drive': '{min} min in auto fino alla stazione',
    'd.pc.yearly': 'Costo all’anno (Pareto)',
    'd.pc.door': 'Porta a porta',
    'd.pc.perYear': 'All’anno',
    'd.pc.co2': 'CO₂ all’anno',
    'd.pc.via': 'P+Rail {station}',
  },
};
