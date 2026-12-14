/**
 * Fix round 4 (U5, U8, Q3): news for things that happened to a person without them doing it. The
 * desk released or booked days for them, decided their new address, a carpool crew member
 * confirmed or left, a price changes for what they hold, a joiner's welcome. Built here, stored and
 * mailed by `notify()` (P5) like every other piece of news.
 *
 * Privacy (T14): never a desk user's name; crew members are named as the crew shows them to each
 * other ("Sofia M."), since they opted in to carpool.
 */
import type { CarpoolCrew, Chf, Employee, EmployeeId, IsoDate, Lang, Localized } from '../types.js';
import type { News } from './notify.js';
import type { Notification } from '../types.js';
import { addDays } from '../engine/dates.js';
import { fmtChf } from '../format.js';


const each = (f: (l: Lang) => string): Localized => ({ fr: f('fr'), en: f('en'), de: f('de'), it: f('it') });
const day = (d: IsoDate, l: Lang, year = false, weekday: 'short' | 'long' = 'short') =>
  new Intl.DateTimeFormat(`${l}-CH`, { weekday, day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)).replace(/,/g, '');
const days = (ds: IsoDate[], l: Lang) => {
  const list = ds.map((d) => day(d, l));
  const and = { fr: 'et', en: 'and', de: 'und', it: 'e' }[l];
  return list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} ${and} ${list.at(-1)}`;
};
const yearOf = (d: IsoDate, today?: IsoDate) => !!today && d.slice(0, 4) !== today.slice(0, 4);
/** "Sofia M.": how crew members see each other. */
export const shortName = (e: Pick<Employee, 'firstName' | 'lastName'>): string => `${e.firstName} ${e.lastName.slice(0, 1)}.`.trim();

const SEE_REQUESTS: Localized = { fr: 'Voir mes demandes', en: 'See my requests', de: 'Meine Anträge ansehen', it: 'Vedere le mie richieste' };
const SEE: Localized = { fr: 'Voir', en: 'See it', de: 'Ansehen', it: 'Vedere' };

/** U5: "The mobility desk released Thu 10 December and Fri 11 December for you." */
export function deskReleasedNews(employeeId: EmployeeId, dates: IsoDate[], creditChf: Chf | null): News {
  const credit = creditChf ? fmtChf(creditChf) : null;
  return {
    employeeId,
    kind: 'deskAction',
    title: { fr: 'Le bureau de la mobilité a libéré votre place', en: 'The mobility desk released your space', de: 'Das Mobilitätsbüro hat Ihren Platz freigegeben', it: 'L’ufficio mobilità ha liberato il suo posto' },
    body: each((l) => {
      const ds = days(dates, l);
      const c = credit ? { fr: ` Vous recevez ${credit} par jour.`, en: ` You get ${credit} back for each day.`, de: ` Sie erhalten ${credit} pro Tag zurück.`, it: ` Riceve ${credit} per giorno.` }[l] : '';
      return { fr: `Le bureau a libéré votre place pour vous : ${ds}.${c} Vous pouvez la reprendre dans le calendrier.`, en: `The desk released your space for you: ${ds}.${c} You can take it back in the calendar.`, de: `Der Schalter hat Ihren Platz für Sie freigegeben: ${ds}.${c} Sie können ihn im Kalender zurücknehmen.`, it: `Lo sportello ha liberato il suo posto per lei: ${ds}.${c} Può riprenderlo nel calendario.` }[l];
    }),
    action: { kind: 'open', label: SEE },
  };
}

/** U5: "The mobility desk booked Mon 14 December for you at Lausanne HQ garage" (or for a visitor). */
export function deskBookedNews(employeeId: EmployeeId, dates: IsoDate[], carPark: string, visitor?: string, requestId?: string): News {
  return {
    employeeId,
    kind: 'deskAction',
    ...(requestId ? { requestId } : {}),
    title: visitor
      ? { fr: 'Le bureau a réservé une place visiteur', en: 'The desk booked a visitor space', de: 'Der Schalter hat einen Besucherplatz gebucht', it: 'Lo sportello ha prenotato un posto visitatori' }
      : { fr: 'Le bureau a réservé pour vous', en: 'The desk booked for you', de: 'Der Schalter hat für Sie gebucht', it: 'Lo sportello ha prenotato per lei' },
    body: each((l) => {
      const ds = days(dates, l);
      if (visitor) return { fr: `Pour votre visiteur ${visitor} : ${ds}, ${carPark}.`, en: `For your visitor ${visitor}: ${ds}, ${carPark}.`, de: `Für Ihren Besuch ${visitor}: ${ds}, ${carPark}.`, it: `Per il suo visitatore ${visitor}: ${ds}, ${carPark}.` }[l];
      return { fr: `${ds}, ${carPark}.`, en: `${ds}, ${carPark}.`, de: `${ds}, ${carPark}.`, it: `${ds}, ${carPark}.` }[l];
    }),
    action: requestId ? { kind: 'open', requestId, label: SEE_REQUESTS } : { kind: 'open', label: SEE },
  };
}

/** U5: the desk approved or refused the new address the person asked for. */
export function addressDecisionNews(employeeId: EmployeeId, approved: boolean, address: string, effectiveOn: IsoDate, reason?: string, today?: IsoDate): News {
  return {
    employeeId,
    kind: 'deskAction',
    title: approved
      ? { fr: 'Nouvelle adresse acceptée', en: 'New address approved', de: 'Neue Adresse angenommen', it: 'Nuovo indirizzo approvato' }
      : { fr: 'Nouvelle adresse refusée', en: 'New address not approved', de: 'Neue Adresse abgelehnt', it: 'Nuovo indirizzo non approvato' },
    body: each((l) => {
      const on = day(effectiveOn, l, yearOf(effectiveOn, today));
      const why = reason ? { fr: ` Raison : ${reason}`, en: ` Reason: ${reason}`, de: ` Grund: ${reason}`, it: ` Motivo: ${reason}` }[l] : '';
      return approved
        ? { fr: `${address}, dès le ${on}. Vos trajets sont recalculés ; le bureau vous écrit si une demande ou une place change.`, en: `${address}, from ${on}. Your trips are worked out again; the desk writes to you if a request or permit changes.`, de: `${address}, ab ${on}. Ihre Wege werden neu berechnet; der Schalter schreibt Ihnen, wenn sich ein Antrag oder eine Bewilligung ändert.`, it: `${address}, dal ${on}. I suoi tragitti sono ricalcolati; lo sportello le scrive se una richiesta o un permesso cambia.` }[l]
        : { fr: `${address} n’est pas enregistrée.${why}`, en: `${address} is not on file.${why}`, de: `${address} wird nicht übernommen.${why}`, it: `${address} non è registrato.${why}` }[l];
    }),
    action: { kind: 'open', label: SEE },
  };
}

/** Run 5 C-05: HR's staff file gave a new home; the person did not ask, so the news names the file. */
export function uploadMoveNews(employeeId: EmployeeId, address: string): News {
  return {
    employeeId,
    kind: 'deskAction',
    from: 'desk',
    title: { fr: 'Adresse mise à jour par les RH', en: 'Address updated from the HR file', de: 'Adresse aus der HR-Datei übernommen', it: 'Indirizzo aggiornato dal file HR' },
    body: each((l) => ({
      fr: `Le fichier du personnel des RH donne une nouvelle adresse : ${address}. Vos trajets sont recalculés. Si elle est fausse, corrigez-la dans Mon adresse.`,
      en: `The HR staff file gives a new address: ${address}. Your trips are worked out again. If it is wrong, correct it in My address.`,
      de: `Die Personaldatei der HR nennt eine neue Adresse: ${address}. Ihre Wege werden neu berechnet. Ist sie falsch, korrigieren Sie sie unter Meine Adresse.`,
      it: `Il file del personale delle HR indica un nuovo indirizzo: ${address}. I suoi tragitti sono ricalcolati. Se è sbagliato, lo corregga in Il mio indirizzo.`,
    })[l]),
    action: { kind: 'open', label: SEE },
  };
}

/** Run 5 H-03: HR set the last working day; the person reads it in their news too, not only on Today. */
export function lastDayNews(employeeId: EmployeeId, lastDay: IsoDate, today?: IsoDate): News {
  return {
    employeeId,
    kind: 'deskAction',
    from: 'desk',
    title: { fr: 'Dernier jour de travail enregistré', en: 'Last working day set', de: 'Letzter Arbeitstag erfasst', it: 'Ultimo giorno di lavoro registrato' },
    body: each((l) => {
      const on = day(lastDay, l, yearOf(lastDay, today), 'long');
      return {
        fr: `Votre dernier jour de travail est le ${on}. Vos autorisations se terminent ce jour-là ; les demandes pour plus tard sont fermées.`,
        en: `Your last working day is ${on}. Your grants end that day; requests for later are closed.`,
        de: `Ihr letzter Arbeitstag ist ${on}. Ihre Bewilligungen enden an diesem Tag; spätere Anträge sind geschlossen.`,
        it: `Il suo ultimo giorno di lavoro è ${on}. I suoi permessi terminano quel giorno; le richieste per dopo sono chiuse.`,
      }[l];
    }),
    action: { kind: 'open', label: SEE },
  };
}

/** U5: a passenger confirmed: the passenger reads where they stand, the driver who joined. */
export function crewConfirmedNews(passengerId: EmployeeId, driverId: EmployeeId, names: { driver: string; passenger: string }, from: IsoDate, today?: IsoDate): News[] {
  return [
    {
      employeeId: passengerId,
      kind: 'carpool',
      from: 'pendular',
      title: { fr: 'Vous êtes dans l’équipage', en: 'You are in the crew', de: 'Sie sind in der Fahrgemeinschaft', it: 'Fa parte dell’equipaggio' },
      body: each((l) => {
        const on = day(from, l, yearOf(from, today));
        return { fr: `Vous roulez avec ${names.driver} dès le ${on}. Vous ne payez rien.`, en: `You ride with ${names.driver} from ${on}. You pay nothing.`, de: `Sie fahren ab ${on} mit ${names.driver}. Sie zahlen nichts.`, it: `Viaggia con ${names.driver} dal ${on}. Non paga nulla.` }[l];
      }),
      action: { kind: 'open', label: SEE },
    },
    {
      employeeId: driverId,
      kind: 'carpool',
      from: 'pendular',
      title: { fr: 'Un passager a confirmé', en: 'A passenger confirmed', de: 'Ein Mitfahrer hat bestätigt', it: 'Un passeggero ha confermato' },
      body: each((l) => ({ fr: `${names.passenger} roule avec vous.`, en: `${names.passenger} rides with you.`, de: `${names.passenger} fährt mit Ihnen.`, it: `${names.passenger} viaggia con lei.` })[l]),
      action: { kind: 'open', label: SEE },
    },
  ];
}

/** U5: a passenger left: the driver reads it, and the grace date when they are now alone. */
export function crewLeftNews(driverId: EmployeeId, passenger: string, alone: { until: IsoDate; standardChf?: Chf } | null, today?: IsoDate): News {
  return {
    employeeId: driverId,
    kind: 'carpool',
    from: 'pendular',
    urgent: !!alone,
    title: { fr: 'Un passager a quitté l’équipage', en: 'A passenger left your crew', de: 'Ein Mitfahrer hat die Fahrgemeinschaft verlassen', it: 'Un passeggero ha lasciato l’equipaggio' },
    body: each((l) => {
      const left = { fr: `${passenger} ne roule plus avec vous.`, en: `${passenger} no longer rides with you.`, de: `${passenger} fährt nicht mehr mit Ihnen.`, it: `${passenger} non viaggia più con lei.` }[l];
      if (!alone) return left;
      const on = day(alone.until, l, yearOf(alone.until, today));
      const price = alone.standardChf !== undefined ? fmtChf(alone.standardChf) : null;
      const then = price
        ? { fr: ` Invitez quelqu’un d’ici le ${on}, sinon l’abonnement passe au tarif normal (${price} par mois).`, en: ` Invite someone by ${on}, or the permit goes to the standard price (${price} a month).`, de: ` Laden Sie bis ${on} jemanden ein, sonst gilt der normale Preis (${price} pro Monat).`, it: ` Inviti qualcuno entro il ${on}, altrimenti il permesso passa al prezzo normale (${price} al mese).` }[l]
        : { fr: ` Invitez quelqu’un d’ici le ${on}, sinon l’abonnement passe au tarif normal.`, en: ` Invite someone by ${on}, or the permit goes to the standard price.`, de: ` Laden Sie bis ${on} jemanden ein, sonst gilt der normale Preis.`, it: ` Inviti qualcuno entro il ${on}, altrimenti il permesso passa al prezzo normale.` }[l];
      return left + then;
    }),
    action: { kind: 'open', label: SEE },
  };
}

/** U8 (Q1): a new offer version changes what the person pays for what they hold, from a date. */
export function priceChangeNews(employeeId: EmployeeId, offerName: Localized, beforeChf: Chf, afterChf: Chf, from: IsoDate, requestId?: string, today?: IsoDate): News {
  return {
    employeeId,
    kind: 'grantChange',
    urgent: true,
    ...(requestId ? { requestId } : {}),
    title: { fr: 'Votre tarif change', en: 'Your price changes', de: 'Ihr Preis ändert sich', it: 'La sua tariffa cambia' },
    body: each((l) => {
      const on = day(from, l, yearOf(from, today));
      const o = offerName[l] ?? offerName.fr;
      return { fr: `${o} : ${fmtChf(beforeChf)} → ${fmtChf(afterChf)} par mois dès le ${on}.`, en: `${o}: ${fmtChf(beforeChf)} → ${fmtChf(afterChf)} a month from ${on}.`, de: `${o}: ${fmtChf(beforeChf)} → ${fmtChf(afterChf)} pro Monat ab ${on}.`, it: `${o}: ${fmtChf(beforeChf)} → ${fmtChf(afterChf)} al mese dal ${on}.` }[l];
    }),
    action: requestId ? { kind: 'open', requestId, label: SEE } : { kind: 'open', label: SEE },
  };
}

/** Q3: welcome to a joiner: on upload ("upload"), and 5 working days before the first day ("soon"). */
export function welcomeNews(e: Pick<Employee, 'id' | 'firstName'>, firstDay: IsoDate, when: 'upload' | 'soon', today?: IsoDate, parking = true): News {
  return {
    employeeId: e.id,
    kind: 'welcome',
    urgent: true,
    title: when === 'upload'
      ? { fr: `Bienvenue, ${e.firstName}`, en: `Welcome, ${e.firstName}`, de: `Willkommen, ${e.firstName}`, it: `Benvenuto/a, ${e.firstName}` }
      : { fr: 'Votre premier jour approche', en: 'Your first day is coming', de: 'Ihr erster Arbeitstag naht', it: 'Il suo primo giorno si avvicina' },
    body: each((l) => {
      const on = day(firstDay, l, yearOf(firstDay, today));
      // Modules (14 Dec): a company without parking has no space, subsidy or occasional days to ask for.
      if (!parking)
        return when === 'upload'
          ? { fr: `Votre premier jour est le ${on}. Dans l’app, voyez comment venir.`, en: `Your first day is ${on}. The app shows how to get here.`, de: `Ihr erster Tag ist ${on}. Die App zeigt, wie Sie herkommen.`, it: `Il suo primo giorno è ${on}. L’app mostra come arrivare.` }[l]
          : { fr: `Le ${on}, c’est votre premier jour. L’app montre comment venir.`, en: `${on} is your first day. The app shows how to get here.`, de: `Am ${on} ist Ihr erster Tag. Die App zeigt, wie Sie herkommen.`, it: `Il ${on} è il suo primo giorno. L’app mostra come arrivare.` }[l];
      return when === 'upload'
        ? { fr: `Votre premier jour est le ${on}. Dans l’app, voyez comment venir et demandez une place, un abonnement TP ou des jours occasionnels avant d’arriver.`, en: `Your first day is ${on}. In the app, see how to get here and ask for a parking space, a PT subsidy or occasional days before you start.`, de: `Ihr erster Tag ist ${on}. In der App sehen Sie, wie Sie herkommen, und beantragen vor dem Start einen Parkplatz, einen ÖV-Beitrag oder Gelegenheitstage.`, it: `Il suo primo giorno è ${on}. Nell’app vede come arrivare e può chiedere un posto, un contributo TP o giorni occasionali prima di iniziare.` }[l]
        : { fr: `Le ${on}, c’est votre premier jour. Pensez à demander une place ou des jours occasionnels si vous venez en voiture.`, en: `${on} is your first day. If you come by car, ask for a space or occasional days now.`, de: `Am ${on} ist Ihr erster Tag. Wenn Sie mit dem Auto kommen, beantragen Sie jetzt einen Platz oder Gelegenheitstage.`, it: `Il ${on} è il suo primo giorno. Se viene in auto, chieda ora un posto o giorni occasionali.` }[l];
    }),
    action: { kind: 'open', label: SEE },
  };
}



/**
 * U5: the news a crew change makes (the API and the fixture API pass the crews a write changed):
 * a passenger who confirmed (both sides told), a passenger who left or was removed (the driver
 * told, with the grace date when nobody is left).
 */
export function crewNews(
  changes: { before: CarpoolCrew | undefined; after: CarpoolCrew }[],
  look: { employee: (id: EmployeeId) => Pick<Employee, 'firstName' | 'lastName'> | undefined; standardChf?: (crew: CarpoolCrew) => Chf | undefined },
  today: IsoDate,
): News[] {
  const out: News[] = [];
  for (const { before, after } of changes) {
    const driver = look.employee(after.driverId);
    if (!driver) continue;
    // B4 (Q1): a pending crew (asks, no permit asked yet) tells its riders once the permit is asked.
    const pendingNow = !after.permitRequestId;
    const permitAsked = !!before && !before.permitRequestId && !!after.permitRequestId;
    for (const p of after.passengers) {
      const was = permitAsked ? undefined : before?.passengers.find((x) => x.employeeId === p.employeeId)?.state;
      if (was === p.state) continue;
      const pe = look.employee(p.employeeId);
      if (!pe) continue;
      if (p.state === 'confirmed' && was !== 'confirmed' && !pendingNow) out.push(...crewConfirmedNews(p.employeeId, after.driverId, { driver: shortName(driver), passenger: shortName(pe) }, p.joinedOn ?? today, today));
      if ((p.state === 'left' || p.state === 'removed') && was === 'confirmed' && !pendingNow) {
        const alone = !after.passengers.some((x) => x.state === 'confirmed');
        const std = look.standardChf?.(after);
        out.push(crewLeftNews(after.driverId, shortName(pe), alone && after.graceUntil ? { until: after.graceUntil, ...(std !== undefined ? { standardChf: std } : {}) } : null, today));
      }
      // B4 (Q1): a colleague asks the driver for a ride; the driver turns an ask down.
      if (p.state === 'asked' && was !== 'asked') out.push(askedNews(after.driverId, shortName(pe), pendingNow));
      if (p.state === 'declined' && was === 'asked') out.push(askDeclinedNews(p.employeeId, shortName(driver)));
    }
    // B4 (QW7): the driver does not drive on a day: every passenger riding that day hears it.
    const newOff = (after.daysOff ?? []).filter((d) => d >= today && !(before?.daysOff ?? []).includes(d));
    for (const d of newOff) {
      for (const p of after.passengers) {
        if (p.state !== 'confirmed' || (p.joinedOn && p.joinedOn > d) || (p.leftOn && p.leftOn < d)) continue;
        out.push(driverAwayNews(p.employeeId, shortName(driver), d, today));
      }
    }
  }
  return out;
}

/** B4 (Q1): "Léo B. asks to ride with you." To a driver without a permit yet: one tap asks for it with them. */
export function askedNews(driverId: EmployeeId, passenger: string, noPermitYet: boolean): News {
  return {
    employeeId: driverId,
    kind: 'carpool',
    from: 'pendular',
    title: each((l) => ({ fr: `${passenger} demande à covoiturer avec vous`, en: `${passenger} asks to ride with you`, de: `${passenger} möchte bei Ihnen mitfahren`, it: `${passenger} chiede di viaggiare con lei` })[l]),
    body: each((l) =>
      noPermitYet
        ? { fr: `Répondez dans Covoiturage. Si vous acceptez, l’abonnement covoiturage est demandé en un geste, avec ${passenger} à bord.`, en: `Answer in Carpool. If you say yes, one tap asks for the carpool permit with ${passenger} aboard.`, de: `Antworten Sie unter Fahrgemeinschaft. Wenn Sie zusagen, beantragt ein Tippen die Fahrgemeinschafts-Bewilligung mit ${passenger}.`, it: `Risponda in Car pooling. Se accetta, un tocco chiede il permesso car pooling con ${passenger} a bordo.` }[l]
        : { fr: 'Répondez dans Covoiturage.', en: 'Answer in Carpool.', de: 'Antworten Sie unter Fahrgemeinschaft.', it: 'Risponda in Car pooling.' }[l],
    ),
    action: { kind: 'open', label: SEE },
  };
}

/** B4 (Q1): the driver could not take the passenger along. */
export function askDeclinedNews(passengerId: EmployeeId, driver: string): News {
  return {
    employeeId: passengerId,
    kind: 'carpool',
    from: 'pendular',
    title: { fr: 'Demande de covoiturage refusée', en: 'Ride not possible', de: 'Mitfahrt nicht möglich', it: 'Passaggio non possibile' },
    body: each((l) => ({ fr: `${driver} ne peut pas vous prendre. D’autres conducteurs passent peut-être chez vous : voir Covoiturage.`, en: `${driver} cannot take you along. Other drivers may pass your way: see Carpool.`, de: `${driver} kann Sie nicht mitnehmen. Andere fahren vielleicht an Ihnen vorbei: siehe Fahrgemeinschaft.`, it: `${driver} non può darle un passaggio. Altri conducenti forse passano da lei: veda Car pooling.` })[l]),
    action: { kind: 'open', label: SEE },
  };
}

const BOOK_DAY: Localized = { fr: 'Réserver un jour', en: 'Book a day', de: 'Einen Tag buchen', it: 'Prenotare un giorno' };

/** B4 (QW7): "Sofia M. is not driving on Thu 11 December": the passenger comes first for a day space. */
export function driverAwayNews(passengerId: EmployeeId, driver: string, date: IsoDate, today?: IsoDate): News {
  return {
    employeeId: passengerId,
    kind: 'carpool',
    from: 'pendular',
    urgent: true,
    // Long weekday in FR and IT: "le jeu. 10 décembre" reads as a game ("jeu"); "jeudi 10 décembre".
    title: each((l) => ({ fr: `${driver} ne conduit pas le ${day(date, l, yearOf(date, today), 'long')}`, en: `${driver} is not driving on ${day(date, l, yearOf(date, today))}`, de: `${driver} fährt am ${day(date, l, yearOf(date, today))} nicht`, it: `${driver} non guida ${day(date, l, yearOf(date, today), 'long')}` })[l]),
    body: each((l) => ({ fr: 'Ce jour-là, vous passez en premier pour une place à la journée. Réservez-la dans l’app.', en: 'That day you come first for a day space. Book it in the app.', de: 'An diesem Tag kommen Sie für einen Tagesplatz zuerst dran. Buchen Sie ihn in der App.', it: 'Quel giorno lei ha la precedenza per un posto giornaliero. Lo prenoti nell’app.' })[l]),
    action: { kind: 'request', label: BOOK_DAY },
  };
}

/** U5 (K4): the desk's invitation to opt in to carpool (its own words when it wrote some). */
export function carpoolNudgeNews(employeeId: EmployeeId, text?: Localized): News {
  return {
    employeeId,
    kind: 'carpool',
    from: 'desk',
    title: { fr: 'Covoiturer depuis chez vous ?', en: 'Carpool from where you live', de: 'Fahrgemeinschaft ab Ihrem Wohnort', it: 'Car pooling da dove abita' },
    body: text ?? { fr: 'Des collègues font le même trajet que vous. Activez le covoiturage dans l’app pour les trouver ; personne ne voit votre nom avant que vous acceptiez.', en: 'Colleagues make the same trip as you. Turn on carpool in the app to find them; nobody sees your name until you agree.', de: 'Kolleginnen und Kollegen fahren denselben Weg. Aktivieren Sie Fahrgemeinschaften in der App; niemand sieht Ihren Namen, bevor Sie zustimmen.', it: 'Dei colleghi fanno il suo stesso tragitto. Attivi il car pooling nell’app per trovarli; nessuno vede il suo nome prima che lei accetti.' },
    action: { kind: 'open', label: { fr: 'Voir', en: 'See it', de: 'Ansehen', it: 'Vedere' } },
  };
}

/** Q3: the second welcome goes this many working days before the first day. */
export const WELCOME_SOON_WORKING_DAYS = 5;

/** The day the "first day is coming" welcome goes: `WELCOME_SOON_WORKING_DAYS` working days before. */
export function welcomeSoonOn(firstDay: IsoDate, isWorkingDay: (d: IsoDate) => boolean): IsoDate {
  let d = firstDay;
  for (let n = 0; n < WELCOME_SOON_WORKING_DAYS; ) {
    d = addDays(d, -1);
    if (isWorkingDay(d)) n++;
  }
  return d;
}

const isSoonWelcome = (n: Pick<Notification, 'kind' | 'title'>) => n.kind === 'welcome' && n.title.en === 'Your first day is coming';

/**
 * Q3 (Cyprien 10 Dec): the joiners due their "first day is coming" welcome today (once each):
 * a first day still ahead, `WELCOME_SOON_WORKING_DAYS` working days or fewer away. The API and
 * mock mode run it after every write, so moving the clock sends it.
 */
export function welcomesDue(employees: readonly Employee[], notifications: readonly Notification[], today: IsoDate, isWorkingDay: (d: IsoDate) => boolean, parking = true): News[] {
  const told = new Set(notifications.filter(isSoonWelcome).map((n) => n.employeeId));
  const welcomedOn = new Map<EmployeeId, IsoDate>();
  for (const n of notifications) if (n.kind === 'welcome') welcomedOn.set(n.employeeId, n.at.slice(0, 10) > (welcomedOn.get(n.employeeId) ?? '') ? n.at.slice(0, 10) : welcomedOn.get(n.employeeId)!);
  const out: News[] = [];
  const horizon = addDays(today, 21);
  for (const e of employees) {
    const first = e.employment?.from;
    if (!first || first <= today || told.has(e.id)) continue;
    // Perf (14 Dec): 5 working days never span more than three weeks, so later first days skip the calendar walk.
    if (first > horizon) continue;
    const soon = welcomeSoonOn(first, isWorkingDay);
    // Uploaded inside the window: the upload welcome already says the first day; no second mail.
    if (today >= soon && !((welcomedOn.get(e.id) ?? '') >= soon)) out.push(welcomeNews(e, first, 'soon', today, parking));
  }
  return out;
}
