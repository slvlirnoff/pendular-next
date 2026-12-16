/**
 * Writes the fixtures of the other demo companies (profiles.ts) into
 * data/demo/companies/<id>/fixtures/, in the shapes of data/demo (packages/parking/src/fixtures.ts):
 *
 *   company.json    sites, car parks, pools, offers, tiers, desk users: Demo SA's offers and tiers as
 *                   templates, with this company's sites, prices, modules and wording
 *   employees.json  invented names from the profile's name pools; homes sampled on the BFS commuter
 *                   flows toward each site's commune (2020), as synth.ts does for Demo SA
 *   commutes.json   synth.ts's straight-line model (record.ts on the WSL replaces it with Pareto)
 *   seed.json       empty: the world engine sets the company up on 5 Jan 2026 and lives the year
 *   profiles.json   cars people declared, and the carpool opt-ins (parking companies)
 *   fleet.json      pool vehicles, customers and suppliers, driving licences
 *
 *   pnpm tsx data/demo/companies/make.ts                 # every profile
 *   pnpm tsx data/demo/companies/make.ts atelier-nord    # one
 *
 * Then, on the WSL (real addresses and figures): staff.ts (EMPLOYEES_PATH), record.ts commutes and
 * hectares (DEMO_DIR), and the year: pnpm --filter @pareto/parking-world world:run --demo-dir ... --year.
 * Same profile and seed, same files.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommuterFile } from '../../../packages/reach/src/commuters.js';
import { loadGrid } from '../../../packages/reach/src/grid.js';
import type { CommutesFile, CompanyFile, EmployeesFile, FixtureHeader, FleetFile, ProfilesFile, SeedFile } from '../../../packages/parking/src/fixtures.js';
import type { CarPark, CompanyConfig, Employee, ExclusivityGroup, FleetVehicle, Offer, Place, RoundPolicy, Site, SpacePool, Weekday } from '../../../packages/parking/src/types.js';
import { arrivalOf, commuterSampler, modelCommute, POSTCODES, serialize, STREETS, type SiteGeo } from '../synth.js';
import { PROFILES, profileOf, SLOT_SHIFT_HOURS, type CompanyProfile, type Lang, type ShiftId } from './profiles.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = join(HERE, '..');
const GENERATED_AT = '2026-12-09T09:00:00+01:00';
const VERSION = 'data/demo/companies/make.ts v1';
const header = (notes: string): FixtureHeader => ({ source: 'synthetic', generatedAt: GENERATED_AT, generator: VERSION, notes });

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const weighted = <T,>(r: () => number, xs: readonly T[], w: (x: T) => number): T => {
  const total = xs.reduce((a, x) => a + w(x), 0);
  let x = r() * total;
  for (const v of xs) if ((x -= w(v)) <= 0) return v;
  return xs[xs.length - 1]!;
};
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const T = (fr: string, en: string, de: string, it: string) => ({ fr, en, de, it });
const clone = <X,>(x: X): X => JSON.parse(JSON.stringify(x)) as X;
const WEEK: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

const SHIFT_NAMES: Record<ShiftId, ReturnType<typeof T>> = { early: T('Tôt', 'Early', 'Früh', 'Mattino'), late: T('Tard', 'Late', 'Spät', 'Sera'), night: T('Nuit', 'Night', 'Nacht', 'Notte') };
const SHIFT_SLOT_LABEL: Record<ShiftId, ReturnType<typeof T>> = {
  early: T('Horaire tôt', 'Early shift', 'Frühschicht', 'Turno del mattino'),
  late: T('Horaire tard', 'Late shift', 'Spätschicht', 'Turno pomeridiano'),
  night: T('Horaire de nuit', 'Night shift', 'Nachtschicht', 'Turno di notte'),
};

// ---------------------------------------------------------------------------------------------
// company.json
// ---------------------------------------------------------------------------------------------

function companyFile(p: CompanyProfile, base: CompanyFile): CompanyFile {
  const sites: Site[] = p.sites.map((s) => ({
    id: s.id,
    name: s.name,
    address: s.address,
    location: { lat: s.lat, lon: s.lon },
    // Sites take hours; a 24-hour site is 00:00-23:59 (its car parks say 24h).
    openingHours: s.openingHours === '24h' ? { from: '00:00', to: '23:59' } : s.openingHours,
    arrivalWindow: { from: '07:30', to: '08:00' },
    shifts: s.shifts.map((id) => ({ id, name: SHIFT_NAMES[id], start: SLOT_SHIFT_HOURS[id][0], end: SLOT_SHIFT_HOURS[id][1], weekdays: WEEK })),
    helpLine: s.helpLine,
  })) as Site[];
  const baseSlots = base.carParks[0]!.slots!.filter((x) => !x.shiftId);
  const carParks: CarPark[] = p.carParks.map((cp) => {
    const site = p.sites.find((s) => s.id === cp.siteId)!;
    const slots = [...baseSlots, ...site.shifts.map((id) => ({ id, from: SLOT_SHIFT_HOURS[id][0], to: SLOT_SHIFT_HOURS[id][1], weight: 1, shiftId: id, label: SHIFT_SLOT_LABEL[id] }))];
    const total = Object.values(cp.pools).reduce((a, n) => a + (n ?? 0), 0);
    return { id: cp.id, siteId: cp.siteId, name: cp.name, address: cp.address, location: { lat: cp.lat, lon: cp.lon }, kind: cp.kind, accessHours: site.openingHours === '24h' ? '24h' : { from: site.openingHours.from < '05:00' ? site.openingHours.from : '05:00', to: site.openingHours.to > '22:00' ? site.openingHours.to : '22:00' }, totalSpaces: total, walkToSiteMin: cp.walkToSiteMin, slots, ...(cp.notes ? { notes: cp.notes } : {}) } as CarPark;
  });
  const pools: SpacePool[] = [];
  for (const cp of p.carParks) {
    for (const [category, spaces] of Object.entries(cp.pools) as [SpacePool['category'], number][]) {
      if (!spaces) continue;
      const purpose = category === 'motorbike' ? 'yearly' : category;
      const features: NonNullable<SpacePool['features']> = [];
      if (category === 'yearly' || category === 'occasional') {
        features.push({ feature: 'accessible', spaces: Math.max(1, Math.round(spaces / 60)) });
        const ev = category === 'yearly' ? Math.round((cp.ev ?? 0) * 0.7) : (cp.ev ?? 0) - Math.round((cp.ev ?? 0) * 0.7);
        if (ev > 0) features.push({ feature: 'ev', spaces: ev, kw: 11 });
      }
      if (category === 'visitor' && cp.ev && !cp.pools.yearly) features.push({ feature: 'ev', spaces: cp.ev, kw: 22 });
      if (category === 'motorbike') features.push({ feature: 'motorbike', spaces });
      pools.push({ id: `${cp.id}-${category}`, carParkId: cp.id, category, spaces, purpose, ...(features.length ? { features } : {}), ...(features.some((f) => f.feature === 'accessible') ? { unusedGoesTo: { accessible: 'keep' } } : {}), ...(category === 'motorbike' ? { unusedGoesTo: { motorbike: 'keep' } } : {}) } as SpacePool);
    }
  }
  const tpl = (id: string) => clone(base.offers.find((o) => o.id === id)!);
  const parksOf = (category: string) => p.carParks.filter((cp) => (cp.pools as Record<string, number | undefined>)[category]).map((cp) => cp.id);
  const sitesOf = (ids: string[]) => [...new Set(p.carParks.filter((cp) => ids.includes(cp.id)).map((cp) => cp.siteId))];
  const pr = p.prices;
  const tie = p.tieBreak === 'seniority';
  const offers: Offer[] = [];
  const roundPolicies: RoundPolicy[] = [];
  if (p.modules.parking) {
    const yearlyTpl = tpl('yearly-permit-lhq');
    const policyTpl = JSON.stringify(base.roundPolicies.find((x) => x.id === 'policy-yearly-lhq'));
    for (const site of p.sites) {
      const park = p.carParks.find((cp) => cp.siteId === site.id && cp.pools.yearly);
      if (!park) continue;
      const o = clone(yearlyTpl);
      Object.assign(o, {
        id: `yearly-permit-${site.id}`,
        siteIds: [site.id],
        carParkIds: [park.id],
        roundPolicyId: `policy-yearly-${site.id}`,
        name: T(`Place de parc annuelle, ${site.name}`, `Yearly parking space, ${site.name}`, `Jahresparkplatz, ${site.name}`, `Posto auto annuale, ${site.name}`),
        description: T(
          `Une place à ${park.name} pour l’année. Les personnes qui en ont besoin passent d’abord (mobilité réduite, horaires avant le premier TP, pas d’alternative TP) ; les autres sont classées selon leurs alternatives${tie ? ', à égalité par ancienneté' : ''}. Libérez-la les jours où vous n’en avez pas besoin : CHF ${pr.releaseCredit} par jour libéré.`,
          `A space in ${park.name} for the year. People who need a space come first (reduced mobility, shifts before the first train, no real PT alternative); everyone else is ranked by their alternatives${tie ? ', ties by seniority' : ''}. Release it on days you don't need it: CHF ${pr.releaseCredit} per day released.`,
          `Ein Platz in ${park.name} für das Jahr. Wer einen Platz braucht, kommt zuerst (eingeschränkte Mobilität, Schichtbeginn vor dem ersten Zug, keine echte ÖV-Alternative); alle anderen werden nach ihren Alternativen gereiht${tie ? ', bei Gleichstand nach Dienstalter' : ''}. Geben Sie ihn an Tagen frei, an denen Sie ihn nicht brauchen: CHF ${pr.releaseCredit} pro freigegebenen Tag.`,
          `Un posto in ${park.name} per l’anno. Chi ne ha bisogno passa prima (mobilità ridotta, turni prima del primo treno, nessuna vera alternativa TP); gli altri sono classificati secondo le loro alternative${tie ? ', a parità per anzianità' : ''}. Lo liberi nei giorni in cui non le serve: CHF ${pr.releaseCredit} per giorno liberato.`,
        ),
        price: { unit: 'month', chf: pr.permitMonth },
      });
      offers.push(o);
      const pol = JSON.parse(policyTpl.replaceAll('lhq-garage', park.id).replaceAll('policy-yearly-lhq', `policy-yearly-${site.id}`).replaceAll('Lausanne HQ', site.name)) as RoundPolicy;
      roundPolicies.push(pol);
    }
    roundPolicies.push(clone(base.roundPolicies.find((x) => x.id === 'policy-daily')!));
    const dayParks = parksOf('occasional');
    const quotaPt = p.id === 'atelier-nord' ? 3 : 4;
    for (const id of p.offers) {
      const o = tpl(id);
      if (id === 'occasional') {
        Object.assign(o, { carParkIds: dayParks, siteIds: sitesOf(dayParks), price: { unit: 'day', chf: pr.dayChf, note: T(`CHF ${pr.dayChf / 2} la demi-journée`, `CHF ${pr.dayChf / 2} a half day`, `CHF ${pr.dayChf / 2} pro halben Tag`, `CHF ${pr.dayChf / 2} per mezza giornata`) } });
        if (p.id === 'atelier-nord') o.quota = { perMonth: 6, byCondition: [{ when: { field: 'holdsPtSubsidy', op: 'isTrue' }, perMonth: quotaPt }, { when: { field: 'isCarpoolPassenger', op: 'isTrue' }, perMonth: 4 }] } as Offer['quota'];
      } else if (id === 'visitor') {
        const v = parksOf('visitor');
        Object.assign(o, { carParkIds: v, siteIds: sitesOf(v), price: { ...o.price!, chf: pr.dayChf } });
      } else if (id === 'carpool') {
        const c = parksOf('carpool');
        if (!c.length) continue;
        Object.assign(o, { carParkIds: c, siteIds: sitesOf(c), price: { ...o.price!, chf: pr.carpoolMonth ?? Math.round(pr.permitMonth / 2) } });
      } else if (id === 'release') {
        const y = parksOf('yearly');
        Object.assign(o, {
          carParkIds: y,
          siteIds: sitesOf(y),
          description: T(`Libérez votre place des jours choisis. CHF ${pr.releaseCredit} par jour libéré.`, `Release your space on chosen days. CHF ${pr.releaseCredit} for each day released.`, `Geben Sie Ihren Platz an gewählten Tagen frei. CHF ${pr.releaseCredit} pro freigegebenen Tag.`, `Liberi il suo posto nei giorni scelti. CHF ${pr.releaseCredit} per ogni giorno liberato.`),
        });
      } else if (id === 'pt-subsidy' && pr.ptSubsidy) {
        const { pct, capChf } = pr.ptSubsidy;
        Object.assign(o, {
          siteIds: p.sites.map((s) => s.id),
          subsidy: { pct, capChf, per: 'year' },
          description: T(
            `${pct} % de l'abonnement annuel calculé pour votre trajet, jusqu'à CHF ${capChf} par an. Accordée de suite ; sur contrôle, la quittance doit montrer un abonnement au moins aussi cher.`,
            `${pct}% of the yearly pass priced for your commute, up to CHF ${capChf} a year. Attributed at once; if checked, the receipt must show a pass that costs at least as much.`,
            `${pct} % des für Ihren Arbeitsweg berechneten Jahresabos, bis CHF ${capChf} pro Jahr. Sofort bewilligt; bei einer Kontrolle muss die Quittung ein mindestens so teures Abo zeigen.`,
            `${pct} % dell’abbonamento annuale calcolato per il suo tragitto, fino a CHF ${capChf} all’anno. Concesso subito; in caso di controllo, la ricevuta deve mostrare un abbonamento che costa almeno altrettanto.`,
          ),
        });
      } else if (id === 'bike-subsidy' && pr.bikeSubsidy) {
        const { bike, ebike } = pr.bikeSubsidy;
        const sub = (o as unknown as { subsidy?: Record<string, unknown> }).subsidy;
        Object.assign(o, {
          siteIds: p.sites.map((s) => s.id),
          // The cap is the e-bike amount; a plain bike is capped lower (itemCaps).
          ...(sub ? { subsidy: { ...sub, capChf: ebike, itemCaps: { bike } } } : {}),
          description: T(`CHF ${bike} pour un vélo, ${ebike} pour un vélo électrique, une fois tous les 3 ans.`, `CHF ${bike} for a bike, ${ebike} for an e-bike, once every 3 years.`, `CHF ${bike} für ein Velo, ${ebike} für ein E-Bike, einmal alle 3 Jahre.`, `CHF ${bike} per una bici, ${ebike} per una e-bike, una volta ogni 3 anni.`),
        });
      } else if (id === 'temporary-medical') {
        const y = parksOf('yearly');
        Object.assign(o, { carParkIds: y, siteIds: sitesOf(y) });
      } else if (id === 'motorbike-day') {
        const m = parksOf('motorbike');
        if (!m.length) continue;
        const park = p.carParks.find((cp) => cp.id === m[0])!;
        Object.assign(o, {
          carParkIds: m,
          siteIds: sitesOf(m),
          description: T(`Une place moto à ${park.name} pour la journée. Premier arrivé, premier servi. Vous indiquez la plaque de votre moto en la demandant.`, `A motorbike space in ${park.name} for the day. First come, first served. You give your motorbike plate when you ask.`, `Ein Motorradplatz in ${park.name} für den Tag. Wer zuerst kommt. Sie geben beim Beantragen das Kennzeichen Ihres Motorrads an.`, `Un posto moto in ${park.name} per la giornata. Primo arrivato, primo servito. Indica la targa della moto quando la chiede.`),
        });
      }
      offers.push(o);
    }
  }
  // JM task 2: business and operations request types, from Demo SA's; a work day uses the company's day parking.
  for (const id of p.requestTypes ?? []) {
    const o = tpl(id);
    if (id === 'work-day') {
      const d = p.modules.parking ? parksOf('occasional') : [];
      if (!d.length) continue;
      Object.assign(o, { carParkIds: d, siteIds: sitesOf(d) });
    } else Object.assign(o, { siteIds: p.sites.map((s) => s.id) });
    offers.push(o);
  }
  const ids = new Set(offers.map((o) => o.id));
  const groupIds = offers.filter((o) => o.exclusivityGroupId).map((o) => o.id);
  const exclusivityGroups: ExclusivityGroup[] = groupIds.length
    ? base.exclusivityGroups.map((g) => ({
        ...clone(g),
        offerIds: groupIds,
        ...(ids.has('pt-subsidy') && ids.has('occasional')
          ? { exception: T(`Avec la subvention TP, le parking occasionnel reste ouvert, ${p.id === 'atelier-nord' ? 3 : 4} jours par mois.`, `With the PT subsidy, occasional parking stays open, up to ${p.id === 'atelier-nord' ? 3 : 4} days a month.`, `Mit dem ÖV-Beitrag bleibt gelegentliches Parkieren offen, bis ${p.id === 'atelier-nord' ? 3 : 4} Tage pro Monat.`, `Con il contributo TP il parcheggio occasionale resta aperto, fino a ${p.id === 'atelier-nord' ? 3 : 4} giorni al mese.`) }
          : {}),
      }))
    : [];
  const baseConfig = clone(base.company.config!) as CompanyConfig & Record<string, unknown>;
  const mainPark = p.carParks.find((cp) => cp.pools.yearly || cp.pools.occasional) ?? p.carParks[0];
  const config: CompanyConfig = {
    ...baseConfig,
    tieBreak: p.tieBreak ?? 'lottery',
    releaseCredit: { chf: pr.releaseCredit, onlyWhenRebooked: false },
    closureCompensation: { kind: 'credit', chfPerDay: pr.releaseCredit },
    holidayCalendar: { canton: p.sites[0]!.canton, bySite: Object.fromEntries(p.sites.map((s) => [s.id, s.canton])) },
    defaultSiteId: p.sites[0]!.id,
    ...(mainPark ? { mainCarParkId: mainPark.id } : {}),
    modules: { ...p.modules },
  } as CompanyConfig;
  if (!mainPark) delete (config as Partial<CompanyConfig>).mainCarParkId;
  const deskUsers = p.deskUsers.map((u) => ({ id: u.id, name: u.name, role: u.role, readOnly: !!u.readOnly, email: `${u.local ?? ascii(u.name)}@${p.domain}`, ...(u.siteIds ? { siteIds: u.siteIds } : {}), ...(u.carParkIds ? { carParkIds: u.carParkIds } : {}) }));
  return {
    ...header(`${p.name}: ${p.about} Invented company; Demo SA's offers and tiers as templates (data/demo/companies/make.ts).`),
    company: { id: p.id, name: p.name, legalEntities: p.legalEntities, fiscalYearStartMonth: 1, currency: 'CHF', languages: ['fr', 'en', 'de', 'it'], timezone: 'Europe/Zurich', config },
    sites,
    carParks,
    pools,
    offers,
    exclusivityGroups,
    roundPolicies,
    savedRules: [],
    deskUsers,
    demoToday: base.demoToday,
  } as CompanyFile;
}

// ---------------------------------------------------------------------------------------------
// employees.json, commutes.json, profiles.json
// ---------------------------------------------------------------------------------------------

const CANTON_OF_POSTCODE = (pc: string, fallback: string) => (pc.startsWith('15') || pc.startsWith('16') || pc.startsWith('17') ? 'FR' : pc.startsWith('18') && Number(pc) >= 1868 ? 'VS' : pc.startsWith('19') ? 'VS' : pc.startsWith('2') ? 'NE' : fallback);
/** Valais side of the Rhône (Monthey area) and Fribourg enclaves by town, when the home has no postcode yet. */
const VS_TOWNS = /Monthey|Collombey|Vionnaz|Vouvry|Saint-Maurice|Troistorrents|Port-Valais|Saint-Gingolph|Champéry|Val-d'Illiez|Massongex|Martigny|Sion/;
const FR_TOWNS = /Estavayer|Cheyres|Châtel-Saint-Denis|Romont|Fribourg|Bulle|Murten|Morat|Vully|Cugy \(FR\)|Belmont-Broye|Courtepin|Surpierre|Sâles/;

export function makeStaff(p: CompanyProfile): { employees: EmployeesFile; commutes: CommutesFile; profiles: ProfilesFile } {
  const r = mulberry32(p.seed);
  const grid = loadGrid();
  const commuters = JSON.parse(readFileSync(fileURLToPath(new URL('../../../packages/reach/data/commuters.json', import.meta.url)), 'utf8')) as CommuterFile;
  const samplers = new Map(p.sites.map((s) => [s.id, commuterSampler(grid, commuters, s.commune, { lat: s.lat, lon: s.lon }, s.maxKm)]));
  const geo = new Map<string, SiteGeo>(p.sites.map((s) => [s.id, { lat: s.lat, lon: s.lon, elev: s.elev, egressMin: s.egressMin, station: s.station, door: s.name, busTo: `${s.station}, gare` }]));
  const used = new Set<string>();
  const email = (f: string, l: string) => {
    const base = `${ascii(f)}.${ascii(l)}`;
    let e = `${base}@${p.domain}`;
    for (let i = 2; used.has(e); i++) e = `${base}${i}@${p.domain}`;
    used.add(e);
    return e;
  };
  const employees: Employee[] = [];
  const records: CommutesFile['records'] = [];
  const declared: ProfilesFile['profiles'] = [];
  for (let i = 1; i <= p.staff; i++) {
    const id = `E-${pad(i, 4)}`;
    const site = weighted(r, p.sites, (s) => s.share);
    const dept = weighted(r, p.depts, (d) => d.weight);
    const pool = weighted(r, p.names, (n) => n.weight);
    const first = pick(r, pool.first);
    const last = pick(r, pool.last);
    const lang: Lang = pool.lang ?? weighted(r, Object.keys(p.languages) as Lang[], (l) => p.languages[l]!);
    const contractPct = pick(r, p.contractPct);
    const onShift = !!dept.shift && site.shifts.length > 0 && r() < dept.shift.share;
    const shiftIds = onShift ? dept.shift!.ids.filter((s) => site.shifts.includes(s)) : [];
    const shift = shiftIds.length ? pick(r, shiftIds) : undefined;
    const startOffice = pick(r, ['07:00', '07:30', '07:30', '08:00', '08:00', '08:30']);
    const start = shift ? SLOT_SHIFT_HOURS[shift][0] : startOffice;
    const end = shift ? SLOT_SHIFT_HOURS[shift][1] : hhmm(toMin(startOffice) + 540);
    const days: Weekday[] = contractPct >= 100 ? WEEK : contractPct >= 80 ? WEEK.filter((d) => d !== pick(r, ['mon', 'wed', 'fri'])) : contractPct >= 60 ? ['mon', 'tue', 'thu'] : ['tue', 'wed'];
    const seniority = Math.floor(Math.pow(r(), 1.5) * 28);
    const h = samplers.get(site.id)!.sample(r);
    const town = h.town.replace(/ \((VD|FR|VS|NE|BE)\)$/, '');
    const q = r();
    const quality = q < 0.94 ? 'exact' : q < 0.985 ? 'street' : q < 0.995 ? 'locality' : 'failed';
    const n = 1 + Math.floor(r() * 40);
    const street = pick(r, STREETS);
    const postcode = quality === 'failed' ? '' : (POSTCODES[h.town] ?? '');
    const canton = VS_TOWNS.test(town) ? 'VS' : FR_TOWNS.test(town) ? 'FR' : CANTON_OF_POSTCODE(postcode, p.plateCanton);
    const plates = r() < p.plates ? [`${canton} ${100 + Math.floor(r() * 899)} ${100 + Math.floor(r() * 899)}`] : undefined;
    const dependants = r() < 0.32 ? 1 + Math.floor(r() * 3) : undefined;
    const reduced = r() < 0.008 ? true : undefined;
    const hiredYear = 2026 - seniority;
    const e: Employee = {
      id,
      firstName: first,
      lastName: last,
      email: email(first, last),
      language: lang,
      siteId: site.id,
      department: dept.name,
      costCentre: dept.costCentre,
      contractPct,
      workPattern: { weekdays: days, start, end, ...(shift ? { shiftId: shift } : {}) },
      home: {
        address: quality === 'locality' ? `${street}, ${town}` : `${street} ${n}`,
        postcode,
        town: quality === 'failed' && r() < 0.5 ? '' : town,
        ...(quality === 'failed' ? {} : { location: { lat: h.lat, lon: h.lon } }),
        quality,
        geocoder: 'synthetic',
      },
      hr: { grade: `G${3 + Math.floor(r() * 10)}`, seniorityYears: seniority, hiredOn: `${hiredYear}-${pad(1 + (i % 12))}-01`, onCall: dept.name === 'IT' && r() < 0.15, shiftWork: !!shift, companyCar: false },
      declared: { ...(dependants ? { dependants } : {}), ...(plates ? { plates } : {}), ...(reduced ? { reducedMobility: true } : {}) },
    } as Employee;
    employees.push(e);
    if (quality !== 'failed') {
      const m = modelCommute({ lat: h.lat, lon: h.lon, town: h.town, rail: h.rail, noise: h.noise }, site.id, geo.get(site.id)!, contractPct, arrivalOf(e));
      records.push({ employeeId: id, ...m.record });
    }
    if (plates) declared.push({ employeeId: id, vehicles: [{ plate: plates[0]!, kind: 'car', seats: r() < 0.08 ? 7 : 5 }] });
  }
  // Carpool opt-ins (parking companies with a carpool offer): drivers and riders on long car commutes, by town.
  if (p.modules.parking && p.modules.carpool) {
    const rec = new Map(records.map((x) => [x.employeeId, x]));
    const candidates = employees.filter((e) => e.home.location && (rec.get(e.id)?.homeKm ?? 0) >= 6);
    // Crews of neighbours: a driver with a car and up to three people on the same hours within 7 km.
    const km = (a: Employee, b: Employee) => {
      const x = a.home.location!, y = b.home.location!;
      return Math.hypot((x.lat - y.lat) * 111, (x.lon - y.lon) * 76);
    };
    const free = new Set(candidates.map((e) => e.id));
    const groups: Employee[][] = [];
    for (const d of [...candidates].sort((a, b) => rec.get(b.id)!.homeKm - rec.get(a.id)!.homeKm || a.id.localeCompare(b.id))) {
      if (!d.declared.plates || !free.has(d.id)) continue;
      const near = candidates.filter((x) => x.id !== d.id && free.has(x.id) && x.workPattern.shiftId === d.workPattern.shiftId && km(d, x) <= 7).slice(0, 3);
      if (!near.length) continue;
      for (const x of [d, ...near]) free.delete(x.id);
      groups.push([d, ...near]);
    }
    const want = Math.max(2, Math.round(p.staff * 0.05));
    let n = 0;
    for (const group of groups) {
      if (n >= want) break;
      group.forEach((e, k) => {
        const d = declared.find((x) => x.employeeId === e.id) ?? (declared.push({ employeeId: e.id }), declared[declared.length - 1]!);
        const start = toMin(e.workPattern.start);
        const end = toMin(e.workPattern.end);
        d.carpool = {
          optedIn: true,
          role: k === 0 ? 'driver' : 'passenger',
          ...(k === 0 ? { seatsOffered: 3, plate: e.declared.plates![0]! } : {}),
          days: e.workPattern.weekdays,
          arrive: { from: hhmm(start - 20), to: hhmm(start) },
          depart: { from: hhmm(end), to: hhmm(end + 20) },
          pickUp: { kind: 'home' },
          updatedAt: '2026-11-20T18:00:00+01:00',
        } as NonNullable<(typeof d)['carpool']>;
        n++;
      });
    }
  }
  // The cast on the sign-in cards: people whose figures tell the demo's stories.
  const personas: Record<string, string> = {};
  if (p.cast) {
    const rec = new Map(records.map((x) => [x.employeeId, x]));
    const taken = new Set<string>();
    const take = (key: string, f: (e: Employee) => boolean, score: (e: Employee) => number) => {
      const best = employees.filter((e) => !taken.has(e.id) && rec.has(e.id) && f(e)).sort((a, b) => score(b) - score(a))[0];
      if (best) (personas[key] = best.id, taken.add(best.id));
    };
    const ratio = (e: Employee) => rec.get(e.id)!.ptCarRatio ?? 0;
    take('badPt', (e) => !!e.declared.plates && !e.workPattern.shiftId && e.contractPct >= 80, ratio);
    take('couldSwitch', (e) => !!e.declared.plates && !e.workPattern.shiftId && ratio(e) > 0 && ratio(e) < 1.3, (e) => rec.get(e.id)!.homeKm);
    take('earlyShift', (e) => e.workPattern.shiftId === 'early' && !!e.declared.plates, ratio);
    take('cyclist', (e) => (rec.get(e.id)!.modes.bike?.minutes ?? 99) <= 25, (e) => -(rec.get(e.id)!.modes.bike?.minutes ?? 99));
    const reduced = employees.find((e) => e.declared.reducedMobility && rec.has(e.id) && !taken.has(e.id));
    if (reduced) personas.reducedMobility = reduced.id;
    const driver = declared.find((d) => d.carpool?.role === 'driver');
    if (driver) personas.carpool = driver.employeeId;
  }
  const where = p.sites.map((s) => `${s.commune} (${s.name})`).join(', ');
  return {
    employees: { ...header(`Invented names; homes sampled on BFS commuter hectares (2020) toward ${where}; addresses invented until data/demo/staff.ts moves them to real ones.`), companyId: p.id, employees, personas: personas as EmployeesFile['personas'] },
    commutes: { ...header('Straight-line model of synth.ts, not routing: data/demo/record.ts (DEMO_DIR) replaces it with Pareto figures.'), timetableYear: 2027, referenceDate: '2027-01-19', records },
    profiles: { ...header('Cars people declared and carpool opt-ins (data/demo/companies/make.ts).'), profiles: declared },
  };
}

// ---------------------------------------------------------------------------------------------
// fleet.json, seed.json
// ---------------------------------------------------------------------------------------------

function fleetFile(p: CompanyProfile, base: FleetFile, employees: Employee[]): FleetFile {
  const r = mulberry32(p.seed + 7);
  const tplCar = base.vehicles.find((v) => v.id === 'FV-01')!;
  const tplBike = base.vehicles.find((v) => v.id === 'FV-11')!;
  const counter = new Map<string, number>();
  const vehicles: FleetVehicle[] = p.modules.fleet
    ? p.vehicles.map((v, i) => {
        const park = p.carParks.find((cp) => cp.siteId === v.siteId && cp.pools.fleet) ?? p.carParks.find((cp) => cp.siteId === v.siteId)!;
        const k = (counter.get(park.id) ?? 0) + 1;
        counter.set(park.id, k);
        const bike = v.kind === 'ebike' || v.kind === 'cargoBike';
        const id = `FV-${pad(i + 1)}`;
        if (bike) return { ...clone(tplBike), id, name: v.name, kind: v.kind, categoryId: v.categoryId, siteId: v.siteId, carParkId: park.id, space: `rack ${k}`, rangeKm: v.rangeKm, odometerKm: 300 + Math.floor(r() * 4000), energyPct: 80 + Math.floor(r() * 20) } as FleetVehicle;
        const { features: _f, ...car } = clone(tplCar);
        return {
          ...car,
          features: ['winterTyres'],
          keys: { kind: 'keyBox', where: T('Boîte à clés à l’entrée', 'Key box at the entrance', 'Schlüsselbox beim Eingang', 'Cassetta delle chiavi all’ingresso'), box: String(k) },
          id,
          name: v.name,
          plate: `${p.sites.find((s) => s.id === v.siteId)!.canton} ${100 + Math.floor(r() * 899)} ${100 + Math.floor(r() * 899)}`,
          kind: v.kind,
          categoryId: v.categoryId,
          energy: v.energy ?? 'petrol',
          siteId: v.siteId,
          carParkId: park.id,
          poolId: `${park.id}-fleet`,
          space: `${park.id.slice(0, 1).toUpperCase()}${k}`,
          seats: v.seats,
          rangeKm: v.rangeKm,
          energyPct: 60 + Math.floor(r() * 40),
          odometerKm: 8000 + Math.floor(r() * 70000),
          mfkDue: `${2027 + Math.floor(r() * 3)}-${pad(1 + Math.floor(r() * 12))}-01`,
          serviceDue: { atKm: 90000 },
          internalPrice: { perKmChf: v.perKmChf, ...(v.kind === 'van' ? { perHourChf: 5 } : {}) },
          ...(v.departments ? { bookableBy: { field: 'department', op: 'in', value: v.departments } } : {}),
        } as FleetVehicle;
      })
    : [];
  const places: Place[] = p.places.map((x) => ({ id: `PL-${ascii(x.town)}-${ascii(x.name).slice(0, 18)}`, name: x.name, kind: x.kind, address: x.address, town: x.town, location: { lat: x.lat, lon: x.lon }, owner: 'company' }) as Place);
  if (p.sites.length > 1) for (const s of p.sites) places.push({ id: `PL-site-${s.id}`, name: `${p.name} ${s.name}`, kind: 'site', address: s.address, town: s.name, location: { lat: s.lat, lon: s.lon }, owner: 'company' } as Place);
  // Driving licences seen by the fleet manager (fleet companies): drivers of the field teams and the car owners.
  const seenBy = p.deskUsers.find((u) => u.role === 'fleetManager')?.id ?? 'desk-mobility';
  const licences: NonNullable<FleetFile['licences']> = {};
  if (p.modules.fleet) for (const e of employees) if (e.declared.plates || r() < 0.4) licences[e.id] = { categories: r() < 0.12 ? ['B', 'C1'] : ['B'], seenAt: '2026-01-06T10:00:00+01:00', seenBy } as never;
  return { ...header(`Fleet vehicles, customers and suppliers of ${p.name} (no history: the world engine writes the year).`), vehicles, places, blocks: [], bookings: [], damage: [], trips: [], claims: [], passes: {}, licences };
}

const emptySeed = (p: CompanyProfile): SeedFile => ({ ...header(`${p.name}: nothing yet; the world engine sets the company up through the API on 5 Jan 2026.`), requests: [], grants: [], rounds: [], bookings: [], releases: [], survey: [] });

// ---------------------------------------------------------------------------------------------

export function generateCompany(p: CompanyProfile): Record<string, unknown> {
  const base = JSON.parse(readFileSync(join(DEMO, 'company.json'), 'utf8')) as CompanyFile;
  const baseFleet = JSON.parse(readFileSync(join(DEMO, 'fleet.json'), 'utf8')) as FleetFile;
  const staff = makeStaff(p);
  return {
    'company.json': companyFile(p, base),
    'employees.json': staff.employees,
    'commutes.json': staff.commutes,
    'profiles.json': staff.profiles,
    'seed.json': emptySeed(p),
    'fleet.json': fleetFile(p, baseFleet, staff.employees.employees),
  };
}

function main(): void {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const check = process.argv.includes('--check');
  let diff = 0;
  for (const p of ids.length ? ids.map(profileOf) : PROFILES) {
    const dir = join(HERE, p.id, 'fixtures');
    for (const [name, data] of Object.entries(generateCompany(p))) {
      const path = join(dir, name);
      const text = serialize(name, data);
      if (existsSync(path)) {
        const head = readFileSync(path, 'utf8').slice(0, 200);
        if (/"source": ?"recorded"/.test(head)) {
          console.log(`${p.id}: kept (recorded) ${name}`);
          continue;
        }
      }
      if (check) {
        if (!existsSync(path) || readFileSync(path, 'utf8') !== text) (console.log(`${p.id}: differs ${name}`), diff++);
        continue;
      }
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      console.log(`${p.id}/${name}: ${(text.length / 1024).toFixed(0)} KB`);
    }
  }
  if (check && diff) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
