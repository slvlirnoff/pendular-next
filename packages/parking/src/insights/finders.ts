/**
 * Finders (spec, "Commute insights", Finders): each is a Condition of the same rule type as tier
 * and eligibility rules, so the desk can save it as one. The count and list come from testing
 * the condition on each person.
 */
import type { FinderResult } from '../contract/dto.js';
import type { CompanyConfig, Condition, EmployeeId, FinderId, Localized, Rule } from '../types.js';
import { DEFAULT_INSIGHTS_OPTIONS, type InsightsOptions } from './options.js';
import { valueOf, type Context, type Person } from './people.js';

export const FINDER_IDS: FinderId[] = ['badPt', 'couldSwitch', 'bikePotential', 'parkRail', 'shiftGap', 'carpoolPotential'];

const L = (en: string, fr: string, de: string, it: string): Localized => ({ en, fr, de, it });

export const FINDER_NAMES: Record<FinderId, Localized> = {
  badPt: L('Bad PT', 'TP insuffisants', 'Schlechter ÖV', 'TP insufficienti'),
  couldSwitch: L('Could switch to PT', 'Pourrait passer aux TP', 'Könnte auf den ÖV umsteigen', 'Potrebbe passare ai TP'),
  bikePotential: L('Bike potential', 'Potentiel vélo', 'Velopotenzial', 'Potenziale bici'),
  parkRail: L('Park and Rail', 'P+Rail', 'P+Rail', 'P+Rail'),
  shiftGap: L('Shift gap', 'Horaire avant le premier TP', 'Schichtbeginn vor dem ersten ÖV', 'Turno prima del primo TP'),
  carpoolPotential: L('Carpool potential', 'Potentiel de covoiturage', 'Fahrgemeinschaftspotenzial', 'Potenziale car pooling'),
};

/** Not within walking distance: no walk record (over 45 min) or a walk over the walk limit. */
const notWalkable = (o: InsightsOptions): Condition => ({ not: { field: 'walkMin', op: 'lte', value: o.walkMaxMin } });

/** The rule each finder stands for, with the thresholds of the options. */
export function finderCondition(id: FinderId, o: InsightsOptions): Condition {
  switch (id) {
    case 'badPt':
      return {
        all: [
          notWalkable(o),
          {
            any: [
              // A high ratio on a short PT trip is no bad PT (10 min by PT against 4 by car); no PT trip at all still counts.
              { all: [{ field: 'ptCarRatio', op: 'gte', value: o.badPt.ptCarRatio }, { not: { field: 'ptMin', op: 'lte', value: o.badPt.ratioFromPtMin ?? DEFAULT_INSIGHTS_OPTIONS.badPt.ratioFromPtMin ?? 30 } }] },
              { field: 'ptMin', op: 'gt', value: o.badPt.ptMin },
              { field: 'shiftGapMin', op: 'gt', value: 0 },
              // C2: few connections in the arrival window is bad PT even when the ratio is fine.
              { field: 'ptConnections', op: 'lt', value: o.badPt.minConnections },
            ],
          },
        ],
      };
    case 'couldSwitch':
      return { all: [{ field: 'holdsPermit', op: 'isTrue' }, { field: 'ptCarRatio', op: 'lte', value: o.couldSwitchRatio }] };
    case 'bikePotential':
      // Under 8 km by bike or 15 km by e-bike: the bike and e-bike km are the same route, so the
      // union is "bike km within the e-bike limit".
      return { all: [{ field: 'bikeKm', op: 'lte', value: Math.max(o.bike.bikeKm, o.bike.ebikeKm) }, { field: 'bikeClimbM', op: 'lt', value: o.bike.climbM }] };
    case 'parkRail':
      return {
        field: 'parkRailExists',
        op: 'isTrue',
        label: L(
          `Drive to a station under ${o.parkRail.maxDriveMin} min, train saves at least ${o.parkRail.minSavingMin} min`,
          `Gare à moins de ${o.parkRail.maxDriveMin} min en voiture, le train fait gagner au moins ${o.parkRail.minSavingMin} min`,
          `Bahnhof unter ${o.parkRail.maxDriveMin} Min. mit dem Auto, der Zug spart mindestens ${o.parkRail.minSavingMin} Min.`,
          `Stazione a meno di ${o.parkRail.maxDriveMin} min in auto, il treno fa risparmiare almeno ${o.parkRail.minSavingMin} min`,
        ),
      };
    case 'shiftGap':
      // Next to the site there is no PT trip, so no first PT arrival: the walk is the commute.
      return { all: [{ field: 'shiftGapMin', op: 'gt', value: 0 }, notWalkable(o)] };
    case 'carpoolPotential':
      // Saved as a tier rule, carpool counts once the partners confirmed (tier 3 of the daily round).
      return { field: 'carpoolConfirmed', op: 'isTrue' };
  }
}

function testRule(r: Rule, v: number | string | boolean | null): boolean {
  if (v === null) return false;
  const x = r.value;
  switch (r.op) {
    case 'isTrue': return v === true;
    case 'isFalse': return v === false;
    case 'eq': return v === x;
    case 'neq': return v !== x;
    case 'lt': return typeof v === 'number' && typeof x === 'number' && v < x;
    case 'lte': return typeof v === 'number' && typeof x === 'number' && v <= x;
    case 'gt': return typeof v === 'number' && typeof x === 'number' && v > x;
    case 'gte': return typeof v === 'number' && typeof x === 'number' && v >= x;
    case 'in': return Array.isArray(x) && (x as (string | number)[]).includes(v as string | number);
    case 'notIn': return Array.isArray(x) && !(x as (string | number)[]).includes(v as string | number);
    case 'between': return Array.isArray(x) && typeof v === 'number' && v >= Number(x[0]) && v <= Number(x[1]);
  }
}

/** Tests a condition on one person. Unknown values (no commute record) fail the rule. */
export function matches(c: Condition, p: Person, o: InsightsOptions, zone?: CompanyConfig['exclusionZone']): boolean {
  if ('all' in c) return c.all.every((x) => matches(x, p, o, zone));
  if ('any' in c) return c.any.some((x) => matches(x, p, o, zone));
  if ('not' in c) return !matches(c.not, p, o, zone);
  return testRule(c, valueOf(c.field, p, o, zone));
}

/**
 * Runs one finder over the context's people. `crewMembers` is the set of people in a potential
 * carpool crew (carpoolPotential only). Ids are left out under the privacy threshold, or when
 * the caller may not see them.
 */
export function finderPicks(id: FinderId, ctx: Context, crewMembers?: Set<EmployeeId>): EmployeeId[] {
  if (id === 'carpoolPotential') return ctx.people.filter((p) => crewMembers?.has(p.employee.id)).map((p) => p.employee.id);
  const condition = finderCondition(id, ctx.opts);
  return ctx.people.filter((p) => matches(condition, p, ctx.opts, ctx.config.exclusionZone)).map((p) => p.employee.id);
}

export function finderResult(id: FinderId, ctx: Context, opts: { withIds?: boolean; crewMembers?: Set<EmployeeId> } = {}): FinderResult {
  const condition = finderCondition(id, ctx.opts);
  const ids = finderPicks(id, ctx, opts.crewMembers);
  const show = (opts.withIds ?? true) && ctx.ids && ids.length >= ctx.minGroup;
  return { id, name: FINDER_NAMES[id], condition, count: ids.length, employeeIds: show ? ids : [] };
}
