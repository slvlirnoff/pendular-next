/**
 * Sign-in page and demo picker (S1, demo companies review 12 Dec 2026): the demo companies a visitor
 * can open, the accounts of each, and the e-mail sign-in. Demo only: no password, the address picks
 * the company and the person; "company sign-in (SSO)" is simulated on the page with the same accounts.
 *
 * The API holds one company today (workspaces per company are task Z1). The company it holds is
 * `open`; the other demo companies decided on 12 Dec are listed as not loaded on this server, so the
 * picker already shows the set. Once workspaces exist, each one answers for itself here.
 */
import { modulesOf } from '../config.js';
import type { Company, DeskRole, DeskUser, Employee, PersonaId } from '../types.js';

/** What a demo company runs: parking is always on today (its switch is task M). */
export type DemoModule = 'parking' | 'carpool' | 'fleet' | 'travelExpense';

export interface DemoAccount {
  kind: 'desk' | 'employee';
  /** Desk user id or employee id (sent as X-Demo-User once signed in). */
  id: string;
  name: string;
  email: string;
  role?: DeskRole;
  persona?: PersonaId;
  department?: string;
}

export interface DemoCompany {
  id: string;
  name: string;
  /** Staff and sites, for the card. */
  staff: number;
  sites: number;
  modules: DemoModule[];
  /** The e-mail domain of its accounts (e-mail sign-in and the simulated SSO match on it). */
  domain: string;
  /** Loaded on this server: can be opened. A demo not loaded yet has no accounts. */
  open: boolean;
  /** The empty company of the onboarding demo (its name is a word of the page, not a company name). */
  blank?: true;
  accounts: DemoAccount[];
}

export interface DemoCompanies {
  companies: DemoCompany[];
}

export interface SignInBody {
  email: string;
  /** How the page signed in: the e-mail form or the simulated company sign-in. */
  method?: 'email' | 'sso';
}

export interface SignInResult {
  companyId: string;
  companyName: string;
  /** The id to send as X-Demo-User. */
  user: string;
  kind: 'desk' | 'employee';
  name: string;
}

/**
 * The demo companies decided on 12 Dec 2026 (review "Demo companies and sign-in", D2-D7), not
 * loaded on this server yet. Invented names (Q10).
 */
export const PLANNED_DEMOS: Omit<DemoCompany, 'open' | 'accounts'>[] = [
  { id: 'atelier-nord', name: 'Atelier Nord SA', staff: 50, sites: 1, modules: ['parking'], domain: 'atelier-nord.ch' },
  { id: 'broye-services', name: 'Services techniques Broye', staff: 140, sites: 2, modules: ['fleet'], domain: 'broye-services.ch' },
  { id: 'conseil-lavaux', name: 'Conseil Lavaux SA', staff: 80, sites: 1, modules: ['travelExpense'], domain: 'conseil-lavaux.ch' },
  { id: 'hopitaux-alpes-leman', name: 'Groupe hospitalier Alpes-Léman', staff: 4000, sites: 5, modules: ['parking', 'carpool', 'fleet', 'travelExpense'], domain: 'gh-alpes-leman.ch' },
  { id: 'atelier-nord-day-one', name: 'Atelier Nord SA', staff: 50, sites: 1, modules: ['parking'], domain: 'day-one.atelier-nord.ch' },
  { id: 'new-company', name: '', staff: 0, sites: 0, modules: [], domain: 'new-company.ch', blank: true },
];

/** Persona order on the cards: the stories of the demo script. */
const PERSONA_ORDER: PersonaId[] = ['badPt', 'couldSwitch', 'reducedMobility', 'earlyShift', 'carpool', 'cyclist'];

const domainOf = (email: string | undefined): string => (email?.split('@')[1] ?? '').toLowerCase();

/** The most common domain of the desk users' e-mails (the company's own). */
function companyDomain(deskUsers: DeskUser[], employees: Employee[]): string {
  const n = new Map<string, number>();
  for (const e of [...deskUsers.map((u) => u.email), ...employees.slice(0, 50).map((x) => x.email)]) {
    const d = domainOf(e);
    if (d) n.set(d, (n.get(d) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

export interface DemoCompanyInput {
  company: Company;
  sites: number;
  deskUsers: DeskUser[];
  employees: Employee[];
  /** persona -> employee id (the demo's cast). */
  personas: Partial<Record<PersonaId, string>>;
  nameOf: (e: Employee) => string;
}

/** The company this server holds, as a card with its accounts: desk users, then the personas. */
export function openDemoCompany(x: DemoCompanyInput): DemoCompany {
  const mods = modulesOf(x.company.config);
  const byId = new Map(x.employees.map((e) => [e.id, e]));
  const desk: DemoAccount[] = x.deskUsers.filter((u) => u.email).map((u) => ({ kind: 'desk', id: u.id, name: u.name, email: u.email!, role: u.role }));
  const cast: DemoAccount[] = [];
  for (const p of PERSONA_ORDER) {
    const e = x.personas[p] ? byId.get(x.personas[p]!) : undefined;
    if (e?.email) cast.push({ kind: 'employee', id: e.id, name: x.nameOf(e), email: e.email, persona: p, department: e.department });
  }
  return {
    id: x.company.id,
    name: x.company.name,
    staff: x.employees.length,
    sites: x.sites,
    modules: ['parking', ...(['carpool', 'fleet', 'travelExpense'] as const).filter((m) => mods[m])],
    domain: companyDomain(x.deskUsers, x.employees),
    open: true,
    accounts: [...desk, ...cast],
  };
}

/** The picker: the company this server holds first, then the demos not loaded here. */
export function demoCompanies(open: DemoCompany): DemoCompanies {
  return { companies: [open, ...PLANNED_DEMOS.filter((p) => p.id !== open.id).map((p) => ({ ...p, open: false, accounts: [] }))] };
}

/**
 * E-mail sign-in: the address must be a desk user's or an employee's of the company this server
 * holds (any case, spaces trimmed). A leaver can no longer sign in. Null: no account with this address.
 */
export function signInLookup(email: string, x: { company: Company; deskUsers: DeskUser[]; employees: Employee[]; today: string; nameOf: (e: Employee) => string }): SignInResult | null {
  const want = email.trim().toLowerCase();
  if (!want.includes('@')) return null;
  const base = { companyId: x.company.id, companyName: x.company.name };
  const d = x.deskUsers.find((u) => u.email?.toLowerCase() === want);
  if (d) return { ...base, user: d.id, kind: 'desk', name: d.name };
  const e = x.employees.find((p) => p.email?.toLowerCase() === want);
  if (!e) return null;
  if (e.employment?.to && e.employment.to < x.today) return null;
  return { ...base, user: e.id, kind: 'employee', name: x.nameOf(e) };
}

/** Production sign-in (14 Dec 2026): e-mail and password; the API answers with a session cookie. */
export interface LoginBody {
  email: string;
  password: string;
}

/** A one-time link's token (bootstrap, or the desk inviting someone) and the new password. */
export interface SetPasswordBody {
  token: string;
  password: string;
}

/** Who signed in, and which app opens for them. */
export interface LoginResult {
  user: string;
  kind: 'desk' | 'employee';
  name: string;
}

/** Shortest password the production sign-in takes. */
export const MIN_PASSWORD = 10;

/**
 * GET /api/auth/session: who is signed in, and the other side of the same person (Cyprien 14 Dec:
 * a desk user who is staff too keeps their own employee app). `employeeId` on a desk user = their app;
 * `deskUserId` on an employee = their desk. The employee app sends `X-Pendular-App: me`, so a desk user's
 * session acts there as their employee record.
 */
export interface SessionInfo {
  user: string;
  kind: 'desk' | 'employee';
  name: string;
  employeeId?: string;
  deskUserId?: string;
}

/** Sent by the employee app: a desk user with an employee record acts there as that employee (production gate). */
export const APP_HEADER = 'X-Pendular-App';

/** The session info of a resolved user (API and mock). */
export function sessionInfo(who: { kind: 'desk'; user: DeskUser } | { kind: 'employee'; employee: Employee } | { kind: 'anonymous' }, deskUsers: DeskUser[], nameOf: (e: Employee) => string): SessionInfo | null {
  if (who.kind === 'desk') return { user: who.user.id, kind: 'desk', name: who.user.name, ...(who.user.employeeId ? { employeeId: who.user.employeeId } : {}) };
  if (who.kind === 'employee') {
    const d = deskUsers.find((u) => u.employeeId === who.employee.id);
    return { user: who.employee.id, kind: 'employee', name: nameOf(who.employee), ...(d ? { deskUserId: d.id } : {}) };
  }
  return null;
}
