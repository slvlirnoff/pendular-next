import type { Dicts } from '@pareto/parking-ui';
import { DE } from './i18n/w4-de.js';
import { EN } from './i18n/w4-en.js';
import { FR } from './i18n/w4-fr.js';
import { IT } from './i18n/w4-it.js';
import { PROOF_DICTS } from './i18n/proofs.js';
import { T1 } from './i18n/t1.js';
import { T2 } from './i18n/t2.js';
import { T15 } from './i18n/t15.js';
import { R6 } from './i18n/r6.js';
import { R1 } from './i18n/r1.js';
import { R5 } from './i18n/r5.js';
import { T8 } from './i18n/t8.js';
import { P6 } from './i18n/p6.js';
import { T7 } from './i18n/t7.js';
import { C1 } from './i18n/c1.js';
import { T13 } from './i18n/t13.js';
import { C2 } from './i18n/c2.js';
import { PF } from './i18n/pf.js';
import { FLOWS } from './i18n/flows.js';
import { T18 } from './i18n/t18.js';
import { RUN5_R5 } from './i18n/run5-r5.js';
import { K4 } from './i18n/k4.js';
import { T16 } from './i18n/t16.js';
import { P8 } from './i18n/p8.js';
import { P9 } from './i18n/p9.js';
import { P5 } from './i18n/p5.js';
import { P4 } from './i18n/p4.js';
import { P7 } from './i18n/p7.js';
import { P2 } from './i18n/p2.js';
import { P1 } from './i18n/p1.js';
import { P3 } from './i18n/p3.js';
import { F9 } from './i18n/f9.js';
import { B2 } from './i18n/b2.js';
import { F7 } from './i18n/f7.js';
import { F5 } from './i18n/f5.js';
import { F8 } from './i18n/f8.js';
import { F10 } from './i18n/f10.js';
import { B7 } from './i18n/b7.js';
import { LICENCE_PICKUP } from './i18n/licence-pickup.js';
import { B8 } from './i18n/b8.js';
import { R6P } from './i18n/r6pub.js';
import { R3 } from './i18n/r3.js';
import { B3 } from './i18n/b3.js';
import { B6 } from './i18n/b6.js';
import { B4 } from './i18n/b4.js';
import { B5 } from './i18n/b5.js';
import { MODULES } from './i18n/modules.js';
import { MODULES_OFF } from './i18n/modules-off.js';
import { LOGIN } from './i18n/login.js';
import { LAYOUT } from './i18n/layout.js';
import { DASH } from './i18n/dash.js';
import { PEOPLE_SCOPE } from './i18n/people-scope.js';
import { SIM3 } from './i18n/sim3.js';
import { NOTES } from './i18n/notes.js';
import { TABLES } from './i18n/tables.js';
import { PERSON_COMMUTE } from './i18n/person-commute.js';
import { POLICIES } from './i18n/policies.js';
import { GRANTS } from './i18n/grants.js';
import { PERSON_PAGE } from './i18n/personPage.js';
import { REQUESTS } from './i18n/requests.js';
import { JTRIPS } from './i18n/j-trips.js';
import { B1 } from './i18n/b1.js';
import { AUDIT } from './i18n/audit.js';
import { R2 } from './i18n/r2.js';
import { AG } from './i18n/ag.js';
import { CATEGORIES } from './i18n/categories.js';
import { FLEET_SCREENS } from './i18n/fleet-screens.js';
import { RUN3_FLEET } from './i18n/run3-fleet.js';
import { RUN4 } from './i18n/run4.js';
import { PLACES } from './i18n/places.js';
import { SURVEY } from './i18n/survey.js';

/** The desk's words. Keys: d.nav.* menu, d.<screen>.* screens. French first, then EN, DE, IT. */
const BASE: Dicts = {
  fr: {
    'd.app': 'Bureau mobilité',
    'd.nav.inbox': 'À traiter', 'd.nav.rounds': "Tours d’attribution", 'd.nav.occupancy': 'Occupation', 'd.nav.parkingUse': 'Utilisation du parking', 'd.nav.insights': 'Analyses', 'd.nav.modalSplit': 'Rapport climat', 'd.nav.offers': 'Offres', 'd.nav.setup': 'Parkings', 'd.nav.employees': 'Collaborateurs', 'd.nav.finance': 'Finances',
    'd.switchTo': 'Passer à la vue', 'd.employeeView': 'Vue employé·e', 'd.clock': 'Horloge de démo',
    'd.inbox.title': 'À traiter', 'd.inbox.occupancy': "Occupation aujourd’hui", 'd.inbox.open': 'Demandes ouvertes', 'd.inbox.next': 'Prochain tour', 'd.inbox.yearly': 'Places annuelles', 'd.inbox.needs': 'À vérifier',
    'd.col.employee': 'Collaborateur', 'd.col.request': 'Demande', 'd.col.why': 'Motif', 'd.col.standing': 'Rang', 'd.col.due': 'Échéance',
    'd.request.title': 'Demande', 'd.rounds.title': "Tours d’attribution", 'd.setup.title': 'Parkings', 'd.offers.title': 'Offres', 'd.employees.title': 'Collaborateurs', 'd.occupancy.title': 'Occupation', 'd.finance.title': 'Finances', 'd.insights.title': 'Analyses', 'd.modalSplit.title': 'Rapport climat',
  },
  en: {
    'd.app': 'Mobility desk',
    'd.nav.inbox': 'Inbox', 'd.nav.rounds': 'Allocation rounds', 'd.nav.occupancy': 'Occupancy', 'd.nav.parkingUse': 'Parking use', 'd.nav.insights': 'Insights', 'd.nav.modalSplit': 'Climate report', 'd.nav.offers': 'Offers', 'd.nav.setup': 'Parking setup', 'd.nav.employees': 'Employees', 'd.nav.finance': 'Finance',
    'd.switchTo': 'Switch to', 'd.employeeView': 'Employee view', 'd.clock': 'Demo clock',
    'd.inbox.title': 'Inbox', 'd.inbox.occupancy': 'Occupancy today', 'd.inbox.open': 'Open requests', 'd.inbox.next': 'Next round', 'd.inbox.yearly': 'Yearly spaces', 'd.inbox.needs': 'Needs a check',
    'd.col.employee': 'Employee', 'd.col.request': 'Request', 'd.col.why': 'Reason', 'd.col.standing': 'Standing', 'd.col.due': 'Due',
    'd.request.title': 'Request', 'd.rounds.title': 'Allocation rounds', 'd.setup.title': 'Parking setup', 'd.offers.title': 'Offers', 'd.employees.title': 'Employees', 'd.occupancy.title': 'Occupancy', 'd.finance.title': 'Finance', 'd.insights.title': 'Insights', 'd.modalSplit.title': 'Climate report',
  },
  de: {
    'd.app': 'Mobilitätsbüro',
    'd.nav.inbox': 'Eingang', 'd.nav.rounds': 'Vergaberunden', 'd.nav.occupancy': 'Belegung', 'd.nav.parkingUse': 'Parkplatznutzung', 'd.nav.insights': 'Analysen', 'd.nav.modalSplit': 'Klimabericht', 'd.nav.offers': 'Angebote', 'd.nav.setup': 'Parkplätze', 'd.nav.employees': 'Mitarbeitende', 'd.nav.finance': 'Finanzen',
    'd.switchTo': 'Wechseln zur', 'd.employeeView': 'Mitarbeiteransicht', 'd.clock': 'Demo-Uhr',
    'd.inbox.title': 'Eingang', 'd.inbox.occupancy': 'Belegung heute', 'd.inbox.open': 'Offene Anträge', 'd.inbox.next': 'Nächste Runde', 'd.inbox.yearly': 'Jahresparkplätze', 'd.inbox.needs': 'Zu prüfen',
    'd.col.employee': 'Mitarbeitende', 'd.col.request': 'Antrag', 'd.col.why': 'Grund', 'd.col.standing': 'Rang', 'd.col.due': 'Fällig',
    'd.request.title': 'Antrag', 'd.rounds.title': 'Vergaberunden', 'd.setup.title': 'Parkplätze', 'd.offers.title': 'Angebote', 'd.employees.title': 'Mitarbeitende', 'd.occupancy.title': 'Belegung', 'd.finance.title': 'Finanzen', 'd.insights.title': 'Analysen', 'd.modalSplit.title': 'Klimabericht',
  },
  it: {
    'd.app': 'Ufficio mobilità',
    'd.nav.inbox': 'Da trattare', 'd.nav.rounds': 'Turni di assegnazione', 'd.nav.occupancy': 'Occupazione', 'd.nav.parkingUse': 'Uso del parcheggio', 'd.nav.insights': 'Analisi', 'd.nav.modalSplit': 'Rapporto clima', 'd.nav.offers': 'Offerte', 'd.nav.setup': 'Parcheggi', 'd.nav.employees': 'Collaboratori', 'd.nav.finance': 'Finanze',
    'd.switchTo': 'Passa alla', 'd.employeeView': 'Vista collaboratore', 'd.clock': 'Orologio demo',
    'd.inbox.title': 'Da trattare', 'd.inbox.occupancy': 'Occupazione oggi', 'd.inbox.open': 'Richieste aperte', 'd.inbox.next': 'Prossimo turno', 'd.inbox.yearly': 'Posti annuali', 'd.inbox.needs': 'Da verificare',
    'd.col.employee': 'Collaboratore', 'd.col.request': 'Richiesta', 'd.col.why': 'Motivo', 'd.col.standing': 'Rango', 'd.col.due': 'Scadenza',
    'd.request.title': 'Richiesta', 'd.rounds.title': 'Turni di assegnazione', 'd.setup.title': 'Parcheggi', 'd.offers.title': 'Offerte', 'd.employees.title': 'Collaboratori', 'd.occupancy.title': 'Occupazione', 'd.finance.title': 'Finanze', 'd.insights.title': 'Analisi', 'd.modalSplit.title': 'Rapporto clima',
  },
};

/** The shell's words above, then the screens A1 to A6 (src/i18n/w4-*.ts), then the T1 task words (src/i18n/t1.ts) and T2 round words (src/i18n/t2.ts), then the T15 polish (src/i18n/t15.ts), then R5 desk gaps (src/i18n/r5.ts), then the R6 notes and history words (src/i18n/r6.ts), then C1's configuration page (src/i18n/c1.ts), then T7 offer versions (src/i18n/t7.ts), then C2 appeals and PT connections (src/i18n/c2.ts), then T13 leavers and joiners (src/i18n/t13.ts), then K4 space types and crews (src/i18n/k4.ts), then P1 search and person page (src/i18n/p1.ts). */
export const DICTS: Dicts = {
  fr: { ...BASE.fr, ...FR, ...T1.fr, ...T2.fr, ...PROOF_DICTS.fr, ...T15.fr, ...R1.fr, ...R5.fr, ...R6.fr, ...C1.fr, ...T7.fr, ...C2.fr, ...T8.fr, ...T18.fr, ...T13.fr, ...K4.fr, ...T16.fr, ...P6.fr, ...P1.fr, ...P2.fr, ...P7.fr, ...P3.fr, ...P4.fr, ...P5.fr, ...P8.fr, ...P9.fr, ...F9.fr, ...F5.fr, ...F7.fr, ...F8.fr, ...F10.fr, ...B3.fr, ...B4.fr, ...MODULES.fr, ...PERSON_COMMUTE.fr, ...DASH.fr, ...NOTES.fr, ...GRANTS.fr, ...PERSON_PAGE.fr, ...REQUESTS.fr, ...POLICIES.fr, ...JTRIPS.fr, ...PEOPLE_SCOPE.fr, ...AUDIT.fr, ...B1.fr, ...B5.fr, ...B2.fr, ...B7.fr, ...AG.fr, ...B6.fr, ...B8.fr, ...R2.fr, ...R3.fr, ...RUN5_R5.fr, ...R6P.fr, ...FLEET_SCREENS.fr, ...LAYOUT.fr, ...PF.fr, ...FLOWS.fr, ...RUN3_FLEET.fr, ...SIM3.fr, ...RUN4.fr, ...PLACES.fr, ...LOGIN.fr, ...LICENCE_PICKUP.fr, ...MODULES_OFF.fr, ...SURVEY.fr, ...CATEGORIES.fr, ...TABLES.fr },
  en: { ...BASE.en, ...EN, ...T1.en, ...T2.en, ...PROOF_DICTS.en, ...T15.en, ...R1.en, ...R5.en, ...R6.en, ...C1.en, ...T7.en, ...C2.en, ...T8.en, ...T18.en, ...T13.en, ...K4.en, ...T16.en, ...P6.en, ...P1.en, ...P2.en, ...P7.en, ...P3.en, ...P4.en, ...P5.en, ...P8.en, ...P9.en, ...F9.en, ...F5.en, ...F7.en, ...F8.en, ...F10.en, ...B3.en, ...B4.en, ...MODULES.en, ...PERSON_COMMUTE.en, ...DASH.en, ...NOTES.en, ...GRANTS.en, ...PERSON_PAGE.en, ...REQUESTS.en, ...POLICIES.en, ...JTRIPS.en, ...PEOPLE_SCOPE.en, ...AUDIT.en, ...B1.en, ...B5.en, ...B2.en, ...B7.en, ...AG.en, ...B6.en, ...B8.en, ...R2.en, ...R3.en, ...RUN5_R5.en, ...R6P.en, ...FLEET_SCREENS.en, ...LAYOUT.en, ...PF.en, ...FLOWS.en, ...RUN3_FLEET.en, ...SIM3.en, ...RUN4.en, ...PLACES.en, ...LOGIN.en, ...LICENCE_PICKUP.en, ...MODULES_OFF.en, ...SURVEY.en, ...CATEGORIES.en, ...TABLES.en },
  de: { ...BASE.de, ...DE, ...T1.de, ...T2.de, ...PROOF_DICTS.de, ...T15.de, ...R1.de, ...R5.de, ...R6.de, ...C1.de, ...T7.de, ...C2.de, ...T8.de, ...T18.de, ...T13.de, ...K4.de, ...T16.de, ...P6.de, ...P1.de, ...P2.de, ...P7.de, ...P3.de, ...P4.de, ...P5.de, ...P8.de, ...P9.de, ...F9.de, ...F5.de, ...F7.de, ...F8.de, ...F10.de, ...B3.de, ...B4.de, ...MODULES.de, ...PERSON_COMMUTE.de, ...DASH.de, ...NOTES.de, ...GRANTS.de, ...PERSON_PAGE.de, ...REQUESTS.de, ...POLICIES.de, ...JTRIPS.de, ...PEOPLE_SCOPE.de, ...AUDIT.de, ...B1.de, ...B5.de, ...B2.de, ...B7.de, ...AG.de, ...B6.de, ...B8.de, ...R2.de, ...R3.de, ...RUN5_R5.de, ...R6P.de, ...FLEET_SCREENS.de, ...LAYOUT.de, ...PF.de, ...FLOWS.de, ...RUN3_FLEET.de, ...SIM3.de, ...RUN4.de, ...PLACES.de, ...LOGIN.de, ...LICENCE_PICKUP.de, ...MODULES_OFF.de, ...SURVEY.de, ...CATEGORIES.de, ...TABLES.de },
  it: { ...BASE.it, ...IT, ...T1.it, ...T2.it, ...PROOF_DICTS.it, ...T15.it, ...R1.it, ...R5.it, ...R6.it, ...C1.it, ...T7.it, ...C2.it, ...T8.it, ...T18.it, ...T13.it, ...K4.it, ...T16.it, ...P6.it, ...P1.it, ...P2.it, ...P7.it, ...P3.it, ...P4.it, ...P5.it, ...P8.it, ...P9.it, ...F9.it, ...F5.it, ...F7.it, ...F8.it, ...F10.it, ...B3.it, ...B4.it, ...MODULES.it, ...PERSON_COMMUTE.it, ...DASH.it, ...NOTES.it, ...GRANTS.it, ...PERSON_PAGE.it, ...REQUESTS.it, ...POLICIES.it, ...JTRIPS.it, ...PEOPLE_SCOPE.it, ...AUDIT.it, ...B1.it, ...B5.it, ...B2.it, ...B7.it, ...AG.it, ...B6.it, ...B8.it, ...R2.it, ...R3.it, ...RUN5_R5.it, ...R6P.it, ...FLEET_SCREENS.it, ...LAYOUT.it, ...PF.it, ...FLOWS.it, ...RUN3_FLEET.it, ...SIM3.it, ...RUN4.it, ...PLACES.it, ...LOGIN.it, ...LICENCE_PICKUP.it, ...MODULES_OFF.it, ...SURVEY.it, ...CATEGORIES.it, ...TABLES.it },
};
