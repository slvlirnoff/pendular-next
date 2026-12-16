/**
 * World run gaps (13 Dec): what people and the desk do beyond the daily car days, so the year leaves
 * the same kinds of records as the demo's stories. Everything through the tool's own routes.
 *
 * People (`people`, 11:30 on working days):
 * - declare their vehicles the first time they ask for something with a car (the gate needs the plate);
 * - carpool: the colleagues open to it (the corridors of `profiles.json`) opt in during the spring, a
 *   driver asks for the carpool permit once a passenger is on the way and invites them, passengers
 *   confirm (or decline), now and then one stops riding;
 * - motorbike riders take day tickets; a few people move (the desk approves, the world follows the
 *   move) and some correct an address the HR file has wrong or without the house number; they answer
 *   the desk's asks; the commute survey once the desk opens it (most on the opening news and the
 *   reminders), the week check when the tool asks for it after a change (SV9).
 *
 * Desk (`desk`, 09:15): the commute survey campaign (set up and launched in October, the prize draw
 * after it closes; SV9), address changes and the address checks list (the register or an ask), damage
 * reports (a block for repair, then repaired), services of the pool vehicles, closures planned ahead,
 * medical permits after an e-mail with a certificate, calls logged with a call-back, HR's leavers.
 *
 * `quietFrom`: from that day the desk leaves new things open (the demo morning has work waiting).
 */
import { addDays } from '@pareto/parking/dates';
import { leversForMode, surveyCampaignOf, surveyStateOf, workCalendar, type IsoDate, type SurveyCampaign, type SurveyQuestion } from '@pareto/parking';
import type { SurveyView, WeekCheckView } from '@pareto/parking/contract';
import type { AddressChangeRequest, Employee, Grant, ParkingRequest} from '@pareto/parking/types';
import type { DamageReport, FleetVehicle, VehicleBlock } from '@pareto/parking/types';
import type { Tool } from '../api.js';
import { type Person, type World, weekdayOf } from '../model.js';
import { stream } from '../rng.js';
import { parkOf, presence } from './commuters.js';
import { parkFor, shape } from '../company.js';
import { CAST } from '../start.js';

type Counts = Record<string, number>;
const bumper = (out: Counts) => (k: string) => (out[k] = (out[k] ?? 0) + 1);
const L = (fr: string, en: string, de: string, it: string) => ({ fr, en, de, it });

/** How the person really comes each work day (the survey and the week check are corrected to it). */
export function trueWeek(seed: number, p: Person, rides: boolean, bikeMin: number): Record<string, { main: MainMode; second?: MainMode }> {
  const r = stream(seed, p.id, 'surveyAnswer', 'week');
  const week: Record<string, { main: MainMode; second?: MainMode }> = {};
  for (const d of ['mon', 'tue', 'wed', 'thu', 'fri'] as const) {
    if (!p.weekdays.includes(d)) week[d] = { main: 'off' };
    else if (r.chance(p.homeOffice)) week[d] = { main: 'telework' };
    else if (rides) week[d] = { main: 'carpool' };
    else if (p.habit.mode === 'car' || (p.car && r.chance(p.habit.carDaysPerWeek / 5))) week[d] = { main: 'carAlone' };
    else if (p.habit.mode === 'bike') week[d] = { main: bikeMin > 25 ? 'ebike' : 'bike' };
    else if (p.habit.mode === 'walk') week[d] = { main: 'walk' };
    else if (p.vehicles.some((v) => v.kind === 'motorbike') && r.chance(0.5)) week[d] = { main: 'motorbike' };
    else week[d] = p.commute?.parkRail && p.car && r.chance(0.3) ? { main: 'parkRail' } : { main: 'pt', ...(r.chance(0.15) ? { second: 'walk' as MainMode } : {}) };
  }
  return week;
}

/** The company questions a person sees for their week (car-day and PT-day questions). */
function questionsFor(qs: SurveyQuestion[], week: Record<string, { main: MainMode }>): SurveyQuestion[] {
  const modes = Object.values(week).map((w) => w.main);
  return qs.filter((q) => (q.ask === 'carDay' ? modes.some((m) => m === 'carAlone' || m === 'carpool' || m === 'parkRail') : q.ask === 'ptDay' ? modes.some((m) => m === 'pt' || m === 'parkRail') : true));
}

/** SV3: the person confirms their usual week as the tool pre-fills it (the car when a day is by car). */
export async function weekCheck(tool: Tool, id: string): Promise<string> {
  const v = await tool.call<WeekCheckView>('GET', '/api/me/week-check', id);
  if (v.status !== 200) return 'weekCheckFailed';
  const week = Object.fromEntries(Object.entries(v.body.prefill.week).map(([d, x]) => [d, { main: x!.main }]));
  const drives = Object.values(week).some((x) => x.main === 'carAlone' || x.main === 'carpool' || x.main === 'parkRail');
  const res = await tool.call('PUT', '/api/me/week-check', id, { week, ...(drives ? { car: { fuel: v.body.prefill.car?.fuel ?? 'petrol', occupants: v.body.prefill.car?.occupants ?? 1 } } : {}) });
  return res.status === 200 ? 'weekCheck' : 'weekCheckRefused';
}

/** Declare the vehicles the person has, once, before the first thing that needs a plate. */
export async function ensureVehicles(tool: Tool, p: Person): Promise<void> {
  if (!p.vehicles.length) return;
  const e = tool.db.get('employees', p.id) as Employee | undefined;
  if (!e || e.vehicles?.length) return;
  await tool.call('PUT', '/api/me/vehicles', p.id, { vehicles: p.vehicles });
}

/** A tiny valid PDF: the document a person scans or photographs. */
const PDF = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

/** Upload a document (the person, or the desk for them with `employeeId`); its file id, or undefined. */
export async function upload(tool: Tool, who: string, fileName: string, employeeId?: string): Promise<string | undefined> {
  const r = await tool.call<{ fileId?: string; id?: string }>('POST', '/api/files', who, { fileName, mimeType: 'application/pdf', dataBase64: PDF, ...(employeeId ? { employeeId } : {}) });
  return r.status === 200 ? (r.body.fileId ?? r.body.id) : undefined;
}

/** A proof as the form sends it: the file uploaded first. */
export async function proof(tool: Tool, who: string, kind: string, fileName: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const fileId = await upload(tool, who, fileName);
  return { kind, fileName, ...(fileId ? { fileId } : {}), ...extra };
}

const at = (d: IsoDate, hm: string) => `${d}T${hm}:00+01:00`;

interface Move {
  id: string;
  on: IsoDate;
  to: Person;
  effectiveOn?: IsoDate;
  changeId?: string;
}

/** Closures the desk plans (created two weeks ahead, applied; the last one a draft on 8 Dec). */
const CLOSURES = [
  { carParkId: 'lhq-garage', spaces: 40, from: '2026-04-21', to: '2026-04-22', reason: L('Nettoyage annuel du garage, niveau -2', 'Yearly garage cleaning, level -2', 'Jährliche Garagenreinigung, Ebene -2', 'Pulizia annuale del garage, livello -2') },
  { carParkId: 'renens-lot', spaces: 12, from: '2026-08-17', to: '2026-08-21', reason: L('Marquage au sol, rangées A et B', 'Line marking, rows A and B', 'Bodenmarkierung, Reihen A und B', 'Segnaletica orizzontale, file A e B') },
  { carParkId: 'lhq-garage', spaces: 25, from: '2026-10-02', to: '2026-10-02', reason: L('Journée portes ouvertes : places pour les exposants', 'Open day: spaces for exhibitors', 'Tag der offenen Tür: Plätze für Aussteller', 'Porte aperte: posti per gli espositori') },
  { carParkId: 'lhq-garage', spaces: 30, from: '2026-11-10', to: '2026-11-11', reason: L('Nettoyage d’automne, niveau -1', 'Autumn cleaning, level -1', 'Herbstreinigung, Ebene -1', 'Pulizia autunnale, livello -1') },
];
const DRAFT_CLOSURE = { carParkId: 'renens-lot', spaces: 12, from: '2026-12-14', to: '2026-12-18', reason: L('Réfection du revêtement, rangée C', 'Resurfacing of row C', 'Belagserneuerung, Reihe C', 'Rifacimento della pavimentazione, fila C'), createdOn: '2026-12-08' };

const CALLS: { summary: string; followUp?: boolean }[] = [
  { summary: 'Demande comment libérer sa place pour toute la semaine de vacances.' },
  { summary: 'Question sur le prix de l’autorisation 2027 et la déduction sur salaire.' },
  { summary: 'Ne trouve pas où annoncer sa nouvelle plaque, voiture de remplacement du garage.', followUp: true },
  { summary: 'Demande pourquoi sa demande de jour est en liste d’attente.' },
  { summary: 'Signale une voiture sans autorisation sur une place du garage.', followUp: true },
  { summary: 'Veut savoir si l’abonnement demi-tarif compte pour la subvention TP.' },
  { summary: 'Demande de rappel : changement de taux d’activité au 1er du mois, quelles conséquences.', followUp: true },
  { summary: 'Question sur le covoiturage : comment inviter un collègue.' },
  { summary: 'Barrière du garage bloquée ce matin, a dû attendre la réception.' },
];

/** Calls of a company without parking: pool vehicles (fleet) or business travel. */
const CALLS_FLEET: { summary: string; followUp?: boolean }[] = [
  { summary: 'Demande si le bus benne peut être gardé deux jours pour un chantier à Lucens.', followUp: true },
  { summary: 'Clé du Transit introuvable dans la boîte ce matin.', followUp: true },
  { summary: 'Question sur le permis C1 : qui peut conduire l’Iveco plateau.' },
  { summary: 'Signale un voyant moteur allumé sur le Ranger, réservation de demain à déplacer.', followUp: true },
  { summary: 'Demande comment annuler une réservation déjà commencée.' },
  { summary: 'Le Kangoo n’était pas chargé au retour de l’équipe précédente.' },
  { summary: 'Veut réserver un véhicule pour une formation à Lausanne, lequel convient.' },
];
const CALLS_TRAVEL: { summary: string; followUp?: boolean }[] = [
  { summary: 'Question sur le remboursement en première classe pour un trajet de plus de deux heures.' },
  { summary: 'Demande si le demi-tarif personnel compte pour le prix de référence.' },
  { summary: 'Note de frais refusée : ne comprend pas le motif, demande un rappel.', followUp: true },
  { summary: 'Veut savoir comment déclarer un trajet en voiture privée avec un collègue.' },
  { summary: 'Quittance perdue pour un billet Zurich, que faire.', followUp: true },
  { summary: 'Demande quand les notes de frais du mois sont versées.' },
];

/**
 * Contractors the facilities team books visitor spaces for (Cyprien 13 Dec: the visitor spaces were
 * hardly used). `days`: the weekdays they come every week, booked on the Monday before; `perDay`:
 * the chance of an ad hoc call-out on a working day, booked one to five days ahead; `months` limits
 * seasonal work; `vans` = spaces a visit takes.
 */
const CONTRACTORS: { company: string; who: string; site: 'lausanne-hq' | 'renens'; days?: string[]; perDay?: number; months?: number[]; vans?: number; nth?: number; arrival: string }[] = [
  { company: 'Net Plus Nettoyage SA', who: 'équipe nettoyage', site: 'lausanne-hq', days: ['mon', 'tue', 'wed', 'thu', 'fri'], vans: 2, arrival: '06:30' },
  { company: 'Net Plus Nettoyage SA', who: 'équipe nettoyage', site: 'renens', days: ['tue', 'thu'], arrival: '06:30' },
  { company: 'Lémanic IT Services Sàrl', who: 'technicien', site: 'lausanne-hq', days: ['tue', 'thu'], arrival: '08:30' },
  { company: 'Copy Léman Sàrl', who: 'technicien imprimantes', site: 'lausanne-hq', nth: 1, days: ['wed'], arrival: '09:00' },
  { company: 'Copy Léman Sàrl', who: 'technicien imprimantes', site: 'renens', nth: 1, days: ['thu'], arrival: '09:00' },
  { company: 'Ascenseurs Riviera SA', who: 'maintenance ascenseurs', site: 'lausanne-hq', nth: 2, days: ['mon'], arrival: '07:30' },
  { company: 'Jardins du Jorat Sàrl', who: 'jardiniers', site: 'renens', days: ['wed'], months: [4, 5, 6, 7, 8, 9, 10], arrival: '07:00' },
  { company: 'Jardins du Jorat Sàrl', who: 'jardiniers', site: 'lausanne-hq', days: ['fri'], months: [4, 5, 6, 7, 8, 9, 10], arrival: '07:00' },
  { company: 'Climatec Vaud SA', who: 'technicien ventilation', site: 'lausanne-hq', nth: 3, days: ['wed'], months: [1, 4, 7, 10], arrival: '08:00' },
  { company: 'Sanitaire Morand SA', who: 'plombier', site: 'lausanne-hq', perDay: 0.12, arrival: '08:00' },
  { company: 'Sanitaire Morand SA', who: 'plombier', site: 'renens', perDay: 0.04, arrival: '08:00' },
  { company: 'Électricité Bovay SA', who: 'électricien', site: 'lausanne-hq', perDay: 0.15, arrival: '07:30' },
  { company: 'Électricité Bovay SA', who: 'électricien', site: 'renens', perDay: 0.05, arrival: '07:30' },
  { company: 'Serrurerie du Flon', who: 'serrurier', site: 'lausanne-hq', perDay: 0.04, arrival: '10:00' },
];
/** Painters: a week at a time, twice a year at HQ, once at Renens. */
const PAINTERS = [
  { site: 'lausanne-hq', week: '2026-03-23', vans: 2 },
  { site: 'renens', week: '2026-07-13', vans: 1 },
  { site: 'lausanne-hq', week: '2026-08-10', vans: 2 },
];

const MAIN = ['carAlone', 'carpool', 'pt', 'parkRail', 'bike', 'ebike', 'walk', 'motorbike', 'telework', 'off'] as const;
type MainMode = (typeof MAIN)[number];

export class Life {
  private moves: Move[] = [];
  private medical = new Map<string, IsoDate>();
  private optIn = new Map<string, IsoDate>();
  private seenChange = new Map<string, IsoDate>();
  private seenDamage = new Map<string, IsoDate>();
  private services: { vehicleId: string; on: IsoDate }[] = [];
  private followUps = new Map<string, IsoDate>();
  private leaversTold = new Set<string>();
  /** The facilities team (Operations): who books the contractors at each site. */
  private facilities = new Map<string, string[]>();
  constructor(
    private readonly w: World,
    private readonly leave: Set<string> = new Set(),
    private readonly opts: { quietFrom?: IsoDate; from: IsoDate; to: IsoDate } = { from: '2026-01-05', to: '2026-12-08' },
  ) {
    const span = Math.max(1, Math.round((Date.parse(opts.to) - Date.parse(opts.from)) / 86_400_000));
    const people = [...w.people.values()].filter((p) => !CAST.has(p.id) && !leave.has(p.id) && !p.employment.to && !p.employment.from);
    const r = stream(w.seed, 'life', 'plan');
    // Moves: about one in a hundred a year, to a colleague's town (a home the geocoder knows).
    const n = Math.round((people.length * 1.2 * span) / 36_500);
    for (let i = 0; i < n * 3 && this.moves.length < n; i++) {
      const p = r.pick(people);
      const to = r.pick(people);
      if (this.moves.some((m) => m.id === p.id) || to.id === p.id || to.siteId !== p.siteId || to.home.town === p.home.town || !to.home.location || !to.commute) continue;
      const on = addDays(opts.from, r.int(Math.min(55, span - 1), Math.max(56, span - 25)));
      this.moves.push({ id: p.id, on, to });
    }
    // Medical permits: a few injuries a year among people who come by train or bike.
    const m = Math.round((people.length * 0.7 * span) / 36_500);
    for (let i = 0; i < m * 4 && this.medical.size < m; i++) {
      const p = r.pick(people);
      if (p.habit.mode === 'car' || this.medical.has(p.id)) continue;
      this.medical.set(p.id, addDays(opts.from, r.int(30, span - 3)));
    }
    // Facilities: two coordinators at HQ, one at Renens, from Operations, at work all year.
    // Other demo companies: one person per site, from Operations or, failing that, anyone on day hours.
    const teams: [string, number][] = shape.demoSa ? [['lausanne-hq', 2], ['renens', 1]] : shape.sites.map((id) => [id, 1]);
    for (const [site, n] of teams) {
      const day = people.filter((p) => p.siteId === site && !p.shift && p.contractPct >= 80);
      const ops = (day.some((p) => p.department === 'Operations') ? day.filter((p) => p.department === 'Operations') : day).sort((a, b) => a.id.localeCompare(b.id));
      const team: string[] = [];
      for (let i = 0; i < 50 && team.length < n && ops.length; i++) {
        const x = r.pick(ops);
        if (!team.includes(x.id)) team.push(x.id);
      }
      this.facilities.set(site, team);
    }
    // Carpool opt-ins: Sofia and Léo first, the others during the spring.
    for (const p of w.people.values()) {
      if (!p.carpool || !shape.parking) continue;
      // Sofia and Léo (the carpool persona pair) a fortnight before the others, so Sofia's invitation is Léo's first.
      this.optIn.set(p.id, p.id === 'E-0005' || p.id === 'E-0006' ? '2026-02-16' : addDays('2026-03-02', stream(w.seed, p.id, 'optIn').int(0, 115)));
    }
  }

  /** Pool vehicle services: each vehicle in spring and autumn, one working day, booked ten days ahead. */
  private planServices(tool: Tool): void {
    if (this.services.length) return;
    const cal = workCalendar(tool.service.config);
    (tool.db.all('fleetVehicles') as FleetVehicle[]).forEach((v, i) => {
      for (const base of ['2026-03-09', '2026-09-14']) {
        let d = addDays(base, i * 3);
        while (!cal.isWorkingDay(d)) d = addDays(d, 1);
        if (d > this.opts.from && d <= addDays(this.opts.to, 10)) this.services.push({ vehicleId: v.id, on: d });
      }
    });
  }

  private quiet(today: IsoDate) {
    return !!this.opts.quietFrom && today >= this.opts.quietFrom;
  }

  // -------------------------------------------------------------------------------------------
  // People, 11:30
  // -------------------------------------------------------------------------------------------

  async people(tool: Tool, today: IsoDate): Promise<Counts> {
    const out: Counts = {};
    const bump = bumper(out);
    const cal = workCalendar(tool.service.config);
    const next = cal.next(today);
    const year = Number(today.slice(0, 4));
    // SV9: the survey runs when the desk opened a campaign; news since yesterday nudge people to answer.
    const campaign = shape.survey ? surveyCampaignOf((tool.service.db.meta as { surveys?: SurveyCampaign[] }).surveys, year) : undefined;
    const surveyOn = surveyStateOf(campaign, today) === 'open';
    const surveyNews = new Map<string, 'open' | 'reminder'>();
    const weekNews = new Set<string>();
    const since = addDays(today, -1);
    for (const n of tool.db.all('notifications') as unknown as { employeeId: string; kind: string; at: string; action?: { kind: string } }[]) {
      if (n.kind !== 'survey' || n.at.slice(0, 10) < since) continue;
      if (n.action?.kind === 'weekCheck') weekNews.add(n.employeeId);
      else surveyNews.set(n.employeeId, n.at.slice(0, 10) > (campaign?.opensOn ?? '') ? 'reminder' : 'open');
    }
    const asks = (tool.db.all('addressAsks') as { id: string; employeeId: string; status: string; to?: string; createdAt: string }[]).filter((a) => a.status === 'open' && a.to !== 'hr');
    const askOf = new Map(asks.map((a) => [a.employeeId, a]));
    const pending = new Set((tool.db.all('addressChanges') as AddressChangeRequest[]).filter((a) => a.status === 'pending').map((a) => a.employeeId));
    const openReq = new Set((tool.db.all('requests') as ParkingRequest[]).filter((r) => ['submitted', 'needsCheck', 'waitlisted'].includes(r.status) && r.offerId.startsWith('yearly')).map((r) => r.employeeId));
    // The desk asked for a document in a request's messages: the person sends it there within days.
    const last = new Map<string, { from: string; kind: string; at: string; document?: string }>();
    for (const m of tool.db.all('messages') as { requestId: string; from: string; kind: string; at: string; document?: string }[]) if ((last.get(m.requestId)?.at ?? '') <= m.at) last.set(m.requestId, m);
    for (const [requestId, m] of last) {
      if (m.from !== 'desk' || m.kind !== 'askDocument' || m.at.slice(0, 10) >= today) continue;
      const req = tool.db.get('requests', requestId) as ParkingRequest | undefined;
      if (!req || this.leave.has(req.employeeId) || !stream(this.w.seed, requestId, today, 'doc').chance(0.5)) continue;
      const kind = m.document && m.document !== 'other' ? m.document : req.proofs[0]?.kind ?? 'other';
      const file = await proof(tool, req.employeeId, kind, `${kind}-${today}.pdf`, { documentDate: today });
      const res = await tool.call('POST', `/api/requests/${requestId}/messages`, req.employeeId, { kind: 'text', body: 'Voici le document, lisible cette fois.', attachments: [file] });
      bump(res.status === 200 ? 'documentSent' : 'documentFailed');
    }
    for (const p of this.w.people.values()) {
      if (this.leave.has(p.id)) continue;
      if ((p.employment.from && today < p.employment.from) || (p.employment.to && today > p.employment.to)) continue;
      const r = stream(this.w.seed, p.id, today, 'life');

      // The desk asked to check the address: answered within a few days.
      const ask = askOf.get(p.id);
      if (ask && ask.createdAt.slice(0, 10) < today && r.chance(0.35)) {
        const res = p.home.truthDiffers
          ? await tool.call('POST', '/api/me/address/correct', p.id, { address: p.home.street, postcode: p.home.postcode, town: p.home.town, note: 'Le numéro manquait.' })
          : await tool.call('POST', '/api/me/address/confirm', p.id);
        bump(res.status === 200 ? (p.home.truthDiffers ? 'askCorrected' : 'askConfirmed') : 'askFailed');
      }
      // Unasked: someone waiting for a permit notices the address on record lacks the number.
      else if (p.home.truthDiffers && openReq.has(p.id) && !pending.has(p.id) && r.chance(0.004)) {
        const res = await tool.call('POST', '/api/me/address/correct', p.id, { address: p.home.street, postcode: p.home.postcode, town: p.home.town, note: 'Mon adresse est incomplète dans le dossier RH.' });
        if (res.status === 200) p.home.truthDiffers = false;
        bump(res.status === 200 ? 'corrected' : 'correctFailed');
      }

      // Commute survey (SV9): most answer on the day of the opening news or a reminder, a trickle after.
      if (surveyOn && !this.answered(tool, p.id, year)) {
        const nudged = surveyNews.get(p.id);
        const pr = nudged === 'open' ? 0.12 : nudged === 'reminder' ? 0.07 : 0.008;
        if (stream(this.w.seed, p.id, today, 'survey').chance(pr)) bump(await this.survey(tool, p, today));
      }
      // Week check asked after a change (Today card): confirmed within days by most.
      else if (weekNews.has(p.id) && stream(this.w.seed, p.id, today, 'week').chance(0.35)) bump(await weekCheck(tool, p.id));

      // Motorbike riders: a day ticket for tomorrow when they will ride.
      if (p.vehicles.some((v) => v.kind === 'motorbike') && (p.habit.mode !== 'car' || !p.car)) {
        const dry = !stream(this.w.seed, 'weather', next).chance(['11', '12', '01', '02', '03'].includes(next.slice(5, 7)) ? 0.45 : 0.25);
        if (dry && presence(this.w, p, next, cal.isWorkingDay, true) === 'work' && stream(this.w.seed, p.id, next, 'moto').chance(0.55)) {
          await ensureVehicles(tool, p);
          const plate = p.vehicles.find((v) => v.kind === 'motorbike')!.plate;
          const res = await tool.call('POST', '/api/me/requests', p.id, { offerId: 'motorbike-day', dates: [next], plate });
          bump(res.status === 200 ? 'motorbike' : 'motorbikeRefused');
        }
      }
    }

    // Moves: announced three to five weeks ahead; the world follows on the day.
    for (const m of this.moves) {
      const p = this.w.people.get(m.id)!;
      if (m.on === today || (m.on < today && !m.changeId && !m.effectiveOn)) {
        const eff = addDays(today, stream(this.w.seed, m.id, 'move').int(21, 35));
        const res = await tool.call<AddressChangeRequest>('POST', '/api/me/address', m.id, { address: m.to.home.street, postcode: m.to.home.postcode, town: m.to.home.town, effectiveOn: eff });
        m.effectiveOn = eff;
        if (res.status === 200) m.changeId = res.body.id;
        bump(res.status === 200 ? 'moveAnnounced' : 'moveFailed');
      }
      if (m.effectiveOn === today) {
        p.home = { ...m.to.home, hr: p.home.hr, truthDiffers: false };
        p.commute = m.to.commute;
        // Further out with a car: they now drive (and may ask for a permit, late).
        if (p.car && m.to.habit.mode === 'car') p.habit = { ...m.to.habit };
        p.movedOn = today;
        bump('moved');
      }
    }

    Object.assign(out, await this.carpool(tool, today, next));
    return out;
  }

  /** The person answered this year's survey (a week check alone does not count). */
  private answered(tool: Tool, id: string, year: number): boolean {
    const a = tool.db.get('survey', `${id}@${year}`) as { via?: string } | undefined;
    return !!a && a.via !== 'weekCheck';
  }

  /**
   * The commute survey as a person fills it (SV2): the pre-filled week corrected to how they really
   * come, the car on a car day, the winter for cyclists, would-change on the levers that fit, opt-ins
   * when they say yes, the measures they know, the views most give, the company questions.
   */
  private async survey(tool: Tool, p: Person, today: IsoDate): Promise<string> {
    const r = stream(this.w.seed, p.id, 'surveyAnswer');
    const view = await tool.call<SurveyView>('GET', '/api/me/survey', p.id);
    if (view.status !== 200 || view.body.state !== 'open') return 'surveyFailed';
    const v = view.body;
    const grants = (tool.db.all('grants') as Grant[]).filter((g) => g.employeeId === p.id && g.from <= today && (g.endedOn ?? g.to) >= today);
    const permit = grants.some((g) => g.kind === 'permit' || (g.kind === 'carpoolPermit' && g.crewRole !== 'passenger'));
    const rides = grants.some((g) => g.kind === 'carpoolPermit');
    const refused = (tool.db.all('requests') as ParkingRequest[]).some((x) => x.employeeId === p.id && x.offerId.startsWith('yearly') && (x.status === 'refused' || x.status === 'waitlisted'));
    const bikeMin = Math.min(p.commute?.modes.bike?.minutes ?? 99, p.commute?.modes.ebike?.minutes ?? 99);
    const week = trueWeek(this.w.seed, p, rides, bikeMin);
    const drives = Object.values(week).some((x) => x.main === 'carAlone' || x.main === 'carpool' || x.main === 'parkRail');
    const hard = p.habit.mode === 'car' && (p.commute?.ptCarRatio ?? 3) >= 1.6;
    const willingness = v.alternatives.flatMap((a) =>
      leversForMode(a.mode, v.levers).flatMap((l) => {
        if (r.chance(0.1)) return [];
        const x = r.next();
        const answer = hard ? (x < 0.08 ? 'yes' : x < 0.3 ? 'maybe' : 'no') : x < 0.25 ? 'yes' : x < 0.6 ? 'maybe' : 'no';
        return [{ alternative: a.mode, lever: l.id, answer }];
      }),
    );
    const yesTo = new Set(willingness.filter((w) => w.answer === 'yes').map((w) => w.lever));
    const contact = v.contacts.filter((c) => (c === 'carpool' ? yesTo.has('carpoolPartner') : yesTo.has(c)) && r.chance(0.45));
    const holds = new Set<string>(grants.map((g) => (g.kind === 'subsidy' ? (g.offerId.includes('bike') ? 'bikeSubsidy' : 'ptSubsidy') : g.kind === 'carpoolPermit' ? 'carpool' : g.kind)));
    const known = v.measures.filter((m) => holds.has(m.id) || r.chance(m.id === 'release' && permit ? 0.8 : 0.4)).map((m) => m.id);
    const company: Record<string, number[] | number | string> = {};
    for (const q of questionsFor(v.questions, week)) {
      if (r.chance(0.12)) continue;
      if (q.kind === 'text') {
        if (r.chance(0.2)) company[q.id] = r.pick(['Plus de places vélo couvertes.', 'Un bus plus tôt le matin.', 'Rien à ajouter.', 'Des bornes de recharge en plus.']);
      } else if (q.kind === 'scale') company[q.id] = r.int(1, 5);
      else if (q.kind === 'many') company[q.id] = (q.choices ?? []).map((_, i) => i).filter(() => r.chance(0.35));
      else company[q.id] = [r.int(0, Math.max(0, (q.choices?.length ?? 1) - 1))];
    }
    const car = p.vehicles.find((x) => x.kind !== 'motorbike');
    const pre = v.prefill.car?.fuel;
    const body = {
      week,
      ...(drives ? { car: { fuel: pre ?? (car?.kind === 'ev' ? 'electric' : car?.kind === 'phev' ? 'hybrid' : r.chance(0.7) ? 'petrol' : 'diesel'), occupants: rides ? 2 : 1 } } : {}),
      ...(p.habit.mode === 'bike' && r.chance(0.45) ? { winter: { mode: p.car && r.chance(0.3) ? 'carAlone' : 'pt', months: r.int(2, 4) } } : {}),
      ...(r.chance(0.85) ? { satisfaction: permit ? r.int(4, 5) : refused ? r.int(1, 2) : p.habit.mode === 'car' ? r.int(2, 3) : r.int(3, 5) } : {}),
      willingness,
      ...(r.chance(0.4) ? { mainBarrier: { choice: r.pick(hard ? ['time', 'schedule', 'children'] : ['cost', 'comfort', 'schedule', 'weather', 'safety']), ...(r.chance(0.1) ? { text: r.pick(['Les horaires de train ne collent pas avec mes enfants.', 'Trop de changements le matin.', 'La piste cyclable n’est pas sûre.']) } : {}) } } : {}),
      known,
      contact,
      ...(Object.keys(company).length ? { company } : {}),
    };
    const res = await tool.call('PUT', '/api/me/survey', p.id, body);
    return res.status === 200 ? 'survey' : 'surveyRefused';
  }

  /** Carpool: opt in, a driver asks and invites, passengers answer, now and then one stops. */
  private async carpool(tool: Tool, today: IsoDate, next: IsoDate): Promise<Counts> {
    const out: Counts = {};
    const bump = bumper(out);
    for (const [id, on] of this.optIn) {
      const p = this.w.people.get(id)!;
      if (this.leave.has(id) || on > today) continue;
      const e = tool.db.get('employees', id) as Employee | undefined;
      if (!e) continue;
      const drives = p.carpool!.role === 'driver' || (p.carpool!.role === 'either' && p.habit.mode === 'car' && !!p.car);
      if (!e.carpool?.optedIn) {
        if (drives) await ensureVehicles(tool, p);
        const plate = p.vehicles.find((v) => v.kind !== 'motorbike')?.plate;
        const res = await tool.call('PUT', '/api/me/carpool/profile', id, { ...p.carpool, role: drives ? 'driver' : p.carpool!.role === 'either' ? 'passenger' : p.carpool!.role, ...(drives && plate ? { plate } : {}) });
        bump(res.status === 200 ? 'optIn' : 'optInFailed');
        continue;
      }
      const r = stream(this.w.seed, id, today, 'carpool');
      if (drives) {
        const crew = await tool.call<{ passengers?: { state: string }[] } | null>('GET', '/api/me/carpool/crew', id);
        const has = crew.status === 200 && crew.body;
        if (has && !r.chance(0.05)) continue;
        if (!has && !r.chance(0.3)) continue;
        const matches = await tool.call<{ matchId: string; role: string; state?: string; fit: string }[]>('GET', '/api/me/carpool/matches', id);
        const free = (matches.body ?? []).filter((m) => m.role === 'passenger' && !m.state).sort((a, b) => (a.fit === 'good' ? 0 : 1) - (b.fit === 'good' ? 0 : 1));
        if (!free.length) continue;
        if (!has) {
          const req = await tool.call('POST', '/api/me/requests', id, { offerId: 'carpool', carParkId: parkOf(p), period: { from: next, to: `${today.slice(0, 4)}-12-31` }, acknowledgedGivesUp: true });
          bump(req.status === 200 ? 'carpoolAsked' : 'carpoolAskFailed');
          if (req.status !== 200) continue;
        }
        const inv = await tool.call('POST', '/api/me/carpool/crew/invite', id, { matchId: free[0]!.matchId });
        bump(inv.status === 200 ? 'invited' : 'inviteFailed');
      } else {
        const invs = await tool.call<{ requestId: string; status: string; from?: { employeeId?: string } }[]>('GET', '/api/me/carpool-invitations', id);
        for (const inv of (invs.body ?? []).filter((x) => x.status === 'pending')) {
          if (!r.chance(0.45)) continue;
          // The persona pair (Sofia drives Léo) always says yes; others now and then decline.
          const pair = id === 'E-0006' && (inv as { from?: { employeeId?: string } }).from?.employeeId === 'E-0005';
          const yes = pair || stream(this.w.seed, id, inv.requestId, 'answer').chance(0.85);
          const res = yes ? await tool.call('POST', `/api/me/requests/${inv.requestId}/confirm-carpool`, id, { from: next }) : await tool.call('POST', `/api/me/requests/${inv.requestId}/decline-carpool`, id);
          bump(res.status === 200 ? (yes ? 'confirmed' : 'declined') : 'answerFailed');
        }
        // Riding: about one in four stops within a year (moved, new hours).
        const riding = (tool.db.all('grants') as Grant[]).some((g) => g.employeeId === id && g.kind === 'carpoolPermit' && g.crewRole === 'passenger' && g.from <= today && !g.endedOn && g.to >= today);
        if (riding && r.chance(0.0012)) {
          const res = await tool.call('POST', '/api/me/carpool/crew/leave', id, { lastDay: addDays(today, 7) });
          bump(res.status === 200 ? 'leftCrew' : 'leaveFailed');
        }
      }
    }
    return out;
  }

  /** The facilities team's coordinators, by site (for the report and the persona cards). */
  get facilityTeam(): Map<string, string[]> {
    return this.facilities;
  }

  /**
   * 09:45: the facilities team books visitor spaces for contractors: the regular ones each Monday
   * for the week after, call-outs a few days ahead; HR books job interviews.
   */
  async contractors(tool: Tool, today: IsoDate): Promise<Counts> {
    const out: Counts = {};
    if (!shape.parking) return out;
    const bump = bumper(out);
    const cal = workCalendar(tool.service.config);
    const plateOf = (company: string, k: number) => `VD ${100_000 + (stream(this.w.seed, company, 'plate', k).int(0, 899_999))}`.replace(/(\d{3})(\d{3})$/, '$1 $2');
    const book = async (site: string, dates: IsoDate[], visitor: string, plate: string, arrival: string, kind: string) => {
      const team = (this.facilities.get(site) ?? []).filter((id) => !this.leave.has(id));
      const host = team.find((id) => presence(this.w, this.w.people.get(id)!, today, cal.isWorkingDay, true) === 'work') ?? team[0];
      const days = dates.filter((d) => cal.isWorkingDay(d));
      if (!host || !days.length) return;
      const res = await tool.call('POST', '/api/me/bookings', host, { carParkId: parkFor(site), dates: days, visitor, plate, arrival });
      bump(res.status === 200 ? kind : `${kind}Refused`);
    };
    // Mondays: next week's regular visits.
    if (weekdayOf(today) === 'mon') {
      const week = Array.from({ length: 5 }, (_, i) => addDays(today, 7 + i));
      for (const c of shape.demoSa ? CONTRACTORS.filter((x) => x.days) : []) {
        const dates = week.filter((d) => c.days!.includes(weekdayOf(d)) && (!c.months || c.months.includes(Number(d.slice(5, 7)))) && (!c.nth || Math.ceil(Number(d.slice(8, 10)) / 7) === c.nth));
        if (!dates.length) continue;
        for (let k = 0; k < (c.vans ?? 1); k++) await book(c.site, dates, `${c.company}, ${c.who}${(c.vans ?? 1) > 1 ? ` ${k + 1}` : ''}`, plateOf(c.company, k), c.arrival, 'contractor');
      }
      for (const p of shape.demoSa ? PAINTERS : []) {
        if (p.week !== addDays(today, 14)) continue;
        for (let k = 0; k < p.vans; k++) await book(p.site, Array.from({ length: 5 }, (_, i) => addDays(p.week, i)), `Peinture Chevalley Frères, peintres${p.vans > 1 ? ` ${k + 1}` : ''}`, plateOf('Peinture Chevalley', k), '07:00', 'painters');
      }
    }
    // Call-outs.
    for (const c of shape.demoSa ? CONTRACTORS.filter((x) => x.perDay) : []) {
      const r = stream(this.w.seed, c.company, c.site, today, 'callout');
      if (r.chance(c.perDay!)) await book(c.site, [cal.add(today, r.int(1, 5))], `${c.company}, ${c.who}`, plateOf(c.company, r.int(0, 2)), c.arrival, 'callout');
    }
    // HR: job interviews, two to four a week at HQ, one a week at Renens.
    const r = stream(this.w.seed, 'interviews', today);
    const interviews: [string, number][] = shape.demoSa ? [['lausanne-hq', 0.6], ['renens', 0.2]] : shape.sites.map((id) => [id, id === shape.mainSite ? 0.3 : 0.1]);
    for (const [site, pr] of interviews) {
      if (!r.chance(pr)) continue;
      const hr = [...this.w.people.values()].filter((p) => p.department === 'HR' && p.siteId === site && !this.leave.has(p.id) && presence(this.w, p, today, cal.isWorkingDay, true) === 'work');
      const host = hr.length ? r.pick(hr) : undefined;
      if (!host) continue;
      const res = await tool.call('POST', '/api/me/bookings', host.id, { carParkId: parkFor(site), dates: [cal.add(today, r.int(2, 6))], visitor: `${r.pick(['Laura', 'Kevin', 'Sarah', 'Yannick', 'Mélanie', 'Luca', 'Aline', 'David'])} ${r.pick(['Rochat', 'Pasche', 'Cuendet', 'Berset', 'Mettraux', 'Golay', 'Aubert', 'Ducret'])} (entretien)`, plate: plateOf('candidate', r.int(0, 999)), arrival: r.pick(['09:00', '10:30', '14:00', '15:30']) });
      bump(res.status === 200 ? 'interview' : 'interviewRefused');
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Desk, 09:15
  // -------------------------------------------------------------------------------------------

  /**
   * The desk runs the yearly commute survey (SV4): on the first working day from 19 October it takes the
   * proposed campaign (4 weeks in November, reminders), adds Demo SA's prize draw and two company
   * questions, launches it and asks for the usual week before permits and PT subsidies; after the
   * close it draws the winners.
   */
  private async surveyDesk(tool: Tool, today: IsoDate): Promise<Counts> {
    const out: Counts = {};
    const bump = bumper(out);
    const year = Number(today.slice(0, 4));
    const list = (tool.service.db.meta as { surveys?: SurveyCampaign[] }).surveys;
    const c = surveyCampaignOf(list, year);
    if (!c && today >= `${year}-10-19` && today <= `${year}-11-15`) {
      const v = await tool.call<{ draft: SurveyCampaign; bank: (Omit<SurveyQuestion, 'id'> & { bankId: string })[]; offers: { offerId: string; type: string }[] }>('GET', '/api/surveys', 'desk-mobility');
      if (v.status !== 200) return { surveyDeskFailed: 1 };
      const bank = (id: string, ask: SurveyQuestion['ask'] = 'all'): SurveyQuestion | null => {
        const b = v.body.bank.find((x) => x.bankId === id);
        return b ? { ...b, id: `q-${id}`, ask } : null;
      };
      const questions = shape.demoSa
        ? [
            { id: 'q-renens-shuttle', text: L('Prendriez-vous une navette depuis la gare de Renens ?', 'Would you take a shuttle from Renens station?', 'Würden Sie einen Shuttle ab Bahnhof Renens nehmen?', 'Prenderebbe una navetta dalla stazione di Renens?'), kind: 'one' as const, choices: [L('Oui', 'Yes', 'Ja', 'Sì'), L('Peut-être', 'Maybe', 'Vielleicht', 'Forse'), L('Non', 'No', 'Nein', 'No')], ask: { siteId: 'renens' } },
            bank('workTrips'),
            bank('other'),
          ]
        : [bank('bikeParking'), bank('other')];
      const body = {
        opensOn: v.body.draft.opensOn,
        closesOn: shape.demoSa ? `${year}-12-18` : v.body.draft.closesOn,
        reminders: { afterDays: [14], beforeCloseDays: 3 },
        reward: shape.demoSa ? { kind: 'draw', prize: L('Bon CFF de CHF 50', 'CHF 50 SBB voucher', 'SBB-Gutschein CHF 50', 'Buono FFS di CHF 50'), winners: 5 } : { kind: 'none' },
        questions: questions.filter(Boolean),
        measures: shape.demoSa ? ['guaranteedRideHome', 'bikeParking', 'flexibleStart'] : ['flexibleStart'],
        targetPct: 60,
      };
      const put = await tool.call('PUT', `/api/surveys/${year}`, 'desk-mobility', body);
      bump(put.status === 200 ? 'surveySetUp' : 'surveySetUpFailed');
      if (put.status !== 200) return out;
      const launch = await tool.call('POST', `/api/surveys/${year}/launch`, 'desk-mobility');
      bump(launch.status === 200 ? 'surveyLaunched' : 'surveyLaunchFailed');
      // Q2: the usual week before a permit or a PT subsidy.
      const required = v.body.offers.filter((o) => ['yearlyPermit', 'ptSubsidy'].includes(o.type)).map((o) => o.offerId);
      if (shape.parking && required.length) {
        const req = await tool.call('PUT', '/api/surveys/required', 'desk-mobility', { offerIds: required });
        bump(req.status === 200 ? 'surveyRequired' : 'surveyRequiredFailed');
      }
    } else if (c && c.reward.kind === 'draw' && !c.draw && surveyStateOf(c, today) === 'closed') {
      const res = await tool.call('POST', `/api/surveys/${year}/draw`, 'desk-mobility');
      bump(res.status === 200 ? 'surveyDraw' : 'surveyDrawFailed');
    }
    return out;
  }

  async desk(tool: Tool, today: IsoDate): Promise<Counts> {
    const out: Counts = {};
    const bump = bumper(out);
    const cal = workCalendar(tool.service.config);
    const quiet = this.quiet(today);
    const r = stream(this.w.seed, 'deskLife', today);

    // SV9: the commute survey campaign, set up and launched mid-October, the prize draw after it closes.
    if (shape.survey) Object.assign(out, await this.surveyDesk(tool, today));

    // Address changes (moves, corrections): a day or two, then approved with the pin.
    for (const a of (tool.db.all('addressChanges') as AddressChangeRequest[]).filter((x) => x.status === 'pending')) {
      const first = this.seenChange.get(a.id) ?? (this.seenChange.set(a.id, today), today);
      if (this.leave.has(a.employeeId) || (quiet && first >= this.opts.quietFrom!) || first === today || !stream(this.w.seed, a.id, today).chance(0.6)) continue;
      const p = this.w.people.get(a.employeeId);
      const move = this.moves.find((m) => m.changeId === a.id);
      const location = a.requested.location ?? move?.to.home.location ?? p?.home.location;
      const res = await tool.call('POST', `/api/desk/address-changes/${a.id}/decide`, 'desk-mobility', { approve: true, ...(location && !a.requested.location ? { location } : {}) });
      bump(res.status === 200 ? `${a.kind ?? 'move'}Approved` : 'addressDecideFailed');
    }

    // The address checks list (Mon and Thu): the register for most, an ask to the person for the rest.
    if (!quiet && ['mon', 'thu'].includes(weekdayOf(today))) {
      const list = await tool.call<{ employeeId: string; stated?: unknown; ask?: unknown; hrAsk?: unknown }[]>('GET', '/api/desk/address-checks', 'desk-mobility');
      let n = 0;
      for (const it of list.body ?? []) {
        if (n >= 12 || it.stated || it.ask || this.leave.has(it.employeeId)) continue;
        const p = this.w.people.get(it.employeeId);
        if (!p) continue;
        n++;
        if (p.home.location && !p.home.truthDiffers && r.chance(0.6)) {
          const res = await tool.call('POST', `/api/desk/people/${p.id}/address/correct`, 'desk-mobility', { address: p.home.street, postcode: p.home.postcode, town: p.home.town, location: p.home.location });
          bump(res.status === 200 ? 'addressFromRegister' : 'addressFixFailed');
        } else {
          const res = await tool.call('POST', '/api/desk/address-asks', 'desk-mobility', { employeeIds: [p.id], text: 'Merci de vérifier votre adresse : il manque le numéro ou elle n’a pas été trouvée sur la carte.' });
          bump(res.status === 200 ? 'addressAsked' : 'askFailed');
        }
      }
    }

    // Damage: a car that should not be driven is blocked at once; minor damage noted or repaired
    // within days; a repair block ends, then the report is closed.
    for (const d of tool.db.all('damageReports') as DamageReport[]) {
      if (d.status !== 'open') continue;
      const first = this.seenDamage.get(d.id) ?? (this.seenDamage.set(d.id, today), today);
      if (quiet && first >= this.opts.quietFrom!) continue;
      const s = stream(this.w.seed, d.id, 'damage');
      if (d.blockId) {
        const b = tool.db.get('vehicleBlocks', d.blockId) as VehicleBlock | undefined;
        if (b && b.to && Date.parse(b.to) <= Date.parse(tool.now)) {
          const res = await tool.call('POST', `/api/fleet/damage/${d.id}/decide`, 'desk-fleet', { action: 'repaired', note: 'Réparé au garage.' });
          bump(res.status === 200 ? 'damageRepaired' : 'damageDecideFailed');
        }
        continue;
      }
      if (d.severity !== 'blocks' && first === today) continue;
      if (d.severity === 'blocks' || s.chance(0.35)) {
        const from = d.severity === 'blocks' ? tool.now : at(cal.add(today, s.int(2, 6)), '07:30');
        const to = at(cal.add(from.slice(0, 10), d.severity === 'blocks' ? s.int(3, 7) : s.int(0, 1)), '17:00');
        const res = await tool.call('POST', `/api/fleet/damage/${d.id}/decide`, 'desk-fleet', { action: 'block', block: { from, to, reason: 'damage', note: 'Garage partenaire', apply: true } });
        bump(res.status === 200 ? 'damageBlocked' : 'damageDecideFailed');
      } else {
        const res = await tool.call('POST', `/api/fleet/damage/${d.id}/decide`, 'desk-fleet', { action: 'noted', note: 'Dégât mineur, à voir au prochain service.' });
        bump(res.status === 200 ? 'damageNoted' : 'damageDecideFailed');
      }
    }

    // Services of the pool vehicles, entered ten days ahead.
    this.planServices(tool);
    for (const s of this.services) {
      if (s.on <= today || s.on > cal.add(today, 8)) continue;
      if ((tool.db.all('vehicleBlocks') as VehicleBlock[]).some((b) => b.vehicleId === s.vehicleId && b.from.startsWith(s.on))) continue;
      const res = await tool.call('POST', '/api/fleet/blocks', 'desk-fleet', { vehicleId: s.vehicleId, from: at(s.on, '07:30'), to: at(s.on, '17:00'), reason: 'service', note: 'Service annuel', apply: true });
      bump(res.status === 200 ? 'service' : 'serviceFailed');
    }

    // Closures, applied two weeks ahead; the December one is still a draft on the demo morning.
    for (const c of shape.demoSa ? CLOSURES : []) {
      if (addDays(c.from, -14) > today || c.from <= today) continue;
      if ((tool.db.all('closures') as { from: string; carParkId: string }[]).some((x) => x.from === c.from && x.carParkId === c.carParkId)) continue;
      const res = await tool.call('POST', '/api/closures', 'desk-mobility', { ...c, apply: true });
      bump(res.status === 200 ? 'closure' : 'closureFailed');
    }
    if (shape.demoSa && today === DRAFT_CLOSURE.createdOn) {
      const { createdOn: _c, ...c } = DRAFT_CLOSURE;
      const res = await tool.call('POST', '/api/closures', 'desk-mobility', { ...c, apply: false });
      bump(res.status === 200 ? 'closureDraft' : 'closureFailed');
    }

    // Medical: an e-mail with a certificate; the desk logs it and asks for the permit on their behalf.
    for (const [id, on] of this.medical) {
      if (!shape.parking) break;
      if (on !== today || this.leave.has(id)) continue;
      const p = this.w.people.get(id)!;
      const s = stream(this.w.seed, id, 'medical');
      const from = cal.next(today);
      const to = addDays(from, 7 * s.int(3, 8));
      const contact = await tool.call<{ id: string }>('POST', '/api/desk/contacts', 'desk-mobility', {
        employeeId: id,
        channel: 'email',
        summary: s.pick(['Opération du genou, ne peut pas prendre le train pendant quelques semaines. Certificat médical joint.', 'Fracture du poignet, ne peut pas faire le trajet à vélo ni porter de sac. Certificat joint.', 'Entorse grave à la cheville, déplacements en transports publics impossibles. Certificat médical joint.']),
        files: [{ kind: 'medicalCertificate', fileName: 'certificat_medical.pdf', documentDate: today, coversPeriod: { from, to }, ...(await (async () => { const f = await upload(tool, 'desk-mobility', 'certificat_medical.pdf', id); return f ? { fileId: f } : {}; })()) }],
      });
      bump(contact.status === 200 ? 'contact' : 'contactFailed');
      if (contact.status !== 200) continue;
      if (p.vehicles.length === 0) p.vehicles.push({ plate: `VD ${200_000 + s.int(0, 699_999)}`.replace(/(\d{3})(\d{3})$/, '$1 $2'), kind: 'car' });
      await ensureVehicles(tool, p);
      const res = await tool.call('POST', `/api/desk/people/${id}/requests`, 'desk-mobility', { offerId: 'temporary-medical', period: { from, to }, carParkId: parkOf(p), contactId: contact.body.id });
      bump(res.status === 200 ? 'medicalAsked' : 'medicalFailed');
    }

    // Calls and e-mails logged, some with a call-back; call-backs done on their day.
    if (cal.isWorkingDay(today) && r.chance(0.45)) {
      const people = [...this.w.people.values()].filter((p) => !this.leave.has(p.id) && presence(this.w, p, today, cal.isWorkingDay, true) !== 'off');
      const p = r.pick(people);
      const c = r.pick(shape.parking ? CALLS : shape.fleet ? CALLS_FLEET : CALLS_TRAVEL);
      const res = await tool.call<{ id: string }>('POST', '/api/desk/contacts', 'desk-mobility', { employeeId: p.id, channel: r.chance(0.6) ? 'phone' : r.pick(['email', 'teams', 'desk']), summary: c.summary, ...(c.followUp ? { followUpOn: cal.add(today, r.int(1, 3)) } : {}) });
      bump(res.status === 200 ? 'contact' : 'contactFailed');
      if (res.status === 200 && c.followUp) this.followUps.set(res.body.id, cal.add(today, r.int(1, 3)));
    }
    for (const [id, on] of this.followUps) {
      if (on > today || quiet) continue;
      const res = await tool.call('PUT', `/api/desk/contacts/${id}`, 'desk-mobility', { done: true, note: 'Rappelé, c’est réglé.' });
      bump(res.status === 200 ? 'callBack' : 'callBackFailed');
      this.followUps.delete(id);
    }

    // HR records leavers two to four weeks before their last day.
    for (const p of this.w.people.values()) {
      if (!p.employment.to || this.leaversTold.has(p.id) || CAST.has(p.id)) continue;
      const tell = addDays(p.employment.to, -stream(this.w.seed, p.id, 'leaver').int(14, 28));
      if (tell > today || p.employment.to < today) continue;
      this.leaversTold.add(p.id);
      const e = tool.db.get('employees', p.id) as Employee | undefined;
      if (!e || e.employment?.to) continue;
      const res = await tool.call('POST', `/api/employees/${p.id}/leave`, 'desk-hr', { lastDay: p.employment.to });
      bump(res.status === 200 ? 'leaver' : 'leaverFailed');
    }
    return out;
  }
}
