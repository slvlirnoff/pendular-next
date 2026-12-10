/** P8: what the signed-in desk role sees and changes (ROLE_ACCESS, sent by GET /api/me). */
import type { DeskArea } from '@pareto/parking/contract';
import { useRoute } from '@pareto/parking-ui';

/** The desk area of each screen path; a path not listed belongs to the area of the same name, else the inbox. */
const PATH_AREAS: Record<string, DeskArea> = {
  inbox: 'inbox',
  requests: 'inbox',
  rounds: 'rounds',
  occupancy: 'occupancy',
  insights: 'insights',
  'modal-split': 'insights',
  offers: 'offers',
  setup: 'setup',
  employees: 'employees',
  crews: 'employees',
  finance: 'finance',
  payroll: 'payroll',
  company: 'config',
  'travel-policy': 'config',
  'fleet-vehicles': 'fleet',
  'fleet-report': 'travel',
  onboarding: 'onboarding',
  people: 'people',
  reception: 'reception',
  users: 'users',
};

const ALL_AREAS: DeskArea[] = ['inbox', 'people', 'rounds', 'occupancy', 'offers', 'setup', 'employees', 'finance', 'payroll', 'insights', 'reception', 'onboarding', 'config', 'users', 'fleet', 'travel'];

export function areaOfPath(path: string): DeskArea {
  return PATH_AREAS[path] ?? (ALL_AREAS.includes(path as DeskArea) ? (path as DeskArea) : 'inbox');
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
