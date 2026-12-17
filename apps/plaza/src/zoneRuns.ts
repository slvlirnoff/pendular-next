import type { Lang } from './i18n';

/** Service hours of the catalogue's regions (plaza-api catalogue.ts `runs`, in English) in each language. */
const RUNS: Record<string, Record<Exclude<Lang, 'en'>, string>> = {
  'daily 06:00–01:00, Fri/Sat to 02:00': { de: 'täglich 06:00–01:00, Fr/Sa bis 02:00', fr: 'tous les jours 06:00–01:00, ven/sam jusqu’à 02:00', it: 'tutti i giorni 06:00–01:00, ven/sab fino alle 02:00' },
  'Mon–Fri 06:00–00:40, weekend from 07:00': { de: 'Mo–Fr 06:00–00:40, Wochenende ab 07:00', fr: 'lun–ven 06:00–00:40, week-end dès 07:00', it: 'lun–ven 06:00–00:40, fine settimana dalle 07:00' },
  'daily 05:25–00:00': { de: 'täglich 05:25–00:00', fr: 'tous les jours 05:25–00:00', it: 'tutti i giorni 05:25–00:00' },
  'daily 06:05–00:40': { de: 'täglich 06:05–00:40', fr: 'tous les jours 06:05–00:40', it: 'tutti i giorni 06:05–00:40' },
  'daily 06:30–00:30': { de: 'täglich 06:30–00:30', fr: 'tous les jours 06:30–00:30', it: 'tutti i giorni 06:30–00:30' },
  weekends: { de: 'an Wochenenden', fr: 'le week-end', it: 'nei fine settimana' },
  'daily 06:00–19:00': { de: 'täglich 06:00–19:00', fr: 'tous les jours 06:00–19:00', it: 'tutti i giorni 06:00–19:00' },
  'evenings 20:30–23:30': { de: 'abends 20:30–23:30', fr: 'le soir 20:30–23:30', it: 'la sera 20:30–23:30' },
  'evenings and nights': { de: 'abends und nachts', fr: 'le soir et la nuit', it: 'la sera e la notte' },
  'evenings and Sundays': { de: 'abends und sonntags', fr: 'le soir et le dimanche', it: 'la sera e la domenica' },
  'Mon–Fri 06:00–21:00': { de: 'Mo–Fr 06:00–21:00', fr: 'lun–ven 06:00–21:00', it: 'lun–ven 06:00–21:00' },
};

/** An operator's app ("mybuxi app") in each language. */
const APP: Record<Exclude<Lang, 'en'>, (name: string) => string> = { de: (n) => `${n}-App`, fr: (n) => `app ${n}`, it: (n) => `app ${n}` };

export const zoneRuns = (runs: string, lang: Lang) => (lang === 'en' ? runs : RUNS[runs]?.[lang] ?? runs);

export const bookingNote = (note: string, lang: Lang) => {
  const m = /^(.+) app$/.exec(note);
  return lang === 'en' || !m ? note : APP[lang](m[1]!);
};
