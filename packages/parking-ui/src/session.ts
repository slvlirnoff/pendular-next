/**
 * S1 (sign-in page, 14 Dec 2026): who is signed in, in this browser, and to which company. Demo
 * only: the signed-in user is the X-Demo-User id the app keeps; the sign-in page (desk `#login`)
 * sets it, "Sign out" forgets it. The company is kept beside it, so a browser that last signed in
 * to another company never opens one of its ids here (same ids repeat across companies).
 */
import { isMockMode, isSimMode } from './mock.js';
import { isProduction } from './mode.js';

export const DESK_USER_KEY = 'pendular.desk.user';
export const ME_USER_KEY = 'pendular.me.user';
export const COMPANY_KEY = 'pendular.company';

const get = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const set = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode: the session lasts the page */
  }
};

const param = (k: string): string | null => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(k));

/** The desk app's address (VITE_DESK_URL, e.g. /desk/ on one host; dev: its own port; else beside the employee app). */
export function deskBase(): string {
  const set = import.meta.env.VITE_DESK_URL as string | undefined;
  if (set) return set;
  return import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5177/` : '../desk/';
}

/** The employee app's address (VITE_ME_URL, e.g. / on one host). */
export function meBase(): string {
  const set = import.meta.env.VITE_ME_URL as string | undefined;
  if (set) return set;
  return import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5178/` : '../me/';
}

/** The sign-in page (mock mode carried along: it sticks per site, and the two apps are two sites in dev). */
export function signInUrl(): string {
  return `${deskBase()}${isMockMode() ? '?mock=1' : ''}#login`;
}

/** Where a signed-in account opens: the desk for desk users, the employee app for employees. */
export function appUrl(kind: 'desk' | 'employee', user: string, companyId: string): string {
  const q = new URLSearchParams({ as: user, company: companyId });
  if (isMockMode()) q.set('mock', '1');
  return `${kind === 'desk' ? deskBase() : meBase()}?${q.toString()}`;
}

/**
 * Someone is signed in to this app: a user in the address (`?as=`, also how the simulation and
 * the screen shots open it) or one kept from the sign-in page. The simulation never signs out.
 */
export function signedIn(userKey: string): boolean {
  // Production: the session cookie decides (the app asks GET /api/auth/session before it renders).
  if (isSimMode() || isProduction()) return true;
  return !!param('as') || !!get(userKey);
}

/** Keeps the company named in the address (`?company=`, set by the sign-in page). */
export function rememberCompanyFromUrl(): void {
  const c = param('company');
  if (c) set(COMPANY_KEY, c);
}

export function rememberedCompany(): string | null {
  return get(COMPANY_KEY);
}

export function rememberCompany(id: string): void {
  set(COMPANY_KEY, id);
}

/** Forgets the user of this app and the company. */
export function forgetSession(userKey: string): void {
  set(userKey, null);
  set(COMPANY_KEY, null);
}

/** Opens the sign-in page; a full load, also when only the hash would change. `app=me`: come back to the employee app. */
export function goToSignIn(from?: 'me'): void {
  const u = new URL(signInUrl(), location.href);
  if (from && isProduction()) u.hash = 'login?app=me';
  if (u.origin === location.origin && u.pathname === location.pathname && u.search === location.search) {
    location.hash = 'login';
    location.reload();
  } else location.href = u.toString();
}
