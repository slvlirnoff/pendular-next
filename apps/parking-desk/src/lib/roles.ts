/** P8: what the signed-in desk role sees and changes (ROLE_ACCESS, sent by GET /api/me). */
import { peopleScope, routeAccess, type DeskArea } from '@pareto/parking/contract';
import type { DeskRole } from '@pareto/parking';
import { useRoute } from '@pareto/parking-ui';

/** The desk area of each screen path; a path not listed belongs to the area of the same name, else the inbox. */
const PATH_AREAS: Record<string, DeskArea> = {
  // Dashboard (10 Dec): the landing of the roles with work to do (MM, HR, fleet manager); it asks each part only of the roles that see it.
  inbox: 'dashboard',
  requests: 'inbox',
  rounds: 'rounds',
  occupancy: 'occupancy',
  'parking-use': 'occupancy',
  insights: 'insights',
  'modal-split': 'insights',
  climate: 'insights',
  offers: 'offers',
  processes: 'offers',
  setup: 'setup',
  employees: 'employees',
  crews: 'employees',
  finance: 'finance',
  payroll: 'payroll',
  company: 'config',
  'travel-policy': 'config',
  'business-setup': 'config',
  operations: 'inbox',
  'fleet-vehicles': 'fleet',
  'fleet-licences': 'fleet',
  'fleet-report': 'travel',
  onboarding: 'onboarding',
  people: 'people',
  grants: 'people',
  reception: 'reception',
  users: 'users',
  audit: 'audit',
  survey: 'survey',
};

const ALL_AREAS: DeskArea[] = ['dashboard', 'inbox', 'people', 'rounds', 'occupancy', 'offers', 'setup', 'employees', 'finance', 'payroll', 'insights', 'reception', 'onboarding', 'config', 'users', 'fleet', 'travel', 'audit', 'survey'];

export function areaOfPath(path: string): DeskArea {
  return PATH_AREAS[path] ?? (ALL_AREAS.includes(path as DeskArea) ? (path as DeskArea) : 'inbox');
}

/**
 * Screens that are also reports: open to the roles that read reports (`insights`), whatever their
 * own area. Q4: the viewer role reads the fleet report too (VIEWER_ROUTES has its route), and every
 * other role that sees insights already sees fleet or travel.
 */
const REPORT_PATHS: ReadonlySet<string> = new Set(['fleet-report']);

/** Fleet manager (Cyprien 10 Dec): of the people area, only the person card (`peopleScope` basic); the grants list is refused by the API. */
const BASIC_PEOPLE_PATHS: ReadonlySet<string> = new Set(['people']);

/** May a role that sees these areas open the screen at this path? With the role, a `basic` people scope keeps only the person card. */
export function canSeePath(see: readonly DeskArea[], path: string, role?: DeskRole | null): boolean {
  if (role && peopleScope(role) === 'basic' && areaOfPath(path) === 'people' && !BASIC_PEOPLE_PATHS.has(path)) return false;
  // Y10: the fleet report is also the fleet manager's (the API strips employee ids for that role).
  // Reports review Q6 (14 Dec): the auditor reads Parking use too (the API allows the audit area).
  if (path === 'parking-use' && see.includes('audit')) return true;
  return see.includes(areaOfPath(path)) || (REPORT_PATHS.has(path) && (see.includes('insights') || see.includes('fleet')));
}

/** The role's areas; null while GET /api/me loads. No user (curl-like) = everything, as the API. */
export function useAccess(): { see: DeskArea[]; write: DeskArea[] } | null {
  const me = useRoute('GET /api/me', {});
  if (me.state === 'error') return { see: ALL_AREAS, write: ALL_AREAS };
  if (me.state !== 'ok') return null;
  if (me.data.kind !== 'desk') return { see: [], write: [] };
  return (
    me.data.access ?? {
      see: ALL_AREAS,
      write: me.data.user.readOnly ? [] : ALL_AREAS,
    }
  );
}

/** May the signed-in user change this area? False while loading. */
export function useCanWrite(area: DeskArea): boolean {
  return useAccess()?.write.includes(area) ?? false;
}

/** R2 (run 5 A-01): may the signed-in desk user open a person's app ("Open their app", read only)? As the API's viewerOf. */
export function useCanSeeApp(): boolean {
  const me = useRoute('GET /api/me', {});
  if (me.state !== 'ok' || me.data.kind !== 'desk') return me.state === 'error';
  return routeAccess(me.data.user.role, 'GET /api/desk/people/:id/app').ok;
}
