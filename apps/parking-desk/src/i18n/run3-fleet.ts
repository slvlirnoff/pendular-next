import type { Dicts } from '@pareto/parking-ui';

/**
 * Usage simulation run 3 (Marc, fleet manager): who entered an off-service period or a damage
 * report, damage found after a trip, a replacement at the other site said plainly, and booking
 * for someone over several days with a chosen vehicle.
 */
export const RUN3_FLEET: Dicts = {
  en: {
    'd.r3f.enteredBy': 'Entered by {name}',
    'd.r3f.blockBy': 'Entered by {name} on {when}',
    'd.r3f.closedBy': 'Closed by {name}',
    'd.r3f.correctedBy': 'Corrected by {name} on {when}; it said: “{was}”',
    'd.r3f.correct': 'Correct',
    'd.r3f.save': 'Save',
    'd.r3f.damageAfter': 'Damage found after this trip: {what} ({when})',
    'd.r3f.otherSite': 'Other site: {site}. The person must fetch the vehicle there; check with them before applying.',
    'd.r3f.optOtherSite': '{name} (other site: {site})',
    'd.r3f.toDay': 'Until (day)',
    'd.r3f.vehicle': 'Vehicle',
    'd.r3f.vehicleAuto': 'Picked for you (same site first)',
    'd.r3f.multiDay': 'From {from} on the first day to {to} on the last day, one booking, at most {n} days.',
  },
  fr: {
    'd.r3f.enteredBy': 'Saisi par {name}',
    'd.r3f.blockBy': 'Saisi par {name} le {when}',
    'd.r3f.closedBy': 'Clôturé par {name}',
    'd.r3f.correctedBy': 'Corrigé par {name} le {when} ; avant : « {was} »',
    'd.r3f.correct': 'Corriger',
    'd.r3f.save': 'Enregistrer',
    'd.r3f.damageAfter': 'Dégât constaté après ce trajet : {what} ({when})',
    'd.r3f.otherSite': 'Autre site : {site}. La personne doit aller chercher le véhicule là-bas ; vérifiez avec elle avant d’appliquer.',
    'd.r3f.optOtherSite': '{name} (autre site : {site})',
    'd.r3f.toDay': 'Jusqu’au (jour)',
    'd.r3f.vehicle': 'Véhicule',
    'd.r3f.vehicleAuto': 'Choisi automatiquement (même site d’abord)',
    'd.r3f.multiDay': 'De {from} le premier jour à {to} le dernier jour, en une réservation, {n} jours au plus.',
  },
  de: {
    'd.r3f.enteredBy': 'Erfasst von {name}',
    'd.r3f.blockBy': 'Erfasst von {name} am {when}',
    'd.r3f.closedBy': 'Abgeschlossen von {name}',
    'd.r3f.correctedBy': 'Korrigiert von {name} am {when}; vorher: «{was}»',
    'd.r3f.correct': 'Korrigieren',
    'd.r3f.save': 'Speichern',
    'd.r3f.damageAfter': 'Schaden nach dieser Fahrt festgestellt: {what} ({when})',
    'd.r3f.otherSite': 'Anderer Standort: {site}. Die Person muss das Fahrzeug dort abholen; vor dem Anwenden mit ihr klären.',
    'd.r3f.optOtherSite': '{name} (anderer Standort: {site})',
    'd.r3f.toDay': 'Bis (Tag)',
    'd.r3f.vehicle': 'Fahrzeug',
    'd.r3f.vehicleAuto': 'Automatisch gewählt (gleicher Standort zuerst)',
    'd.r3f.multiDay': 'Von {from} am ersten Tag bis {to} am letzten Tag, eine Buchung, höchstens {n} Tage.',
  },
  it: {
    'd.r3f.enteredBy': 'Inserito da {name}',
    'd.r3f.blockBy': 'Inserito da {name} il {when}',
    'd.r3f.closedBy': 'Chiuso da {name}',
    'd.r3f.correctedBy': 'Corretto da {name} il {when}; prima: «{was}»',
    'd.r3f.correct': 'Correggere',
    'd.r3f.save': 'Salvare',
    'd.r3f.damageAfter': 'Danno constatato dopo questo viaggio: {what} ({when})',
    'd.r3f.otherSite': 'Altra sede: {site}. La persona deve ritirare il veicolo là; verificate con lei prima di applicare.',
    'd.r3f.optOtherSite': '{name} (altra sede: {site})',
    'd.r3f.toDay': 'Fino al (giorno)',
    'd.r3f.vehicle': 'Veicolo',
    'd.r3f.vehicleAuto': 'Scelto automaticamente (stessa sede prima)',
    'd.r3f.multiDay': 'Dalle {from} del primo giorno alle {to} dell’ultimo, in una prenotazione, al massimo {n} giorni.',
  },
};
