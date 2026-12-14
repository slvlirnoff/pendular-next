/**
 * The typed client in React: one client per app, the demo user from the role switcher, and a
 * small hook to load a route.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiCallError, DESK_VIEW_TRY, createClient, type Api, type CallArgs, type ParkingClient, type RouteKey } from '@pareto/parking/contract';
import { setFormatToday, setNoUsablePtRatio } from '@pareto/parking/format';
import { isMockMode, isSimMode, mockFetch } from './mock.js';
import { isProduction } from './mode.js';
import { APP_HEADER, DEMO_COMPANY_HEADER } from '@pareto/parking/contract';
import { toPlainError } from './errors.js';
import { learnFrom, noteUserSwitch, trackCall, trackDemo, trackDownload, trackEvent } from './stats.js';
import { useLangOptional } from './i18n.js';
import { forgetSession, goToSignIn, ME_USER_KEY, rememberCompany, rememberCompanyFromUrl, rememberedCompany } from './session.js';

interface ApiValue {
  client: ParkingClient;
  mock: boolean;
  user: string;
  setUser(id: string): void;
  /** Bumped after a change, so loaded views refresh. */
  version: number;
  refresh(): void;
  /** The demo clock's now (null until loaded): dates print their year against it, data ages compare to it (R4). */
  demoNow: string | null;
  /**
   * The desk is looking at this person's app (`?as=<id>&deskView=1`, the person page's "Open their
   * app"): every call that changes something is refused here, before it leaves the browser.
   */
  deskView: boolean;
}

/** Posts that only read (a trip search) stay allowed in the desk's read-only view. */
const READING_POSTS = DESK_VIEW_TRY;

/** Opened from the desk's person page: read only. */
export function isDeskView(): boolean {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).get('deskView') === '1';
}

const Ctx = createContext<ApiValue | null>(null);

/**
 * `app`: which app this is. Production: `defaultUser` is the signed-in user (GET /api/auth/session),
 * nothing is kept in the browser, and the employee app sends `X-Pendular-App: me` (a desk user's session
 * acts there as their own employee record). A call answered 401 opens the sign-in page.
 */
export function ApiProvider({ defaultUser, storageKey, app, children }: { defaultUser: string; storageKey: string; app?: 'desk' | 'me'; children: ReactNode }) {
  const mock = useMemo(isMockMode, []);
  const deskView = useMemo(isDeskView, []);
  const [user, setUserState] = useState(() => {
    if (isProduction()) return deskView ? (new URLSearchParams(location.search).get('as') ?? defaultUser) : defaultUser;
    const as = new URLSearchParams(location.search).get('as');
    // S1: a user in the address (the sign-in page, a shared link) stays signed in after a reload.
    if (as && !isDeskView()) {
      try {
        localStorage.setItem(storageKey, as);
      } catch {
        /* private mode */
      }
      rememberCompanyFromUrl();
    }
    return as ?? localStorage.getItem(storageKey) ?? defaultUser;
  });
  const [version, setVersion] = useState(0);
  const lang = useLangOptional();
  // U4a: a failed call throws its plain sentence in the page's language (status and body kept).
  const said = useRef({ lang, today: undefined as string | undefined });
  said.current.lang = lang;
  const client = useMemo<ParkingClient>(() => {
    // A3: in the desk view the desk user who opened it is sent along, so the API logs the reads as theirs.
    const viewBy = deskView ? (new URLSearchParams(location.search).get('by') ?? undefined) : undefined;
    // Z1: the demo company this browser signed in to (the demo server holds several).
    const company = isProduction() ? null : (new URLSearchParams(location.search).get('company') ?? rememberedCompany());
    const headers: Record<string, string> = { ...(app === 'me' && !deskView ? { [APP_HEADER]: 'me' } : {}), ...(company ? { [DEMO_COMPANY_HEADER]: company } : {}) };
    const raw = createClient({ user, ...(viewBy ? { viewBy } : {}), headers, ...(mock ? { fetch: mockFetch() } : {}) });
    const plain = (e: unknown): never => {
      // Production: the session ended (expired, signed out elsewhere): back to the sign-in page.
      if (isProduction() && e instanceof ApiCallError && e.status === 401) goToSignIn(app === 'me' ? 'me' : undefined);
      throw toPlainError(e, said.current.lang, said.current.today);
    };
    // Perf (10 Dec): the same GET asked by several components at once (the menu, the banner and
    // every row asking GET /api/me) goes out once and they share the answer. Only while it is in
    // flight, and any other call (a write) forgets them, so a reload after a save always asks again.
    const inflight = new Map<string, Promise<unknown>>();
    // Usage statistics (stats.ts): writes that worked or were refused, and who is using the app.
    const send = (key: Parameters<ParkingClient['call']>[0], args: unknown) =>
      (raw.call as (k: typeof key, a: unknown) => Promise<unknown>)(key, args).then(
        (res) => {
          if (key.startsWith('GET ')) learnFrom(key, res);
          else trackCall(key, args, { ok: true });
          return res;
        },
        (e: unknown) => {
          if (!key.startsWith('GET ') && e instanceof ApiCallError) trackCall(key, args, { ok: false, status: e.status, ...(typeof e.body === 'object' && e.body ? { code: e.body.error } : {}) });
          return plain(e);
        },
      );
    return {
      get user() {
        return raw.user;
      },
      setUser: (u) => raw.setUser(u),
      call: ((key, args) => {
        if (deskView && !key.startsWith('GET ') && !READING_POSTS.has(key)) return Promise.reject(toPlainError(new ApiCallError(403, { error: 'deskView', message: 'Read-only desk view' }, key), said.current.lang, said.current.today));
        if (!key.startsWith('GET ')) {
          inflight.clear();
          return send(key, args);
        }
        const id = `${raw.user}|${key}|${JSON.stringify(args)}`;
        let p = inflight.get(id);
        if (!p) {
          const q = send(key, args).finally(() => {
            if (inflight.get(id) === q) inflight.delete(id);
          });
          inflight.set(id, (p = q));
        }
        return p;
      }) as ParkingClient['call'],
      download: (key, args) =>
        raw.download(key, args).then((file) => {
          trackDownload(key);
          return file;
        }, plain),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mock, deskView]);
  client.setUser(user);
  const setUser = useCallback(
    (id: string) => {
      // The desk's read-only view must not change the saved persona of this browser's employee app.
      if (!deskView && !isProduction()) localStorage.setItem(storageKey, id);
      if (!isProduction()) noteUserSwitch();
      setUserState(id);
      setVersion((v) => v + 1);
    },
    [storageKey, deskView],
  );
  const [demoNow, setDemoNow] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    client.call('GET /api/demo/clock', {}).then(
      (c) => {
        if (!live) return;
        setFormatToday(c.now);
        said.current.today = c.now;
        setDemoNow(c.now);
      },
      () => undefined,
    );
    // C1: the company's "no usable PT" ratio for every ratio shown.
    client.call('GET /api/company/config', {}).then(
      (c) => {
        if (live) setNoUsablePtRatio(c.config.badPt.noUsablePtRatio);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client, version]);
  const value = useMemo(() => ({ client, mock, user, setUser, version, refresh: () => setVersion((v) => v + 1), demoNow, deskView }), [client, mock, user, setUser, version, demoNow, deskView]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApi(): ApiValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApi outside ApiProvider');
  return v;
}

export type Loaded<T> = { state: 'loading' } | { state: 'error'; error: Error } | { state: 'ok'; data: T; stale?: boolean };

/**
 * Loads one route; reloads when the arguments, the user or the version change. `skip` makes no
 * call and stays loading (the data came another way, e.g. with a bigger answer). `keep` (lists
 * with tabs and filters, layout review 11 Dec): when the arguments change, the last answer stays
 * on screen marked `stale` until the new one comes, so counts, filters and the table do not jump.
 */
export function useRoute<K extends RouteKey>(key: K, args: CallArgs<K>, opts?: { skip?: boolean; keep?: boolean }): Loaded<Api[K]['res']> {
  const skip = !!opts?.skip;
  const keep = !!opts?.keep;
  const { client, user, version } = useApi();
  const [res, setRes] = useState<Loaded<Api[K]['res']>>({ state: 'loading' });
  const dep = JSON.stringify(args);
  // What the shown data was loaded for. After a save only `version` moves: keep showing the data
  // while it reloads, so the screen (and the "Saved: …" line it just wrote) is not unmounted (R5).
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (skip) return;
    let live = true;
    const same = `${key}|${dep}|${user}`;
    if (loadedFor.current !== same) {
      const sameUser = loadedFor.current?.endsWith(`|${user}`) ?? false;
      loadedFor.current = same;
      setRes((was) => (keep && sameUser && was.state === 'ok' ? { ...was, stale: true } : { state: 'loading' }));
    }
    client.call(key, args).then(
      (data) => live && setRes({ state: 'ok', data }),
      (error: Error) => live && setRes({ state: 'error', error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, dep, user, version, skip]);
  return res;
}

/**
 * S1: the company this browser signed in to must be the one the server holds. Another company's
 * kept user (ids repeat across companies) is forgotten and the sign-in page opens. A browser that
 * signed in before the sign-in page existed keeps its user and learns the company.
 */
export function useCompanyGuard(userKey: string): void {
  const company = useRoute('GET /api/company', {});
  const id = company.state === 'ok' ? company.data.company.id : null;
  useEffect(() => {
    if (!id || isSimMode() || isDeskView() || isProduction()) return;
    const kept = rememberedCompany();
    if (!kept) rememberCompany(id);
    else if (kept !== id) {
      forgetSession(userKey);
      goToSignIn();
    }
  }, [id, userKey]);
}

/** S1: "Sign out": kept in the audit log, then the user of this app and the company are forgotten. */
export function useSignOut(userKey: string): () => Promise<void> {
  const { client } = useApi();
  return useCallback(async () => {
    await client.call(isProduction() ? 'POST /api/auth/logout' : 'POST /api/demo/sign-out', {}).catch(() => undefined);
    if (isProduction()) trackEvent('sign_out');
    else trackDemo('sign_out');
    forgetSession(userKey);
    goToSignIn(userKey === ME_USER_KEY ? 'me' : undefined);
  }, [client, userKey]);
}
