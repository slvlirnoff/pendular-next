import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { mockPage } from '../shared/console.js';
import { Faults, mountConsole, note, recorder, escapeHtml, publicMode, type Env, type Mock, type MockInfo } from '../shared/mock.js';
import { newId } from '../shared/log.js';
import { SWISSPASS_CONSOLE_JS } from './console.js';

/**
 * SwissPass login mock: an OpenID Connect provider (code flow with PKCE, RS256 ID tokens). Plaza receives
 * first name, last name, birth date, email and phone, nothing more (decided 16.12.2026). Sign-in is "pick a
 * demo person", no password. Real claim names come with SwissPass partner onboarding; adjust PROFILE_CLAIMS then.
 */

export interface Persona {
  sub: string;
  given_name: string;
  family_name: string;
  birthdate: string;
  email: string;
  phone_number: string;
  note?: string;
  created?: boolean;
  /** Public demo: the visitor (browser) this person belongs to; one visitor never sees another's people. */
  visitor?: string;
  /** Public demo: the stock demo person this one copies, with its own sub, for one visitor. */
  of?: string;
  /** Travel cards on the person's SwissPass (read with the travelcards scope, or by a partner's live check). */
  cards?: TravelCard[];
}

/** A travel card as the SwissPass mock answers it (its own format: Plaza maps it to the shared pass schema). */
export interface TravelCard {
  type: 'HALBTAX' | 'GA';
  cardNumber: string;
  /** GA only. */
  travelClass?: 1 | 2;
  validFrom: string;
  validTo: string;
  status: 'VALID' | 'CANCELLED';
}

type SpLang = 'en' | 'de' | 'fr' | 'it';
/** The sign-in page's words, by the ui_locales Plaza sends (the language on screen). */
const SP_TEXT: Record<SpLang, {
  bar: string; title: (client: string) => string; pick: (client: string, shares: string) => string; next: string; other: string; create: string; cancel: (client: string) => string;
  before: string; fill: string; pickOne: string; notPossible: string; fields: Record<'given_name' | 'family_name' | 'birthdate' | 'email' | 'phone_number', string>; cards: string; notes: Record<string, string>;
}> = {
  en: {
    bar: 'Simulated SwissPass login · no password asked', title: (c) => `Sign in to continue to ${c}`, pick: (c, sh) => `Pick who signs in. ${c} will receive their ${sh}.`, next: 'Continue', other: 'Someone else',
    create: 'Create and continue', cancel: (c) => `Cancel and go back to ${c}`, before: 'signed in before', fill: 'Fill in first name, last name, birth date and email.', pickOne: 'Pick a person.', notPossible: 'Sign-in not possible',
    fields: { given_name: 'first name', family_name: 'last name', birthdate: 'birth date', email: 'email', phone_number: 'phone' }, cards: 'travel cards (Half Fare, GA)', notes: {},
  },
  de: {
    bar: 'Simuliertes SwissPass-Login · ohne Passwort', title: (c) => `Anmelden und weiter zu ${c}`, pick: (c, sh) => `Wählen Sie, wer sich anmeldet. ${c} erhält: ${sh}.`, next: 'Weiter', other: 'Andere Person',
    create: 'Erstellen und weiter', cancel: (c) => `Abbrechen und zurück zu ${c}`, before: 'schon angemeldet', fill: 'Geben Sie Vorname, Nachname, Geburtsdatum und E-Mail ein.', pickOne: 'Wählen Sie eine Person.', notPossible: 'Anmeldung nicht möglich',
    fields: { given_name: 'Vorname', family_name: 'Nachname', birthdate: 'Geburtsdatum', email: 'E-Mail', phone_number: 'Telefon' }, cards: 'Reisekarten (Halbtax, GA)',
    notes: { 'sp-7d1c0a5e-anna': 'Halbtax', 'sp-3f92b6c1-luca': 'GA 2. Klasse', 'sp-a40e77d2-mia': 'Jugendliche, für Jugendtarife' },
  },
  fr: {
    bar: 'Connexion SwissPass simulée · sans mot de passe', title: (c) => `Se connecter pour continuer vers ${c}`, pick: (c, sh) => `Choisissez qui se connecte. ${c} recevra : ${sh}.`, next: 'Continuer', other: 'Une autre personne',
    create: 'Créer et continuer', cancel: (c) => `Annuler et revenir à ${c}`, before: 'connexion précédente', fill: 'Indiquez prénom, nom, date de naissance et e-mail.', pickOne: 'Choisissez une personne.', notPossible: 'Connexion impossible',
    fields: { given_name: 'prénom', family_name: 'nom', birthdate: 'date de naissance', email: 'e-mail', phone_number: 'téléphone' }, cards: 'abonnements (demi-tarif, AG)',
    notes: { 'sp-7d1c0a5e-anna': 'abonnement demi-tarif', 'sp-3f92b6c1-luca': 'AG 2e classe', 'sp-a40e77d2-mia': 'adolescente, pour les tarifs jeunes' },
  },
  it: {
    bar: 'Login SwissPass simulato · senza password', title: (c) => `Accedere per continuare su ${c}`, pick: (c, sh) => `Scelga chi accede. ${c} riceverà: ${sh}.`, next: 'Continua', other: 'Un’altra persona',
    create: 'Crea e continua', cancel: (c) => `Annulla e torna a ${c}`, before: 'accesso precedente', fill: 'Indichi nome, cognome, data di nascita ed e-mail.', pickOne: 'Scelga una persona.', notPossible: 'Accesso non possibile',
    fields: { given_name: 'nome', family_name: 'cognome', birthdate: 'data di nascita', email: 'e-mail', phone_number: 'telefono' }, cards: 'abbonamenti (metà-prezzo, AG)',
    notes: { 'sp-7d1c0a5e-anna': 'metà-prezzo', 'sp-3f92b6c1-luca': 'AG 2ª classe', 'sp-a40e77d2-mia': 'adolescente, per le tariffe giovani' },
  },
};
const spLang = (ui?: string): SpLang => {
  const l = (ui ?? '').split(/[\s,]+/)[0]!.slice(0, 2).toLowerCase();
  return l === 'de' || l === 'fr' || l === 'it' ? l : 'en';
};

const SEED_PERSONAS: Persona[] = [
  { sub: 'sp-7d1c0a5e-anna', given_name: 'Anna', family_name: 'Muster', birthdate: '1988-04-12', email: 'anna.muster@example.ch', phone_number: '+41 79 555 01 12', note: 'Half Fare travelcard',
    cards: [{ type: 'HALBTAX', cardNumber: '508-114-772', validFrom: '2026-03-01', validTo: '2027-02-28', status: 'VALID' }] },
  { sub: 'sp-3f92b6c1-luca', given_name: 'Luca', family_name: 'Bianchi', birthdate: '1995-09-03', email: 'luca.bianchi@example.ch', phone_number: '+41 78 555 02 34', note: 'GA travelcard, 2nd class',
    cards: [{ type: 'GA', travelClass: 2, cardNumber: '508-311-205', validFrom: '2026-06-01', validTo: '2027-05-31', status: 'VALID' }] },
  { sub: 'sp-a40e77d2-mia', given_name: 'Mia', family_name: 'Keller', birthdate: '2009-06-21', email: 'mia.keller@example.ch', phone_number: '+41 76 555 03 56', note: 'a teenager, for youth fares' },
];

export interface OidcClient { id: string; secret: string; name: string; redirectPrefixes: string[] }

function defaultClients(): OidcClient[] {
  const fromEnv = process.env.SWISSPASS_CLIENTS;
  if (fromEnv) return JSON.parse(fromEnv) as OidcClient[];
  return [{
    id: process.env.SWISSPASS_CLIENT_ID ?? 'plaza-demo',
    secret: process.env.SWISSPASS_CLIENT_SECRET ?? 'plaza-demo-secret',
    name: 'Plaza',
    redirectPrefixes: ['http://localhost:', 'http://127.0.0.1:', 'https://paths-demo.pwt.ch/'],
  }, {
    // Pocket, the wallet: a client of its own (its operator is not the shop's).
    id: 'pocket-demo',
    secret: 'pocket-demo-secret',
    name: 'Pocket',
    redirectPrefixes: ['http://localhost:', 'http://127.0.0.1:'],
  }];
}

const SCOPE_CLAIMS: Record<string, (keyof Persona)[]> = {
  profile: ['given_name', 'family_name', 'birthdate'],
  email: ['email'],
  phone: ['phone_number'],
};

interface CodeGrant {
  code: string; clientId: string; redirectUri: string; challenge?: string; method?: string; nonce?: string;
  scope: string[]; sub: string; basket?: string; expires: number; authTime: number; used?: boolean;
}
interface AccessToken { token: string; sub: string; scope: string[]; clientId: string; expires: number; basket?: string }

export interface SignIn {
  at: string; sub: string; name: string; clientId: string; scope: string[]; basket?: string;
  outcome: 'code issued' | 'tokens issued' | 'cancelled';
  idTokenHeader?: unknown; idTokenPayload?: unknown; claimsSent?: Record<string, unknown>;
}

export function createSwissPass(info: MockInfo): Mock {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = `sp-mock-${createHash('sha256').update(createPublicKey(privateKey).export({ format: 'der', type: 'spki' })).digest('hex').slice(0, 12)}`;
  let personas: Persona[] = [];
  let codes = new Map<string, CodeGrant>();
  let tokens = new Map<string, AccessToken>();
  let signIns: SignIn[] = [];
  const clients = defaultClients();
  const faults = new Faults([
    { name: 'sign_in_cancelled', label: 'Sign-in cancelled', kind: 'bool', default: false },
    { name: 'token_error', label: 'Token endpoint fails', kind: 'bool', default: false },
    // The issuer cancelled the travel cards (a GA given back, a Half Fare not paid): every partner reading them sees it.
    { name: 'card_cancelled', label: 'Travel cards cancelled', kind: 'bool', default: false },
  ]);

  function reset() {
    personas = SEED_PERSONAS.map((p) => ({ ...p, ...(p.cards ? { cards: p.cards.map((x) => ({ ...x })) } : {}) }));
    codes = new Map();
    tokens = new Map();
    signIns = [];
    faults.reset();
  }
  reset();

  const app = new Hono<Env>();
  const mock: Mock = { info, app, faults, reset, state: (basket) => state(basket) };
  app.use('*', recorder('swisspass', (p) => p.startsWith('/console') || p === '/favicon.ico' || p === '/.well-known/openid-configuration' || p === '/jwks'));
  mountConsole(app, () => mock, SWISSPASS_CONSOLE_JS);

  const iss = info.publicUrl;
  // Relative: behind Caddy the mock lives under /partners/<name>/, so /console would leave it.
  app.get('/', (c) => c.redirect('console'));
  app.get('/.well-known/openid-configuration', (c) => c.json({
    issuer: iss,
    authorization_endpoint: `${iss}/authorize`,
    token_endpoint: `${iss}/token`,
    userinfo_endpoint: `${iss}/userinfo`,
    jwks_uri: `${iss}/jwks`,
    end_session_endpoint: `${iss}/logout`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    scopes_supported: ['openid', 'profile', 'email', 'phone', 'travelcards'],
    claims_supported: ['sub', 'iss', 'aud', 'exp', 'iat', 'auth_time', 'nonce', 'given_name', 'family_name', 'birthdate', 'email', 'phone_number'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
  }));
  app.get('/jwks', (c) => c.json({ keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid, use: 'sig', alg: 'RS256' }] }));

  function oauthError(redirectUri: string, error: string, state?: string, description?: string) {
    const u = new URL(redirectUri);
    u.searchParams.set('error', error);
    if (description) u.searchParams.set('error_description', description);
    if (state) u.searchParams.set('state', state);
    return u.toString();
  }

  function checkAuthorize(q: Record<string, string | undefined>): { client?: OidcClient; error?: string } {
    const client = clients.find((x) => x.id === q.client_id);
    if (!client) return { error: 'Unknown client_id.' };
    if (!q.redirect_uri || !client.redirectPrefixes.some((p) => q.redirect_uri!.startsWith(p))) return { error: 'redirect_uri is not registered for this client.' };
    return { client };
  }

  app.get('/authorize', (c) => {
    const q = c.req.query();
    const basket = q.demo_basket;
    const { client, error } = checkAuthorize(q);
    if (!client) {
      c.set('summary', `Sign-in refused: ${error}`);
      return c.html(page(`<h1>${SP_TEXT[spLang(q.ui_locales)].notPossible}</h1><p class="err">${escapeHtml(error)}</p>`, spLang(q.ui_locales)), 400);
    }
    if (q.response_type !== 'code') return c.redirect(oauthError(q.redirect_uri!, 'unsupported_response_type', q.state));
    const scope = (q.scope ?? '').split(/\s+/).filter(Boolean);
    if (!scope.includes('openid')) return c.redirect(oauthError(q.redirect_uri!, 'invalid_scope', q.state, 'openid is required'));
    if (!q.code_challenge || (q.code_challenge_method ?? 'plain') !== 'S256') return c.redirect(oauthError(q.redirect_uri!, 'invalid_request', q.state, 'PKCE with S256 is required'));
    if (faults.on('sign_in_cancelled')) {
      signIns.push({ at: new Date().toISOString(), sub: '', name: '(nobody)', clientId: client.id, scope, basket, outcome: 'cancelled' });
      c.set('summary', 'Sign-in cancelled (fault switch): sent back to Plaza with access_denied');
      return c.redirect(oauthError(q.redirect_uri!, 'access_denied', q.state, 'The user cancelled the sign-in'));
    }
    const remembered = getCookie(c, 'sp_mock_session');
    c.set('summary', `Sign-in page shown for ${client.name}`);
    return c.html(signInPage(client, q, scope, remembered, basket, undefined, visitorOf(c)));
  });

  app.post('/authorize', async (c) => {
    const f = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    const basket = f.demo_basket || undefined;
    if (basket) c.set('basket', basket);
    const { client, error } = checkAuthorize(f);
    if (!client) return c.html(page(`<h1>${SP_TEXT[spLang(f.ui_locales)].notPossible}</h1><p class="err">${escapeHtml(error)}</p>`, spLang(f.ui_locales)), 400);
    if (f.action === 'cancel') {
      signIns.push({ at: new Date().toISOString(), sub: '', name: '(nobody)', clientId: client.id, scope: [], basket, outcome: 'cancelled' });
      c.set('summary', 'The customer cancelled the sign-in');
      return c.redirect(oauthError(f.redirect_uri!, 'access_denied', f.state, 'The user cancelled the sign-in'));
    }
    let persona: Persona | undefined;
    if (f.action === 'create') {
      const missing = ['given_name', 'family_name', 'birthdate', 'email'].filter((k) => !f[k]?.trim());
      if (missing.length || !/^\d{4}-\d{2}-\d{2}$/.test(f.birthdate ?? '')) {
        return c.html(signInPage(client, f, (f.scope ?? '').split(/\s+/), undefined, basket, 'fill', visitorOf(c)), 400);
      }
      persona = {
        sub: newId('sp-new-', 10), given_name: f.given_name!.trim(), family_name: f.family_name!.trim(), birthdate: f.birthdate!,
        email: f.email!.trim(), phone_number: (f.phone_number ?? '').trim(), created: true,
        ...(publicMode() ? { visitor: visitorOf(c) } : {}),
      };
      personas.push(persona);
    } else {
      const picked = personas.find((p) => p.sub === f.persona && !p.of && (!p.visitor || p.visitor === visitorOf(c)));
      persona = picked && publicMode() && !picked.visitor ? ownCopy(picked, visitorOf(c)) : picked;
    }
    if (!persona) return c.html(signInPage(client, f, (f.scope ?? '').split(/\s+/), undefined, basket, 'pickOne', visitorOf(c)), 400);
    const code = newId('spc_', 24);
    const scope = (f.scope ?? 'openid').split(/\s+/).filter(Boolean);
    codes.set(code, {
      code, clientId: client.id, redirectUri: f.redirect_uri!, challenge: f.code_challenge, method: f.code_challenge_method, nonce: f.nonce || undefined,
      scope, sub: persona.sub, basket, expires: Date.now() + 120_000, authTime: Math.floor(Date.now() / 1000),
    });
    signIns.push({ at: new Date().toISOString(), sub: persona.sub, name: `${persona.given_name} ${persona.family_name}`, clientId: client.id, scope, basket, outcome: 'code issued' });
    setCookie(c, 'sp_mock_session', persona.sub, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 8 * 3600 });
    const u = new URL(f.redirect_uri!);
    u.searchParams.set('code', code);
    if (f.state) u.searchParams.set('state', f.state);
    c.set('summary', `${persona.given_name} ${persona.family_name} signed in${persona.created ? ' (new demo person)' : ''}; code sent back to ${client.name}`);
    return c.redirect(u.toString(), 302);
  });

  function clientAuth(authHeader: string | undefined, body: Record<string, string>): OidcClient | undefined {
    let id = body.client_id;
    let secret = body.client_secret;
    if (authHeader?.startsWith('Basic ')) {
      const [a, b] = Buffer.from(authHeader.slice(6), 'base64').toString().split(':');
      id = decodeURIComponent(a ?? '');
      secret = decodeURIComponent(b ?? '');
    }
    return clients.find((x) => x.id === id && x.secret === secret);
  }

  app.post('/token', async (c) => {
    const body = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    const client = clientAuth(c.req.header('authorization'), body);
    const fail = (error: string, description: string, status = 400) => {
      c.set('summary', `Token refused: ${description}`);
      return c.json({ error, error_description: description }, status as 400);
    };
    if (!client) return fail('invalid_client', 'Client id or secret is wrong', 401);
    if (faults.on('token_error')) return fail('server_error', 'Token endpoint fails (fault switch)', 500);
    if (body.grant_type !== 'authorization_code') return fail('unsupported_grant_type', 'Only authorization_code');
    const g = codes.get(body.code ?? '');
    if (!g || g.used || g.expires < Date.now() || g.clientId !== client.id) return fail('invalid_grant', 'Code unknown, used or expired');
    if (g.basket) c.set('basket', g.basket);
    if (body.redirect_uri !== g.redirectUri) return fail('invalid_grant', 'redirect_uri differs from the one in the sign-in');
    const verifier = body.code_verifier ?? '';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (!g.challenge || challenge !== g.challenge) return fail('invalid_grant', 'PKCE code_verifier does not match');
    g.used = true;
    const persona = personas.find((p) => p.sub === g.sub)!;
    const claims = claimsFor(persona, g.scope);
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT', kid };
    const payload = { iss, sub: persona.sub, aud: client.id, iat: now, exp: now + 3600, auth_time: g.authTime, ...(g.nonce ? { nonce: g.nonce } : {}), ...claims };
    const idToken = jwt(header, payload, privateKey);
    const access = newId('spat_', 32);
    tokens.set(access, { token: access, sub: persona.sub, scope: g.scope, clientId: client.id, expires: Date.now() + 3600_000, basket: g.basket });
    const s = [...signIns].reverse().find((x: SignIn) => x.sub === persona.sub && x.outcome === 'code issued');
    if (s) Object.assign(s, { outcome: 'tokens issued', idTokenHeader: header, idTokenPayload: payload, claimsSent: claims });
    c.set('summary', `Tokens issued to ${client.name}: ${persona.given_name} ${persona.family_name}, sharing ${Object.keys(claims).map(claimLabel).join(', ')}`);
    return c.json({ access_token: access, token_type: 'Bearer', expires_in: 3600, id_token: idToken, scope: g.scope.join(' ') });
  });

  const userinfo = (c: import('hono').Context<Env>) => {
    const h = c.req.header('authorization') ?? '';
    const t = tokens.get(h.replace(/^Bearer\s+/i, ''));
    if (!t || t.expires < Date.now()) {
      c.set('summary', 'Userinfo refused: access token unknown or expired');
      c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
      return c.json({ error: 'invalid_token' }, 401);
    }
    if (t.basket) c.set('basket', t.basket);
    const persona = personas.find((p) => p.sub === t.sub)!;
    const claims = { sub: persona.sub, ...claimsFor(persona, t.scope) };
    c.set('summary', `Profile sent: ${persona.given_name} ${persona.family_name}`);
    return c.json(claims);
  };
  app.get('/userinfo', userinfo);
  app.post('/userinfo', userinfo);

  /**
   * Travel cards (not OpenID Connect; a SwissPass partner interface of the mock): the person's Half Fare and GA.
   * With the person's access token (scope travelcards), or by a partner's live check with its client credentials
   * and the person's sub (the partner already holds it from the sign-in). The fault card_cancelled cancels them.
   */
  const cardsOf = (c: import('hono').Context<Env>, p: Persona) => {
    const off = faults.on('card_cancelled', c.get('basket'));
    const cards = (p.cards ?? []).map((x) => (off ? { ...x, status: 'CANCELLED' as const } : x));
    c.set('summary', `Travel cards sent: ${p.given_name} ${p.family_name}, ${cards.length ? cards.map((x) => `${x.type === 'GA' ? `GA ${x.travelClass ?? 2}` : 'Half Fare'} ${x.status.toLowerCase()}`).join(', ') : 'none'}`);
    return c.json({ sub: p.sub, travelCards: cards });
  };
  app.get('/api/travel-cards', (c) => {
    const t = tokens.get((c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, ''));
    if (!t || t.expires < Date.now() || !t.scope.includes('travelcards')) {
      c.set('summary', 'Travel cards refused: no access token with the travelcards scope');
      return c.json({ error: 'invalid_token' }, 401);
    }
    if (t.basket) c.set('basket', t.basket);
    return cardsOf(c, personas.find((p) => p.sub === t.sub)!);
  });
  app.get('/api/customers/:sub/travel-cards', (c) => {
    const client = clientAuth(c.req.header('authorization'), {});
    if (!client) {
      c.set('summary', 'Travel cards refused: client id or secret is wrong');
      return c.json({ error: 'invalid_client' }, 401);
    }
    const p = personas.find((x) => x.sub === c.req.param('sub'));
    if (!p) return c.json({ error: 'not_found' }, 404);
    return cardsOf(c, p);
  });

  app.get('/logout', (c) => {
    deleteCookie(c, 'sp_mock_session', { path: '/' });
    const back = c.req.query('post_logout_redirect_uri');
    c.set('summary', 'Signed out of SwissPass');
    if (back && clients.some((cl) => cl.redirectPrefixes.some((p) => back.startsWith(p)))) {
      const u = new URL(back);
      const st = c.req.query('state');
      if (st) u.searchParams.set('state', st);
      return c.redirect(u.toString());
    }
    return c.html(page('<h1>Signed out</h1><p>You are signed out of the SwissPass mock.</p>'));
  });

  function state(basket?: string) {
    return {
      personas: personas.filter((p) => !p.of && !p.visitor),
      signIns: signIns.filter((s) => !basket || s.basket === basket).slice(-50).reverse(),
      clients: clients.map((x) => ({ id: x.id, name: x.name, redirectPrefixes: x.redirectPrefixes })),
      issuer: iss,
    };
  }

  function page(body: string, lang: SpLang = 'en') {
    return mockPage({ title: 'SwissPass login', imitates: 'the SwissPass login · no password asked', bar: SP_TEXT[lang].bar, lang, body });
  }

  /**
   * Public demo: each browser gets a visitor id (cookie on the mock), and a stock demo person picked there becomes that
   * visitor's own copy (same name and profile, own sub), so Plaza keeps one visitor's orders and travellers apart from
   * another's who picked the same person. Outside public mode everyone shares the stock people (tests, local work).
   */
  function visitorOf(c: Context<Env>): string | undefined {
    if (!publicMode()) return undefined;
    let v = getCookie(c, 'sp_mock_visitor');
    if (!v || !/^[a-z0-9]{8,32}$/.test(v)) {
      v = newId('', 12);
      setCookie(c, 'sp_mock_visitor', v, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 365 * 24 * 3600 });
    }
    return v;
  }
  const visitorTag = (v: string) => createHash('sha256').update(`visitor:${v}`).digest('hex').slice(0, 12);
  function ownCopy(p: Persona, visitor: string | undefined): Persona {
    if (!visitor) return p;
    // A hash of the visitor id, not the id: the sub travels on (Plaza, its admin), the cookie must not.
    const sub = `${p.sub}-${visitorTag(visitor)}`;
    let copy = personas.find((x) => x.sub === sub);
    if (!copy) {
      copy = { ...p, sub, of: p.sub, visitor };
      personas.push(copy);
    }
    return copy;
  }

  function signInPage(client: OidcClient, q: Record<string, string | undefined>, scope: string[], remembered: string | undefined, basket?: string, err?: 'fill' | 'pickOne', visitor?: string) {
    const w = SP_TEXT[spLang(q.ui_locales)];
    const shares = [...[...new Set(scope.flatMap((s) => SCOPE_CLAIMS[s] ?? []))].map((k) => w.fields[k as keyof typeof w.fields] ?? k), ...(scope.includes('travelcards') ? [w.cards] : [])];
    const hidden = ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge', 'code_challenge_method', 'demo_basket', 'ui_locales']
      .map((k) => (q[k] ? `<input type="hidden" name="${k}" value="${escapeHtml(q[k])}">` : '')).join('') + `<input type="hidden" name="scope" value="${escapeHtml(scope.join(' '))}">`;
    void basket;
    // The stock people and this visitor's own new ones; a copy counts as its stock person.
    const shown = personas.filter((p) => !p.of && (!p.visitor || p.visitor === visitor));
    const isRemembered = (p: Persona) => !!remembered && (p.sub === remembered || (!!visitor && `${p.sub}-${visitorTag(visitor)}` === remembered));
    const first = shown.find(isRemembered) ?? shown[0]!;
    const note = (p: Persona) => w.notes[p.sub] ?? p.note;
    const picks = shown.map((p) => `<label class="pick"><input type="radio" name="persona" value="${escapeHtml(p.sub)}"${p.sub === first.sub ? ' checked' : ''}>
      <b>${escapeHtml(p.given_name)} ${escapeHtml(p.family_name)}</b><span class="tab">${p.birthdate.slice(0, 4)}</span>
      <span>${escapeHtml(p.email)}${note(p) ? ` · ${escapeHtml(note(p)!)}` : ''}${isRemembered(p) ? ` · ${w.before}` : ''}</span></label>`).join('');
    const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
    return page(`
      <div><div class="lbl">SwissPass</div><h1>${escapeHtml(w.title(client.name))}</h1></div>
      <p class="muted">${escapeHtml(w.pick(client.name, shares.join(', ')))}</p>
      ${err ? `<p class="err">${escapeHtml(w[err])}</p>` : ''}
      <form method="post" action="${iss}/authorize" style="display:grid;gap:8px">${hidden}${picks}
        <button class="cta" name="action" value="pick" type="submit">${w.next}</button>
      </form>
      <details><summary class="btn" style="width:100%">${w.other}</summary>
        <form method="post" action="${iss}/authorize" style="display:grid;gap:10px;margin-top:12px">${hidden}
          <label class="field">${cap(w.fields.given_name)}<input name="given_name" autocomplete="off" required></label>
          <label class="field">${cap(w.fields.family_name)}<input name="family_name" autocomplete="off" required></label>
          <label class="field">${cap(w.fields.birthdate)}<input name="birthdate" type="date" required></label>
          <label class="field">${cap(w.fields.email)}<input name="email" type="email" required></label>
          <label class="field">${cap(w.fields.phone_number)}<input name="phone_number" type="tel"></label>
          <button class="cta" name="action" value="create" type="submit">${w.create}</button>
        </form></details>
      <form method="post" action="${iss}/authorize">${hidden}<button class="cta ghost" name="action" value="cancel" type="submit">${escapeHtml(w.cancel(client.name))}</button></form>`, spLang(q.ui_locales));
  }

  return mock;
}

function claimsFor(p: Persona, scope: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of scope) for (const k of SCOPE_CLAIMS[s] ?? []) if (p[k]) out[k] = String(p[k]);
  return out;
}

function claimLabel(k: string): string {
  return ({ given_name: 'first name', family_name: 'last name', birthdate: 'birth date', email: 'email', phone_number: 'phone' } as Record<string, string>)[k] ?? k;
}

function jwt(header: object, payload: object, key: KeyObject): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${enc(header)}.${enc(payload)}`;
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`;
}

