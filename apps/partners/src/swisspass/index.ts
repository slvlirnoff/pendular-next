import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { mockPage } from '../shared/console.js';
import { Faults, mountConsole, note, recorder, escapeHtml, publicMode, type Env, type Mock, type MockInfo } from '../shared/mock.js';
import { newId } from '../shared/log.js';
import { SWISSPASS_CONSOLE_JS } from './console.js';
import { demoHelper, DEMO_HELPER_CSS, DEMO_HELPER_JS, HELPER_CHROME } from '../shared/demoHelper.js';

/**
 * SwissPass login mock: an OpenID Connect provider (code flow with PKCE, RS256 ID tokens). Plaza receives
 * first name, last name, birth date, email and phone, nothing more (decided 16.12.2026). Sign-in is a demo
 * person's e-mail and the shared demo password ("demo"); a demo helper beside the page fills it. Real claim names come with SwissPass partner onboarding; adjust PROFILE_CLAIMS then.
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
/** Every demo account's password (the helper types it; the page says so). */
export const DEMO_PASSWORD = 'demo';
type HelperWords = { title: string; intro: string; auto: string; foot: string; group: string; newTitle: string; newMeta: string };
/** The sign-in page's words, by the ui_locales Plaza sends (the language on screen). */
const SP_TEXT: Record<SpLang, {
  bar: string; forClient: (client: string) => string; email: string; password: string; next: string; login: string; change: string; forgot: string; forgotNote: string;
  noAccount: string; register: string; shares: (client: string, shares: string) => string; create: string; cancel: (client: string) => string;
  wrong: string; taken: string; fill: string; pickOne: string; notPossible: string; fields: Record<'given_name' | 'family_name' | 'birthdate' | 'email' | 'phone_number', string>; cards: string; notes: Record<string, string>;
  helper: HelperWords;
}> = {
  en: {
    bar: 'Simulated SwissPass login · demo accounts only · never enter your real password', forClient: (c) => `Log in to continue to ${c}`, email: 'E-mail', password: 'Password', next: 'Continue', login: 'Log in', change: 'Change',
    forgot: 'Forgotten password?', forgotNote: 'Every demo account uses the password “demo”.', noAccount: 'No customer account yet?', register: 'Register now', shares: (c, sh) => `${c} will receive: ${sh}.`,
    create: 'Create and continue', cancel: (c) => `Cancel and go back to ${c}`, wrong: 'E-mail or password not recognised.', taken: 'This e-mail already has a demo account: log in with it.', fill: 'Fill in first name, last name, birth date and e-mail.', pickOne: 'Pick a person.', notPossible: 'Sign-in not possible',
    fields: { given_name: 'first name', family_name: 'last name', birthdate: 'birth date', email: 'e-mail', phone_number: 'phone' }, cards: 'travel cards (Half Fare, GA)', notes: {},
    helper: { title: 'Fill the form as a demo person', intro: 'Not part of SwissPass. It types into the e-mail and password steps; you still press Log in.', auto: 'Log in right after filling', foot: 'Demo password for every account: demo', group: 'Or', newTitle: 'A new demo person', newMeta: 'Random name, empty account' },
  },
  de: {
    bar: 'Simuliertes SwissPass-Login · nur Demokonten · nie Ihr echtes Passwort eingeben', forClient: (c) => `Anmelden und weiter zu ${c}`, email: 'E-Mail', password: 'Passwort', next: 'Weiter', login: 'Anmelden', change: 'Ändern',
    forgot: 'Passwort vergessen?', forgotNote: 'Alle Demokonten haben das Passwort «demo».', noAccount: 'Noch kein Kundenkonto?', register: 'Jetzt registrieren', shares: (c, sh) => `${c} erhält: ${sh}.`,
    create: 'Erstellen und weiter', cancel: (c) => `Abbrechen und zurück zu ${c}`, wrong: 'E-Mail oder Passwort nicht erkannt.', taken: 'Diese E-Mail hat schon ein Demokonto: melden Sie sich damit an.', fill: 'Geben Sie Vorname, Nachname, Geburtsdatum und E-Mail ein.', pickOne: 'Wählen Sie eine Person.', notPossible: 'Anmeldung nicht möglich',
    fields: { given_name: 'Vorname', family_name: 'Nachname', birthdate: 'Geburtsdatum', email: 'E-Mail', phone_number: 'Telefon' }, cards: 'Reisekarten (Halbtax, GA)',
    notes: { 'sp-7d1c0a5e-anna': 'Halbtax', 'sp-3f92b6c1-luca': 'GA 2. Klasse', 'sp-a40e77d2-mia': 'Jugendliche, für Jugendtarife' },
    helper: { title: 'Formular als Demoperson ausfüllen', intro: 'Nicht Teil von SwissPass. Füllt E-Mail und Passwort aus; Anmelden drücken Sie selbst.', auto: 'Nach dem Ausfüllen gleich anmelden', foot: 'Demopasswort für alle Konten: demo', group: 'Oder', newTitle: 'Neue Demoperson', newMeta: 'Zufälliger Name, leeres Konto' },
  },
  fr: {
    bar: 'Connexion SwissPass simulée · comptes de démo uniquement · ne saisissez jamais votre vrai mot de passe', forClient: (c) => `Se connecter pour continuer vers ${c}`, email: 'E-mail', password: 'Mot de passe', next: 'Continuer', login: 'Se connecter', change: 'Modifier',
    forgot: 'Mot de passe oublié ?', forgotNote: 'Tous les comptes de démo ont le mot de passe « demo ».', noAccount: 'Pas encore de compte client ?', register: 'S’inscrire maintenant', shares: (c, sh) => `${c} recevra : ${sh}.`,
    create: 'Créer et continuer', cancel: (c) => `Annuler et revenir à ${c}`, wrong: 'E-mail ou mot de passe non reconnu.', taken: 'Cet e-mail a déjà un compte de démo : connectez-vous avec.', fill: 'Indiquez prénom, nom, date de naissance et e-mail.', pickOne: 'Choisissez une personne.', notPossible: 'Connexion impossible',
    fields: { given_name: 'prénom', family_name: 'nom', birthdate: 'date de naissance', email: 'e-mail', phone_number: 'téléphone' }, cards: 'abonnements (demi-tarif, AG)',
    notes: { 'sp-7d1c0a5e-anna': 'abonnement demi-tarif', 'sp-3f92b6c1-luca': 'AG 2e classe', 'sp-a40e77d2-mia': 'adolescente, pour les tarifs jeunes' },
    helper: { title: 'Remplir comme une personne de démo', intro: 'Ne fait pas partie de SwissPass. Remplit l’e-mail et le mot de passe ; vous appuyez vous-même sur Se connecter.', auto: 'Se connecter juste après', foot: 'Mot de passe de démo pour tous les comptes : demo', group: 'Ou', newTitle: 'Une nouvelle personne de démo', newMeta: 'Nom au hasard, compte vide' },
  },
  it: {
    bar: 'Login SwissPass simulato · solo conti demo · non inserisca mai la sua vera password', forClient: (c) => `Accedere per continuare su ${c}`, email: 'E-mail', password: 'Password', next: 'Continua', login: 'Accedi', change: 'Modifica',
    forgot: 'Password dimenticata?', forgotNote: 'Tutti i conti demo hanno la password «demo».', noAccount: 'Non ha ancora un conto cliente?', register: 'Registrati ora', shares: (c, sh) => `${c} riceverà: ${sh}.`,
    create: 'Crea e continua', cancel: (c) => `Annulla e torna a ${c}`, wrong: 'E-mail o password non riconosciute.', taken: 'Questa e-mail ha già un conto demo: acceda con essa.', fill: 'Indichi nome, cognome, data di nascita ed e-mail.', pickOne: 'Scelga una persona.', notPossible: 'Accesso non possibile',
    fields: { given_name: 'nome', family_name: 'cognome', birthdate: 'data di nascita', email: 'e-mail', phone_number: 'telefono' }, cards: 'abbonamenti (metà-prezzo, AG)',
    notes: { 'sp-7d1c0a5e-anna': 'metà-prezzo', 'sp-3f92b6c1-luca': 'AG 2ª classe', 'sp-a40e77d2-mia': 'adolescente, per le tariffe giovani' },
    helper: { title: 'Compilare come persona demo', intro: 'Non fa parte di SwissPass. Compila e-mail e password; preme lei Accedi.', auto: 'Accedere subito dopo', foot: 'Password demo per tutti i conti: demo', group: 'Oppure', newTitle: 'Una nuova persona demo', newMeta: 'Nome a caso, conto vuoto' },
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
      // The page's register form sends reg_email (its log-in step owns "email"); scripts may send email.
      if (f.reg_email !== undefined) f.email = f.reg_email;
      const missing = ['given_name', 'family_name', 'birthdate', 'email'].filter((k) => !f[k]?.trim());
      if (missing.length || !/^\d{4}-\d{2}-\d{2}$/.test(f.birthdate ?? '')) {
        return c.html(signInPage(client, f, (f.scope ?? '').split(/\s+/), undefined, basket, 'fill', visitorOf(c)), 400);
      }
      // An e-mail that already has a demo account: log in with it instead (else the new person could never log in).
      if (shownTo(visitorOf(c)).some((p) => p.email.toLowerCase() === f.email!.trim().toLowerCase())) {
        return c.html(signInPage(client, { ...f, email: f.email!.trim() }, (f.scope ?? '').split(/\s+/), undefined, basket, 'taken', visitorOf(c)), 400);
      }
      persona = {
        sub: newId('sp-new-', 10), given_name: f.given_name!.trim(), family_name: f.family_name!.trim(), birthdate: f.birthdate!,
        email: f.email!.trim(), phone_number: (f.phone_number ?? '').trim(), created: true,
        ...(publicMode() ? { visitor: visitorOf(c) } : {}),
      };
      personas.push(persona);
    } else if (f.action === 'login') {
      // E-mail and password: any demo person (or one this visitor created) with the demo password.
      const email = (f.email ?? '').trim().toLowerCase();
      const found = email ? shownTo(visitorOf(c)).find((p) => p.email.toLowerCase() === email) : undefined;
      if (!found || f.password !== DEMO_PASSWORD) {
        c.set('summary', 'Log-in refused: e-mail or password not recognised');
        return c.html(signInPage(client, f, (f.scope ?? '').split(/\s+/), undefined, basket, 'wrong', visitorOf(c)), 400);
      }
      persona = publicMode() && !found.visitor ? ownCopy(found, visitorOf(c)) : found;
    } else {
      // Scripts and tests pick a person by sub (no form on the page does this any more).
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
    const sub = c.req.param('sub');
    // A public-demo visitor's copy of a stock person who has not signed in yet (Plaza seeds the visitor's Luca with
    // their Anna): the stock person's cards, under the copy's sub.
    const stock = personas.find((x) => !x.of && !x.visitor && sub.startsWith(`${x.sub}-`) && /^[0-9a-f]{12}$/.test(sub.slice(x.sub.length + 1)));
    const p = personas.find((x) => x.sub === sub) ?? (stock ? { ...stock, sub } : undefined);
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
    return mockPage({ title: 'SwissPass login', imitates: 'the SwissPass login', bar: SP_TEXT[lang].bar, lang, body });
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

  /** The people a visitor can log in as: the stock demo people and the visitor's own new ones (a copy counts as its stock person). */
  function shownTo(visitor?: string) {
    return personas.filter((p) => !p.of && (!p.visitor || p.visitor === visitor));
  }

  function signInPage(client: OidcClient, q: Record<string, string | undefined>, scope: string[], remembered: string | undefined, basket?: string, err?: 'fill' | 'pickOne' | 'wrong' | 'taken', visitor?: string) {
    const lang = spLang(q.ui_locales);
    const w = SP_TEXT[lang];
    const shares = [...[...new Set(scope.flatMap((s) => SCOPE_CLAIMS[s] ?? []))].map((k) => w.fields[k as keyof typeof w.fields] ?? k), ...(scope.includes('travelcards') ? [w.cards] : [])];
    const hidden = ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge', 'code_challenge_method', 'demo_basket', 'ui_locales']
      .map((k) => (q[k] ? `<input type="hidden" name="${k}" value="${escapeHtml(q[k])}">` : '')).join('') + `<input type="hidden" name="scope" value="${escapeHtml(scope.join(' '))}">`;
    void basket;
    // The stock people and this visitor's own new ones; a copy counts as its stock person.
    const shown = shownTo(visitor);
    const isRemembered = (p: Persona) => !!remembered && (p.sub === remembered || (!!visitor && `${p.sub}-${visitorTag(visitor)}` === remembered));
    const known = shown.find(isRemembered);
    // After a wrong password the page comes back on the password step with the e-mail kept.
    const email = err === 'wrong' || err === 'fill' || err === 'taken' ? (q.email ?? '') : (known?.email ?? '');
    const step = err === 'wrong' || err === 'taken' ? 'password' : err === 'fill' ? 'register' : 'email';
    const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
    const reg = err === 'fill' ? q : {};
    const field = (k: keyof typeof w.fields, type = 'text', name: string = k) => `<label class="spf"><span>${escapeHtml(cap(w.fields[k]))}</span><input name="${name}" type="${type}" autocomplete="off" value="${escapeHtml(reg[name] ?? '')}"></label>`;
    const body = `<div class="sp-body"><div class="sp-card">
      <header class="sp-head"><span class="sp-word">Swiss<b>Pass</b></span><span class="sp-demo">Demo</span></header>
      <div class="sp-in">
      <p class="sp-for">${escapeHtml(w.forClient(client.name))}</p>
      ${err ? `<p class="err" role="alert">${escapeHtml(w[err])}</p>` : ''}
      <form method="post" action="${iss}/authorize" id="sp-form" data-step="${step}" novalidate>${hidden}
        <div class="sp-step" data-for="email password">
          <div class="sp-who" data-for="password"><span id="sp-who">${escapeHtml(email)}</span><button type="button" class="sp-link" id="sp-change">${w.change}</button></div>
          <label class="spf" data-for="email"><span class="sp-big">${w.email}</span><input name="email" type="email" placeholder="${w.email}" autocomplete="off" value="${escapeHtml(email)}"></label>
          <div class="sp-actions" data-for="email"><button class="sp-cta" type="button" id="sp-next">${w.next}</button></div>
          <label class="spf" data-for="password"><span class="sp-big">${w.password}</span><input name="password" type="password" placeholder="${w.password}" autocomplete="off"></label>
          <div class="sp-actions" data-for="password"><details class="sp-forgot"><summary>${w.forgot}</summary>${escapeHtml(w.forgotNote)}</details>
            <button class="sp-cta" type="submit" name="action" value="login" id="sp-login" data-dh-submit>${w.login}</button></div>
        </div>
        <div class="sp-step sp-reg" data-for="register">
          ${field('given_name')}${field('family_name')}${field('birthdate', 'date')}${field('email', 'email', 'reg_email')}${field('phone_number', 'tel')}
          <p class="sp-note">${escapeHtml(w.forgotNote)}</p>
          <div class="sp-actions"><button type="button" class="sp-link sp-tologin" id="sp-tologin">‹ ${w.login}</button><button class="sp-cta" type="submit" name="action" value="create" id="sp-create">${w.create}</button></div>
        </div>
      </form>
      <p class="sp-share">${escapeHtml(w.shares(client.name, shares.join(', ')))}</p>
      <div class="sp-links" data-for="email password"><span>${w.noAccount}</span><button type="button" class="sp-link" id="sp-register">${w.register}</button></div>
      <form method="post" action="${iss}/authorize">${hidden}<button class="sp-link sp-back" name="action" value="cancel" type="submit">‹ ${escapeHtml(w.cancel(client.name))}</button></form>
      </div></div></div>`;
    const h = w.helper;
    const note = (p: Persona) => w.notes[p.sub] ?? p.note;
    const newPerson = randomPerson();
    const helper = demoHelper({
      formId: 'sp-form',
      text: { ...HELPER_CHROME[lang], title: h.title, intro: h.intro, auto: h.auto, foot: h.foot, group: h.group },
      groups: [
        shown.map((p) => ({ badge: `${p.given_name[0] ?? ''}${p.family_name[0] ?? ''}`.toUpperCase(), title: `${p.given_name} ${p.family_name}`, meta: [p.birthdate.slice(0, 4), note(p)].filter(Boolean).join(' · '), fill: { email: p.email, password: DEMO_PASSWORD }, kind: 'login' })),
        [{ badge: '+', title: h.newTitle, meta: h.newMeta, fill: newPerson, kind: 'register' }],
      ],
    });
    return mockPage({ title: 'SwissPass login', imitates: 'the SwissPass login', bar: w.bar, lang, bare: true, body, extraCss: SP_CSS + DEMO_HELPER_CSS, after: `${helper}<script>${SP_PAGE_JS}${DEMO_HELPER_JS}</script>` });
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

/** A made-up person for the helper's "new demo person" (the register form). */
function randomPerson(): Record<string, string> {
  const first = ['Lena', 'Noah', 'Elena', 'Matteo', 'Chloé', 'Jonas', 'Giulia', 'Timo'];
  const last = ['Meier', 'Rochat', 'Rossi', 'Baumann', 'Favre', 'Gerber', 'Conti', 'Huber'];
  const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)]!;
  const g = pick(first), f = pick(last);
  const y = 1960 + Math.floor(Math.random() * 45), m = 1 + Math.floor(Math.random() * 12), d = 1 + Math.floor(Math.random() * 28);
  const slug = (x: string) => x.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase();
  return { given_name: g, family_name: f, birthdate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, reg_email: `${slug(g)}.${slug(f)}.${Math.random().toString(36).slice(2, 6)}@example.ch` };
}

/** The log-in page's look: SwissPass red, light Helvetica, e-mail step then password step (own drawing, no SwissPass logo). */
const SP_CSS = `
.sp-body{flex:1;display:flex;justify-content:center;padding:40px 16px;background:linear-gradient(160deg,#c9d3d8,#9fb0b8 55%,#c7c2b5);min-height:calc(100vh - 33px)}
.sp-card{width:100%;max-width:600px;background:#fff;align-self:flex-start;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;color:#444}
.sp-head{display:flex;align-items:center;gap:14px;height:92px;padding:0 38px;background:#c51416;color:#fff}
.sp-word{font:300 38px/1 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.5px}.sp-word b{font-weight:700}
.sp-demo{border:1.5px solid #fff;border-radius:2px;padding:1px 6px;font:700 11px/16px var(--font-sans);letter-spacing:.8px;text-transform:uppercase}
.sp-in{padding:24px 38px 28px;display:flex;flex-direction:column;gap:14px}
.sp-for{margin:0;font-weight:300;font-size:15px;color:#666}
.sp-step{display:grid;gap:12px}
.spf{display:grid;gap:8px}.spf span{font-size:14px;color:#444}
.spf .sp-big{font:300 29px/34px "Helvetica Neue",Helvetica,Arial,sans-serif}
.spf input{height:52px;padding:0 18px;border:1px solid #8d8d8d;border-radius:2px;font:300 17px "Helvetica Neue",Helvetica,Arial,sans-serif;color:#222;background:#fff}
.spf input[name=email],.spf input[name=password]{height:62px;font-size:18px}
.spf input::placeholder{color:#777}
.spf input:focus{outline:2px solid #444;outline-offset:-1px}
.sp-actions{display:flex;justify-content:flex-end;align-items:center;gap:16px;margin-top:28px}
.sp-cta{min-width:200px;height:50px;border:0;border-radius:2px;background:#c51416;color:#fff;font:300 19px "Helvetica Neue",Helvetica,Arial,sans-serif;cursor:pointer}
.sp-cta:disabled{background:#9d9d9d;cursor:default}
.sp-cta:not(:disabled):hover{background:#a50f12}
.sp-link{background:none;border:0;padding:0;color:#444;text-decoration:underline;font:300 16px "Helvetica Neue",Helvetica,Arial,sans-serif;cursor:pointer;text-align:left}
.sp-forgot{margin-right:auto;font-weight:300;font-size:14px;max-width:260px}.sp-forgot summary{cursor:pointer;text-decoration:underline;font-size:16px;list-style:none}
.sp-who{display:flex;justify-content:space-between;align-items:center;font-weight:300;font-size:17px;color:#222}
.sp-note{margin:0;font-size:13px;color:#666}
.sp-share{margin:8px 0 0;font-weight:300;font-size:13px;line-height:18px;color:#777}
.sp-links{display:flex;justify-content:space-between;gap:12px;border-top:1px solid #d5d5d5;padding-top:24px;font-weight:300;font-size:17px}
.sp-links .sp-link{font-size:17px}
.sp-back{font-size:14px}
.sp-tologin{margin-right:auto}
.err{margin:0}
#sp-form[data-step=email] [data-for]:not([data-for~=email]),#sp-form[data-step=password] [data-for]:not([data-for~=password]),#sp-form[data-step=register] [data-for]:not([data-for~=register]){display:none}
.sp-js-reg .sp-links{display:none}
@media (max-width:640px){.sp-body{padding:0;background:#fff}.sp-head{height:72px;padding:0 20px}.sp-word{font-size:30px}.sp-in{padding:20px}.spf .sp-big{font-size:24px}.sp-cta{min-width:150px}.sp-links,.sp-links .sp-link{font-size:15px}}
`;

/** Steps: e-mail → Continue → password; "Register now" shows the new-person form. The helper's fills move the step too. */
const SP_PAGE_JS = `(function(){
  var f=document.getElementById('sp-form');if(!f)return;
  var email=f.querySelector('[name=email]'),pw=f.querySelector('[name=password]'),next=document.getElementById('sp-next'),login=document.getElementById('sp-login'),create=document.getElementById('sp-create');
  function go(step){f.dataset.step=step;document.body.classList.toggle('sp-js-reg',step==='register');
    login.toggleAttribute('data-dh-submit',step!=='register');create.toggleAttribute('data-dh-submit',step==='register');
    document.getElementById('sp-who').textContent=email.value;state()}
  function state(){next.disabled=!email.value.trim();login.disabled=!pw.value}
  next.addEventListener('click',function(){if(email.value.trim()){go('password');pw.focus()}});
  email.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();next.click()}});
  email.addEventListener('input',state);pw.addEventListener('input',state);
  document.getElementById('sp-change').addEventListener('click',function(){go('email');email.focus()});
  document.getElementById('sp-tologin').addEventListener('click',function(){go('email');email.focus()});
  document.getElementById('sp-register').addEventListener('click',function(){go('register');var g=f.querySelector('[name=given_name]');if(g)g.focus()});
  f.addEventListener('demo-helper:before',function(e){if(e.detail.kind==='register')go('register')});
  f.addEventListener('demo-helper:filled',function(e){go(e.detail.kind==='register'?'register':'password')});
  // Enter on the register step: the hidden Log-in button comes first in the form, so send Create instead.
  // (A disabled default button blocks implicit submission, so Enter is caught on the fields too.)
  f.addEventListener('submit',function(e){if(f.dataset.step==='register'&&e.submitter!==create){e.preventDefault();f.requestSubmit(create)}});
  f.querySelector('.sp-reg').addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();f.requestSubmit(create)}});
  go(f.dataset.step||'email');
})();`;

