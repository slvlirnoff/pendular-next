# Production mode (one real company)

Split of 14 Dec 2026: the same code runs the demo (default) or one real company. The API decides with
`PARKING_MODE`; the apps ask `GET /api/health` (`mode`, `signIn`) before they render.

| | Demo (`PARKING_MODE` unset or `demo`) | Production (`PARKING_MODE=production`) |
|---|---|---|
| Who is signed in | `X-Demo-User` / `?as=`, demo sign-in page with demo companies | Session cookie `pendular_session` (HttpOnly, SameSite=Lax, Secure when `PARKING_PUBLIC_URL` is https or behind TLS, 12 h). `X-Demo-User` and `?as=` are ignored |
| Sign-in | e-mail only, simulated company sign-in | Company sign-in (OpenID Connect, Infomaniak) and/or password |
| Demo routes | all | 404, except `GET /api/demo/clock` and `GET /api/demo/users` (desk only, desk user names) |
| Clock | demo clock, moved by the desk | real time, a tick a minute runs what is due |
| Start | Demo SA (world year run) | blank company, no user: run the bootstrap |
| Recorded data | Demo SA recordings as fallback | none (live sources only: `PARKING_LIVE_API_URL`) |
| Apps | role switcher, clock, demo box, `?sim=1`, `?mock=1` | none of them |

## Security notes

- Browser writes (any method but GET/HEAD/OPTIONS) must come from this site: an `Origin` (or, without one,
  `Sec-Fetch-Site`) from elsewhere gets 403 `crossSite`. This covers sibling sites on the same domain, which
  SameSite=Lax lets through, and sign-in forms posted from another site. Scripts send neither header.
- Sign-out revokes that session; setting a password ends the person's other sessions. Both are kept in
  memory until the sessions would expire (12 h): a restart forgets them.

## Environment (API)

| Variable | |
|---|---|
| `PARKING_MODE=production` | |
| `PARKING_DATABASE_URL` | Postgres (migrations run at start). Without it the company lives in memory (warning) |
| `PARKING_SESSION_SECRET` | 32+ characters, random. The API does not start without it |
| `PARKING_ADMIN_TOKEN` | 24+ characters. Opens `/api/admin/*` for the bootstrap; unset = no admin route |
| `PARKING_PUBLIC_URL` | e.g. `https://pendular.pathworkstech.ch` (set-password links, SSO redirect) |
| `PARKING_TRUST_PROXY=1` | behind Caddy/nginx: trust `X-Forwarded-Proto` (Secure cookie) and the last `X-Forwarded-For` entry (rate limit) |
| `PARKING_ME_BASE` / `PARKING_DESK_BASE` | `/` and `/desk/` (where the API sends people after sign-in) |
| `PARKING_FILES_DIR`, `PARKING_AUDIT_KEY` | as in the demo |
| `PARKING_LIVE_API_URL` | Paths/Pareto/Prism API for commutes and trips |
| `PARKING_OIDC_CLIENT_ID`, `PARKING_OIDC_CLIENT_SECRET` | company sign-in; both set = on |
| `PARKING_OIDC_ISSUER` | default `https://login.infomaniak.com` (endpoints from its `/.well-known/openid-configuration`) |
| `PARKING_OIDC_AUTHORIZE_URL`, `_TOKEN_URL`, `_USERINFO_URL` | all three instead of discovery (Infomaniak: `https://login.infomaniak.com/authorize`, `/token`, `/oauth2/userinfo`) |
| `PARKING_OIDC_DOMAINS` | e.g. `pathworkstech.ch`: the sign-in page shows one e-mail field; an address of these domains goes to the company sign-in (typed address passed as `login_hint`), any other asks for the password. Unset: a "Sign in with …" button |
| `PARKING_OIDC_SCOPES` | default `openid email profile` |
| `PARKING_OIDC_LABEL` | button text, default `Infomaniak` |
| `PARKING_PASSWORD_LOGIN=0` | company sign-in only |

**Redirect URI to register at the provider:** `<PARKING_PUBLIC_URL>/api/auth/sso/callback`, e.g.
`https://pendular.pathworkstech.ch/api/auth/sso/callback`. Flow: authorization code with PKCE (S256), client
secret on the token call (HTTP Basic and form), e-mail read from userinfo (`email_verified: false` refused).
The e-mail must match a desk user's or an employee's e-mail in the tool.

## Builds (apps)

`VITE_PARKING_MOCK=0` (mock mode and the demo seed left out of the bundle), `VITE_ME_URL=/`,
`VITE_DESK_URL=/desk/`, and the Vite `base` of each app (`PARKING_ME_BASE=/`, `PARKING_DESK_BASE=/desk/`).

## Bootstrap

`PARKING_ADMIN_TOKEN=… node apps/parking-api/scripts/bootstrap.mjs company.json [--api URL] [--links]`

Idempotent. `company.json` (never in git: real names, e-mails and addresses) names the company, its modules
(PathWorks Tech: `{"parking": false, "fleet": false, "carpool": false, "travelExpense": true}`), the office
(address, lat, lon) and the people. Each person is an employee; `"desk": "mobilityManager"` also makes them a
desk user linked to their employee record: one sign-in, "My app" in the desk and "Open the mobility desk" in
the app, and they never decide their own file (the other desk user does). `--links` prints a one-time
set-password link per person (72 h); not needed with the company sign-in.
See `scripts/company.example.json`.
