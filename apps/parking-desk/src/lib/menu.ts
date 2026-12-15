/**
 * N1 (D1): the desk menu. Inbox pinned on top, then five folded groups by the desk's jobs. Each
 * item names a hash path; the role filter (ROLE_ACCESS) hides what the role does not see, and a
 * group left with one item shows as a plain link. Ctrl K (SearchBox) finds these screens too.
 */
import type { DeskArea } from '@pareto/parking/contract';
import type { DeskRole } from '@pareto/parking';
import type { CompanyModule, CompanyModules } from '@pareto/parking';
import { canSeePath } from './roles.js';

export interface MenuItem {
  path: string;
  key: string;
  /** Extra words Ctrl K matches (English and French), besides the label in every language. */
  also?: string;
  /** The company modules the screen serves: hidden once all of them are off. */
  modules?: CompanyModule[];
}

export interface MenuGroup {
  id: 'parking' | 'travel' | 'operations' | 'people' | 'reports' | 'settings';
  key: string;
  items: MenuItem[];
}

/** Dashboard (Cyprien 10 Dec): the landing; the path stays `inbox` so links and bookmarks keep working. */
export const INBOX: MenuItem = { path: 'inbox', key: 'd.nav.dashboard', also: 'inbox à traiter todo tableau de bord' };

/** G1 (Cyprien 10 Dec): registers pinned under the Dashboard, who has what (and next, what is asked). */
export const PINNED: MenuItem[] = [
  { path: 'requests', key: 'd.nav.requests', also: 'requests demandes anträge richieste register', modules: ['parking'] },
  { path: 'grants', key: 'd.nav.grants', also: 'grants attributions zuteilungen permits holders titulaires abonnements subsidies', modules: ['parking'] },
];

/**
 * Martin (HR, run 3): payroll is HR's main job, yet it sat as a tab of Finance inside the folded
 * Reports group, found only through the Dashboard's cut-off date link. HR gets it pinned.
 */
export const PAYROLL: MenuItem = { path: 'payroll', key: 'd.nav.payroll', also: 'payroll salary salaires lohn paie export abacus' };

export const GROUPS: MenuGroup[] = [
  {
    id: 'parking',
    key: 'd.b3.group.parking',
    items: [
      { path: 'rounds', key: 'd.nav.rounds', also: 'campaign campagne round tour', modules: ['parking'] },
      { path: 'occupancy', key: 'd.nav.occupancy', also: 'gate list liste barrière', modules: ['parking'] },
      { path: 'crews', key: 'd.nav.crews', also: 'carpool covoiturage crews', modules: ['carpool'] },
      // JM task 2 (O3, Cyprien 15 Dec): the group is Commute; its offers (spaces, days, subsidies) sit in it.
      { path: 'offers', key: 'd.nav.offers', also: 'permit subsidy abonnement subvention commute pendulaire', modules: ['parking'] },
    ],
  },
  {
    id: 'travel',
    key: 'd.b3.group.travel',
    items: [
      { path: 'fleet', key: 'd.nav.fleet', also: 'pool vehicles véhicules damage driving licence permis de conduire', modules: ['fleet'] },
      { path: 'travel', key: 'd.nav.tripsClaims', also: 'trips claims expenses frais', modules: ['travelExpense', 'fleet'] },
      // JM task 2 (O2): Business setup = request types + the travel policy in tabs (was Travel policy). A new place needs no module.
      { path: 'business-setup', key: 'd.nav.businessSetup', also: 'policy règlement travel policy request types types de demande work day place' },
    ],
  },
  {
    // JM task 2 (O7): things done for someone else (visitors, taxis, other requests), paid by the host's cost centre.
    id: 'operations',
    key: 'd.b3.group.operations',
    items: [{ path: 'operations', key: 'd.nav.operations', also: 'operations taxi visitors visiteurs request types', modules: ['operations'] }],
  },
  {
    id: 'people',
    key: 'd.b3.group.people',
    items: [
      { path: 'employees', key: 'd.nav.employees', also: 'staff upload addresses adresses personnel' },
      { path: 'outbox', key: 'd.nav.outbox', also: 'emails mails sent envoyés' },
    ],
  },
  {
    id: 'reports',
    key: 'd.b3.group.reports',
    items: [
      { path: 'insights', key: 'd.nav.insights', also: 'prism map carte' },
      // Reports review U2 (14 Dec): percentiles, turned away, releases rebooked, permit share.
      { path: 'parking-use', key: 'd.nav.parkingUse', also: 'peak percentile p95 occupation taux usage auslastung utilizzo releases rebooked', modules: ['parking'] },
      { path: 'climate', key: 'd.nav.modalSplit', also: 'co2 scope 3 climat klima modal split' },
      // SV4 (14 Dec): the commute survey, its own module.
      { path: 'survey', key: 'd.nav.survey', also: 'survey enquête umfrage sondaggio questionnaire mobility plan plan de mobilité week semaine', modules: ['survey'] },
      { path: 'fleet-report', key: 'd.nav.fleetReport', also: 'fleet travel report', modules: ['fleet'] },
      // G7: Payroll is a tab of Finance.
      { path: 'finance', key: 'd.nav.finance', also: 'ledger revenue revenus cost centre centre de coûts payroll salary salaires lohn export abacus' },
    ],
  },
  {
    id: 'settings',
    key: 'd.b3.group.settings',
    items: [
      { path: 'onboarding', key: 'd.nav.onboarding', also: 'company setup configuration onboarding calendar slots holidays configuration entreprise' },
      // PF1: diagrams of every process, read only, from the offers, policies and company settings.
      { path: 'processes', key: 'd.nav.processes', also: 'how it works process flow diagram fonctionnement processus ablauf processo', modules: ['parking'] },
      { path: 'setup', key: 'd.nav.setup', also: 'sites car parks closures parkings fermetures standorte', modules: ['parking', 'fleet'] },
      { path: 'users', key: 'd.nav.users', also: 'roles users utilisateurs' },
      // A4: the auditor's screen (role auditor, area audit).
      { path: 'audit', key: 'd.nav.audit', also: 'audit log journal iso 27001 trail piste protokoll registro' },
    ],
  },
];

/** Reception keeps its screen as its landing; the mobility manager reaches the gate list from Occupancy (D4). */
export const RECEPTION: MenuItem = { path: 'reception', key: 'd.nav.reception', also: 'gate plate plaque taxi', modules: ['parking', 'operations'] };

/** Paths that are part of another menu item (a tab, a detail page, a merged screen). */
export const ACTIVE_OF: Record<string, string> = {
  people: 'employees',
  'fleet-vehicles': 'fleet',
  'fleet-licences': 'fleet',
  company: 'onboarding',
  'modal-split': 'climate',
  payroll: 'finance',
  'travel-policy': 'business-setup',
};

/** The menu the role sees: Inbox (if seen) and the groups with their visible items; empty groups go. A switched-off module's screens go too. */
export function menuFor(see: DeskArea[], role: string | null, modules?: CompanyModules): { inbox: MenuItem | null; pinned: MenuItem[]; groups: MenuGroup[]; reception: MenuItem | null } {
  const can = (p: string) => canSeePath(see, p, role as DeskRole | null);
  // Absent = on (a company saved before a module existed, e.g. operations).
  const on = (i: MenuItem) => !i.modules || !modules || i.modules.some((m) => modules[m] !== false);
  return {
    // Fleet screens (Cyprien 11 Dec): the fleet manager has no Dashboard; the Fleet screen holds all of it.
    inbox: can('inbox') && role !== 'fleetManager' ? INBOX : null,
    pinned: role === 'reception' ? [] : [...PINNED.filter((i) => can(i.path) && on(i)), ...(role === 'hr' && can(PAYROLL.path) ? [PAYROLL] : [])],
    groups: GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(i.path) && on(i)) })).filter((g) => g.items.length > 0),
    reception: role === 'reception' && can('reception') && on(RECEPTION) ? RECEPTION : null,
  };
}

/**
 * R5 (N-09): the modules a screen serves when all of them are off (its address typed by hand shows
 * "This module is off" instead of the screen); null while the screen's module is on.
 */
export function moduleOffAt(path: string, modules: CompanyModules): CompanyModule[] | null {
  const p = ACTIVE_OF[path] ?? path;
  const item = [...PINNED, RECEPTION, ...GROUPS.flatMap((g) => g.items)].find((i) => i.path === p);
  if (!item?.modules || item.modules.some((m) => modules[m] !== false)) return null;
  return item.modules;
}

/** Every item of a menu, in order (the landing screen is the first). */
export function flatMenu(m: ReturnType<typeof menuFor>): MenuItem[] {
  return [...(m.reception ? [m.reception] : []), ...(m.inbox ? [m.inbox] : []), ...m.pinned, ...m.groups.flatMap((g) => g.items)];
}

/**
 * Y11 (run 4 F-01): each role lands on its own first screen. Finance lands on Finance (the first
 * item it sees in menu order is Occupancy), the reports reader on Insights; the others on their
 * first item (Dashboard, Reception).
 */
// R2 (run 5 A-01): the auditor lands on the audit log.
const LANDING: Partial<Record<DeskRole, string>> = { finance: 'finance', viewer: 'insights', auditor: 'audit', fleetManager: 'fleet' };

export function landingOf(m: ReturnType<typeof menuFor>, role: string | null): MenuItem | null {
  const flat = flatMenu(m);
  const own = role ? LANDING[role as DeskRole] : undefined;
  return (own ? flat.find((i) => i.path === own) : undefined) ?? flat[0] ?? null;
}

/**
 * Y11 (run 4 D-01): which groups are open. On a first visit (nothing saved) Parking and the
 * group of the current screen; after that what the desk user left open or closed. The group of
 * the current screen is always open.
 */
export function openGroups(saved: Record<string, boolean> | null, current: MenuGroup['id'] | null): Record<string, boolean> {
  const base: Record<string, boolean> = saved ?? { parking: true };
  return current ? { ...base, [current]: true } : base;
}

/** The group that holds a path (its own or the item it belongs to). */
export function groupOf(path: string): MenuGroup['id'] | null {
  const p = ACTIVE_OF[path] ?? path;
  return GROUPS.find((g) => g.items.some((i) => i.path === p))?.id ?? null;
}

/** Screens matching what was typed in Ctrl K: label in the page language, plus the extra words. */
export function matchScreens(items: MenuItem[], q: string, label: (key: string) => string): MenuItem[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  return items.filter((i) => `${label(i.key)} ${i.also ?? ''}`.toLowerCase().includes(s)).slice(0, 4);
}
