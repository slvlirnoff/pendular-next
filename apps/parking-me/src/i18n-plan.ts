/** Plan a trip, feedback 10 Dec: place search from Paths, one action per way to go, way back connections. */

const en = {
  "m.pl.stop": "Stop",
  "m.pl.address": "Address",
  "m.pl.place": "Place",
  "m.pl.company": "Company place",
  "m.pl.mine": "My place",
  "m.pl.none": "No place found",
  "m.pl.clear": "Clear",
  "m.pl.bookPool": "Book a pool car",
  "m.pl.bookBike": "Book a pool e-bike",
  "m.pl.useCar": "Use my car",
  "m.pl.askCar": "Ask the desk for my car",
  "m.pl.usePartner": "Use car sharing",
  "m.pl.free": "{n, plural, one {1 free for this trip} other {# free for this trip}}",
  "m.pl.noneFree": "None free for this trip",
  "m.pl.pickConn": "Pick a connection to see it and take it.",
  "m.pl.back": "Coming back · from {time}",
  "m.pl.chosen": "Chosen",
  "m.pl.noBack": "No connection back found after {time}.",
};

type Dict = Record<keyof typeof en, string>;

const fr: Dict = {
  "m.pl.stop": "Arrêt",
  "m.pl.address": "Adresse",
  "m.pl.place": "Lieu",
  "m.pl.company": "Lieu de l’entreprise",
  "m.pl.mine": "Mon lieu",
  "m.pl.none": "Aucun lieu trouvé",
  "m.pl.clear": "Effacer",
  "m.pl.bookPool": "Réserver une voiture de pool",
  "m.pl.bookBike": "Réserver un vélo électrique de pool",
  "m.pl.useCar": "Prendre ma voiture",
  "m.pl.askCar": "Demander au bureau pour ma voiture",
  "m.pl.usePartner": "Prendre l’autopartage",
  "m.pl.free": "{n, plural, one {1 libre pour ce trajet} other {# libres pour ce trajet}}",
  "m.pl.noneFree": "Aucun libre pour ce trajet",
  "m.pl.pickConn": "Choisissez une correspondance pour la voir et la prendre.",
  "m.pl.back": "Retour · dès {time}",
  "m.pl.chosen": "Choisie",
  "m.pl.noBack": "Aucune correspondance de retour après {time}.",
};

const de: Dict = {
  "m.pl.stop": "Haltestelle",
  "m.pl.address": "Adresse",
  "m.pl.place": "Ort",
  "m.pl.company": "Firmenort",
  "m.pl.mine": "Mein Ort",
  "m.pl.none": "Kein Ort gefunden",
  "m.pl.clear": "Löschen",
  "m.pl.bookPool": "Poolauto buchen",
  "m.pl.bookBike": "Pool-E-Bike buchen",
  "m.pl.useCar": "Mein Auto nehmen",
  "m.pl.askCar": "Mein Auto beim Büro anfragen",
  "m.pl.usePartner": "Carsharing nehmen",
  "m.pl.free": "{n, plural, one {1 frei für diese Reise} other {# frei für diese Reise}}",
  "m.pl.noneFree": "Keines frei für diese Reise",
  "m.pl.pickConn": "Wählen Sie eine Verbindung, um sie zu sehen und zu nehmen.",
  "m.pl.back": "Rückweg · ab {time}",
  "m.pl.chosen": "Gewählt",
  "m.pl.noBack": "Keine Rückverbindung nach {time} gefunden.",
};

const it: Dict = {
  "m.pl.stop": "Fermata",
  "m.pl.address": "Indirizzo",
  "m.pl.place": "Luogo",
  "m.pl.company": "Luogo dell’azienda",
  "m.pl.mine": "Mio luogo",
  "m.pl.none": "Nessun luogo trovato",
  "m.pl.clear": "Cancella",
  "m.pl.bookPool": "Prenota un’auto del pool",
  "m.pl.bookBike": "Prenota una e-bike del pool",
  "m.pl.useCar": "Usare la mia auto",
  "m.pl.askCar": "Chiedere all’ufficio per la mia auto",
  "m.pl.usePartner": "Usare il car sharing",
  "m.pl.free": "{n, plural, one {1 libero per questo viaggio} other {# liberi per questo viaggio}}",
  "m.pl.noneFree": "Nessuno libero per questo viaggio",
  "m.pl.pickConn": "Scelga un collegamento per vederlo e prenderlo.",
  "m.pl.back": "Ritorno · dalle {time}",
  "m.pl.chosen": "Scelto",
  "m.pl.noBack": "Nessun collegamento di ritorno dopo le {time}.",
};

export const PLAN_DICTS = { fr, en, de, it };
