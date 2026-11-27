import { TRANSIT_MODES, type CommuteOption, type LegMode } from '@pendular/engine/types';
import { changeStops, optionName } from '@web/lib/names.js';
import { asBase, type Lang, type T } from '../i18n/index.js';

type TransitMode = 'rail' | 'bus' | 'tram' | 'metro' | 'boat' | 'funicular' | 'cableway';

/**
 * A way of commuting in a few words, for a sentence: "Bus and metro via Epalinges", "Train,
 * direct", "E-bike to Lucens, then public transport", "By car".
 */
export function wayName(o: CommuteOption, t: T, lang: Lang): string {
  if (o.kind !== 'transit') return optionName(o, asBase(t));
  const modes = [...new Set(o.itinerary.legs.map((l) => l.mode).filter((m): m is LegMode => TRANSIT_MODES.includes(m)))] as TransitMode[];
  // Three kinds of vehicle or more read better as "public transport".
  if (modes.length === 0 || modes.length > 2) return optionName(o, asBase(t));
  const name = (m: TransitMode) => t(`tmode.${m}`);
  // German keeps the capital of a noun inside the phrase.
  const second = (m: TransitMode) => (lang === 'de' ? name(m) : name(m).toLocaleLowerCase(lang));
  const phrase = modes.length === 1 ? name(modes[0]!) : t('way.and', { a: name(modes[0]!), b: second(modes[1]!) });
  const via = changeStops(o);
  return via.length ? t('way.via', { modes: phrase, via: via.join(', ') }) : t('way.direct', { modes: phrase });
}
