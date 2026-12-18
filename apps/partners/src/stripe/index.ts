import { createHmac } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { mockPage } from '../shared/console.js';
import { demoHelper, DEMO_HELPER_CSS, DEMO_HELPER_JS, HELPER_CHROME } from '../shared/demoHelper.js';
import { Faults, mountConsole, note, recorder, escapeHtml, type Env, type Mock, type MockInfo } from '../shared/mock.js';
import { newId } from '../shared/log.js';
import { sendWebhook, type Delivery } from '../shared/webhook.js';
import { STRIPE_CONSOLE_JS } from './console.js';

/**
 * Stripe mock: the subset Plaza uses with the official stripe-node SDK (host/port/protocol pointed here):
 * Checkout Sessions, Payment Intents (read), Refunds, a hosted payment page with test-card scenarios, and
 * signed webhooks (Stripe-Signature: t=..,v1=HMAC-SHA256(secret, "t.payload")). Amounts in minor units.
 */

const API_VERSION = '2025-01-27.acacia';

type Obj = Record<string, unknown>;

interface LineItem { name: string; unit_amount: number; quantity: number; currency: string }
interface Session {
  id: string; object: 'checkout.session'; created: number; expires_at: number; livemode: false; mode: 'payment';
  currency: string; amount_subtotal: number; amount_total: number; client_reference_id: string | null;
  customer_email: string | null; metadata: Record<string, string>; payment_intent: string | null;
  payment_status: 'unpaid' | 'paid'; status: 'open' | 'complete' | 'expired'; success_url: string; cancel_url: string | null;
  url: string | null; locale: string | null; payment_method_types: string[];
  /** Not Stripe: kept for the page and the console. */
  _lines: LineItem[];
  _attempts: { at: string; card: string; outcome: string }[];
}
interface PaymentIntent {
  id: string; object: 'payment_intent'; amount: number; amount_received: number; currency: string; created: number;
  status: 'requires_payment_method' | 'requires_action' | 'processing' | 'succeeded' | 'canceled';
  latest_charge: string | null; metadata: Record<string, string>; last_payment_error: Obj | null; livemode: false;
  payment_method_types: string[];
}
interface Charge { id: string; object: 'charge'; amount: number; amount_refunded: number; currency: string; payment_intent: string; refunded: boolean; paid: boolean; status: string; created: number; metadata: Record<string, string>; livemode: false }
interface Refund { id: string; object: 'refund'; amount: number; currency: string; charge: string; payment_intent: string; status: 'succeeded' | 'failed'; reason: string | null; created: number; metadata: Record<string, string> }
interface StripeEvent { id: string; object: 'event'; api_version: string; created: number; type: string; livemode: false; pending_webhooks: number; request: { id: string | null; idempotency_key: string | null }; data: { object: unknown } }

export const TEST_CARDS = [
  { number: '4242 4242 4242 4242', outcome: 'succeeds', label: 'Payment succeeds', note: 'The webhook confirms the bookings' },
  { number: '4000 0000 0000 9995', outcome: 'declined', label: 'Card declined', note: 'Insufficient funds; the seats stay held' },
  { number: '4000 0025 0000 3155', outcome: '3ds', label: 'Bank asks to confirm', note: 'Shows a mock 3-D Secure step first' },
] as const;

type Outcome = (typeof TEST_CARDS)[number]['outcome'];
type PayText = {
  lang: string; bar: string; notFound: string; expired: string; startAgain: string; back: string; payTo: string; card: string; otherCards: string; declined: string; cancel: string; bank: string; confirmTitle: string; confirm: string; refuse: string;
  cards: Record<Outcome, { label: string; note: string }>; pay: (amount: string) => string;
  cardDetails: string; cardName: string; expiry: string; cvc: string; unknown: string; details: string; email: string;
  helper: { title: string; intro: string; auto: string; foot: string; group: string; succeeds: string }; expires: (time: string) => string; asks: (amount: string, last4: string) => string;
};
/** The payment page's words, by the locale Plaza sends (the basket's language). */
const PAY_TEXT: Record<'en' | 'de' | 'fr' | 'it', PayText> = {
  en: {
    cardDetails: 'Card details', cardName: 'Name on card', expiry: 'MM / YY', cvc: 'CVC', email: 'E-mail',
    unknown: 'This demo takes test cards only. The demo helper fills one in.', details: 'Fill in the expiry date (MM / YY) and the CVC.',
    helper: { title: 'Fill in a test card', intro: 'Not part of Stripe. It types a test card into the form; you still press Pay.', auto: 'Pay right after filling', foot: 'Expiry 12 / 30, CVC 123.', group: 'To show what goes wrong', succeeds: 'Payment succeeds' },
    lang: 'en', notFound: 'Payment link not found', expired: 'This payment has expired', startAgain: 'Go back to Plaza to start again.', back: 'Back to Plaza', bar: 'Simulated Stripe Checkout · test cards only, nothing is charged · never enter a real card', payTo: 'Pay Plaza', card: 'Card', otherCards: 'Other test cards',
    declined: 'Your card was declined. Pick another card.', cancel: 'Cancel and go back to Plaza', bank: 'Your bank · 3-D Secure', confirmTitle: 'Confirm this payment', confirm: 'Confirm', refuse: 'Refuse',
    cards: { succeeds: { label: 'Test card', note: '' }, declined: { label: 'Card declined', note: 'Insufficient funds; the seats stay held' }, '3ds': { label: 'Bank asks to confirm', note: 'A 3-D Secure step first' } },
    pay: (a) => `Pay ${a}`, expires: (t) => `This payment page expires at ${t}.`, asks: (a, l) => `Plaza asks for ${a} on the card ending ${l}.`,
  },
  de: {
    cardDetails: 'Kartenangaben', cardName: 'Name auf der Karte', expiry: 'MM / JJ', cvc: 'CVC', email: 'E-Mail',
    unknown: 'Diese Demo nimmt nur Testkarten. Der Demo-Helfer füllt eine aus.', details: 'Geben Sie Ablaufdatum (MM / JJ) und CVC ein.',
    helper: { title: 'Testkarte ausfüllen', intro: 'Nicht Teil von Stripe. Füllt eine Testkarte ins Formular; Bezahlen drücken Sie selbst.', auto: 'Nach dem Ausfüllen gleich bezahlen', foot: 'Ablauf 12 / 30, CVC 123.', group: 'Um Fehler zu zeigen', succeeds: 'Zahlung klappt' },
    lang: 'de', notFound: 'Zahlungslink nicht gefunden', expired: 'Diese Zahlung ist abgelaufen', startAgain: 'Gehen Sie zurück zu Plaza und beginnen Sie neu.', back: 'Zurück zu Plaza', bar: 'Simuliertes Stripe Checkout · nur Testkarten, es wird nichts belastet · nie eine echte Karte eingeben', payTo: 'Zahlung an Plaza', card: 'Karte', otherCards: 'Andere Testkarten',
    declined: 'Ihre Karte wurde abgelehnt. Wählen Sie eine andere Karte.', cancel: 'Abbrechen und zurück zu Plaza', bank: 'Ihre Bank · 3-D Secure', confirmTitle: 'Zahlung bestätigen', confirm: 'Bestätigen', refuse: 'Ablehnen',
    cards: { succeeds: { label: 'Testkarte', note: '' }, declined: { label: 'Karte abgelehnt', note: 'Ungenügende Deckung; die Plätze bleiben reserviert' }, '3ds': { label: 'Bank verlangt Bestätigung', note: 'Zuerst ein 3-D-Secure-Schritt' } },
    pay: (a) => `${a} bezahlen`, expires: (t) => `Diese Zahlungsseite läuft um ${t} ab.`, asks: (a, l) => `Plaza belastet ${a} auf der Karte mit den Endziffern ${l}.`,
  },
  fr: {
    cardDetails: 'Données de la carte', cardName: 'Nom sur la carte', expiry: 'MM / AA', cvc: 'CVC', email: 'E-mail',
    unknown: 'Cette démo n’accepte que des cartes de test. L’aide de démo en remplit une.', details: 'Indiquez la date d’expiration (MM / AA) et le CVC.',
    helper: { title: 'Remplir une carte de test', intro: 'Ne fait pas partie de Stripe. Remplit une carte de test ; vous appuyez vous-même sur Payer.', auto: 'Payer juste après', foot: 'Expiration 12 / 30, CVC 123.', group: 'Pour montrer un échec', succeeds: 'Paiement accepté' },
    lang: 'fr', notFound: 'Lien de paiement introuvable', expired: 'Ce paiement a expiré', startAgain: 'Revenez à Plaza pour recommencer.', back: 'Retour à Plaza', bar: 'Stripe Checkout simulé · cartes de test uniquement, rien n’est débité · ne saisissez jamais une vraie carte', payTo: 'Paiement à Plaza', card: 'Carte', otherCards: 'Autres cartes de test',
    declined: 'Votre carte a été refusée. Choisissez une autre carte.', cancel: 'Annuler et revenir à Plaza', bank: 'Votre banque · 3-D Secure', confirmTitle: 'Confirmer ce paiement', confirm: 'Confirmer', refuse: 'Refuser',
    cards: { succeeds: { label: 'Carte de test', note: '' }, declined: { label: 'Carte refusée', note: 'Fonds insuffisants ; les places restent retenues' }, '3ds': { label: 'La banque demande une confirmation', note: 'D’abord une étape 3-D Secure' } },
    pay: (a) => `Payer ${a}`, expires: (t) => `Cette page de paiement expire à ${t}.`, asks: (a, l) => `Plaza demande ${a} sur la carte se terminant par ${l}.`,
  },
  it: {
    cardDetails: 'Dati della carta', cardName: 'Nome sulla carta', expiry: 'MM / AA', cvc: 'CVC', email: 'E-mail',
    unknown: 'Questa demo accetta solo carte di test. L’aiuto demo ne compila una.', details: 'Indichi la scadenza (MM / AA) e il CVC.',
    helper: { title: 'Compilare una carta di test', intro: 'Non fa parte di Stripe. Compila una carta di test; preme lei Pagare.', auto: 'Pagare subito dopo', foot: 'Scadenza 12 / 30, CVC 123.', group: 'Per mostrare un errore', succeeds: 'Pagamento riuscito' },
    lang: 'it', notFound: 'Link di pagamento non trovato', expired: 'Questo pagamento è scaduto', startAgain: 'Torni a Plaza per ricominciare.', back: 'Torna a Plaza', bar: 'Stripe Checkout simulato · solo carte di test, nessun addebito · non inserisca mai una carta vera', payTo: 'Pagamento a Plaza', card: 'Carta', otherCards: 'Altre carte di test',
    declined: 'La sua carta è stata rifiutata. Scelga un’altra carta.', cancel: 'Annullare e tornare a Plaza', bank: 'La sua banca · 3-D Secure', confirmTitle: 'Confermare il pagamento', confirm: 'Confermare', refuse: 'Rifiutare',
    cards: { succeeds: { label: 'Carta di test', note: '' }, declined: { label: 'Carta rifiutata', note: 'Fondi insufficienti; i posti restano riservati' }, '3ds': { label: 'La banca chiede una conferma', note: 'Prima un passaggio 3-D Secure' } },
    pay: (a) => `Pagare ${a}`, expires: (t) => `Questa pagina di pagamento scade alle ${t}.`, asks: (a, l) => `Plaza chiede ${a} sulla carta che termina con ${l}.`,
  },
};

/** Parse Stripe's form encoding (`a[b][0][c]=x`) into nested objects and arrays. */
export function parseStripeForm(text: string): Obj {
  const out: Obj = {};
  for (const [key, value] of new URLSearchParams(text)) {
    const parts = key.replace(/\]/g, '').split('[');
    let cur: Obj = out;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const next = parts[i + 1];
      if (last) {
        if (p === '') (cur as unknown as unknown[]).push(value); else cur[p] = value;
        return;
      }
      if (cur[p] === undefined) cur[p] = next !== undefined && /^\d*$/.test(next) ? [] : {};
      cur = cur[p] as Obj;
    });
  }
  return out;
}

export function signPayload(secret: string, payload: string, ts = Math.floor(Date.now() / 1000)): string {
  return `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex')}`;
}

export function createStripe(info: MockInfo): Mock {
  const webhookUrl = () => process.env.STRIPE_WEBHOOK_URL ?? 'http://localhost:8791/api/webhooks/stripe';
  const webhookSecret = () => process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_mock_plaza';
  let sessions = new Map<string, Session>();
  let intents = new Map<string, PaymentIntent>();
  let charges = new Map<string, Charge>();
  let refunds = new Map<string, Refund>();
  let events: StripeEvent[] = [];
  let deliveries: Delivery[] = [];
  const faults = new Faults([
    { name: 'decline_all', label: 'Every card is declined', kind: 'bool', default: false },
    { name: 'webhook_delay_s', label: 'Webhook late by', kind: 'number', unit: 's', default: 0 },
    { name: 'webhook_duplicate', label: 'Webhook sent twice', kind: 'bool', default: false },
    { name: 'webhook_drop', label: 'Webhook lost', kind: 'bool', default: false },
  ]);
  function reset() {
    sessions = new Map(); intents = new Map(); charges = new Map(); refunds = new Map(); events = []; deliveries = [];
    faults.reset();
  }
  reset();

  const app = new Hono<Env>();
  const mock: Mock = { info, app, faults, reset, state: (basket) => state(basket) };
  app.use('*', recorder('stripe', (p) => p.startsWith('/console') || p === '/favicon.ico'));
  mountConsole(app, () => mock, STRIPE_CONSOLE_JS);
  // Relative: behind Caddy the mock lives under /partners/<name>/, so /console would leave it.
  app.get('/', (c) => c.redirect('console'));

  const now = () => Math.floor(Date.now() / 1000);
  const basketOf = (m: Record<string, string> | undefined, ref?: string | null) => m?.basket_id ?? ref ?? undefined;

  function stripeError(c: Context<Env>, status: number, message: string, extra: Obj = {}) {
    c.set('summary', `Refused: ${message}`);
    return c.json({ error: { type: status === 402 ? 'card_error' : status === 401 ? 'invalid_request_error' : 'invalid_request_error', message, ...extra } }, status as 400);
  }

  function emit(type: string, object: unknown, basketId: string | undefined, summary: string) {
    const ev: StripeEvent = { id: newId('evt_', 24), object: 'event', api_version: API_VERSION, created: now(), type, livemode: false, pending_webhooks: 1, request: { id: null, idempotency_key: null }, data: { object } };
    events.push(ev);
    deliver(ev, basketId, summary);
    if (faults.on('webhook_duplicate', basketId)) deliver(ev, basketId, `${summary} (again, fault switch)`);
    return ev;
  }

  function deliver(ev: StripeEvent, basketId: string | undefined, summary: string) {
    const payload = JSON.stringify(ev, null, 2);
    sendWebhook({
      partner: 'stripe', url: webhookUrl(), type: ev.type, eventId: ev.id, body: payload,
      headers: { 'Stripe-Signature': signPayload(webhookSecret(), payload), 'User-Agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks) mock' },
      basketId, summary, delayMs: faults.num('webhook_delay_s', basketId) * 1000, drop: faults.on('webhook_drop', basketId),
    }, deliveries);
  }

  // Auth: Bearer sk_test_* (stripe-node), or Basic with the key as user name.
  app.use('/v1/*', async (c, next) => {
    const h = c.req.header('authorization') ?? '';
    const key = h.startsWith('Bearer ') ? h.slice(7) : h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString().split(':')[0] : '';
    if (!key?.startsWith('sk_test_')) {
      return stripeError(c, 401, 'Invalid API Key provided. The mock takes any test-mode secret key (sk_test_...).');
    }
    await next();
  });

  async function form(c: Context<Env>): Promise<Obj> {
    const text = await c.req.text();
    return parseStripeForm(text);
  }

  app.post('/v1/checkout/sessions', async (c) => {
    const f = await form(c);
    const lines = (Array.isArray(f.line_items) ? f.line_items : []) as Obj[];
    if (!lines.length) return stripeError(c, 400, 'Missing required param: line_items.', { param: 'line_items' });
    if (!f.success_url) return stripeError(c, 400, 'Missing required param: success_url.', { param: 'success_url' });
    const items: LineItem[] = [];
    for (const [i, l] of lines.entries()) {
      const pd = (l.price_data ?? {}) as Obj;
      const prod = (pd.product_data ?? {}) as Obj;
      const unit = Number(pd.unit_amount);
      if (!pd.currency || !Number.isInteger(unit)) return stripeError(c, 400, `line_items[${i}][price_data] needs currency and unit_amount (price ids are not supported by the mock).`, { param: `line_items[${i}][price_data]` });
      items.push({ name: String(prod.name ?? 'Item'), unit_amount: unit, quantity: Number(l.quantity ?? 1), currency: String(pd.currency).toLowerCase() });
    }
    const total = items.reduce((s, l) => s + l.unit_amount * l.quantity, 0);
    const id = newId('cs_test_', 40);
    const metadata = (f.metadata ?? {}) as Record<string, string>;
    const expires = f.expires_at ? Number(f.expires_at) : now() + 24 * 3600;
    if (expires < now() + 30 * 60 - 5 || expires > now() + 24 * 3600 + 5) return stripeError(c, 400, 'expires_at must be 30 minutes to 24 hours from now.', { param: 'expires_at' });
    const s: Session = {
      id, object: 'checkout.session', created: now(), expires_at: expires, livemode: false, mode: 'payment', currency: items[0]!.currency,
      amount_subtotal: total, amount_total: total, client_reference_id: (f.client_reference_id as string) ?? null,
      customer_email: (f.customer_email as string) ?? null, metadata, payment_intent: null, payment_status: 'unpaid', status: 'open',
      success_url: String(f.success_url), cancel_url: (f.cancel_url as string) ?? null, url: `${info.publicUrl}/pay/${id}`,
      locale: (f.locale as string) ?? null, payment_method_types: ['card'], _lines: items, _attempts: [],
    };
    sessions.set(id, s);
    const b = basketOf(metadata, s.client_reference_id);
    if (b) c.set('basket', b);
    c.set('summary', `Checkout opened for CHF ${(total / 100).toFixed(2)}; the customer goes to the payment page`);
    return c.json(publicSession(s));
  });

  app.get('/v1/checkout/sessions/:id', (c) => {
    const s = sessions.get(c.req.param('id'));
    if (!s) return stripeError(c, 404, `No such checkout.session: '${c.req.param('id')}'`, { code: 'resource_missing' });
    const b = basketOf(s.metadata, s.client_reference_id);
    if (b) c.set('basket', b);
    c.set('summary', `Checkout read: ${s.status}, ${s.payment_status}`);
    const expand = c.req.queries('expand[]') ?? [];
    const out: Obj = publicSession(s);
    if (expand.includes('payment_intent') && s.payment_intent) out.payment_intent = intents.get(s.payment_intent);
    if (expand.includes('line_items')) out.line_items = lineItems(s);
    return c.json(out);
  });
  app.get('/v1/checkout/sessions/:id/line_items', (c) => {
    const s = sessions.get(c.req.param('id'));
    if (!s) return stripeError(c, 404, 'No such checkout.session', { code: 'resource_missing' });
    return c.json(lineItems(s));
  });
  app.post('/v1/checkout/sessions/:id/expire', (c) => {
    const s = sessions.get(c.req.param('id'));
    if (!s) return stripeError(c, 404, 'No such checkout.session', { code: 'resource_missing' });
    const b = basketOf(s.metadata, s.client_reference_id);
    if (b) c.set('basket', b);
    if (s.status !== 'open') return stripeError(c, 400, `Only open sessions can be expired; this one is ${s.status}.`);
    expire(s, 'Plaza expired the checkout');
    return c.json(publicSession(s));
  });

  app.get('/v1/payment_intents/:id', (c) => {
    const pi = intents.get(c.req.param('id'));
    if (!pi) return stripeError(c, 404, 'No such payment_intent', { code: 'resource_missing' });
    if (pi.metadata.basket_id) c.set('basket', pi.metadata.basket_id);
    c.set('summary', `Payment read: ${pi.status}`);
    return c.json(pi);
  });

  app.post('/v1/refunds', async (c) => {
    const f = await form(c);
    let pi = f.payment_intent ? intents.get(String(f.payment_intent)) : undefined;
    let ch = f.charge ? charges.get(String(f.charge)) : undefined;
    if (!pi && ch) pi = intents.get(ch.payment_intent);
    if (pi && !ch && pi.latest_charge) ch = charges.get(pi.latest_charge);
    if (!pi || !ch) return stripeError(c, 404, 'No such payment_intent or charge', { code: 'resource_missing' });
    if (pi.metadata.basket_id) c.set('basket', pi.metadata.basket_id);
    if (pi.status !== 'succeeded') return stripeError(c, 400, 'This PaymentIntent has not succeeded; nothing to refund.');
    const left = ch.amount - ch.amount_refunded;
    const amount = f.amount !== undefined ? Number(f.amount) : left;
    if (!Number.isInteger(amount) || amount <= 0 || amount > left) return stripeError(c, 400, `Refund amount must be 1 to ${left} (what is left on the charge).`, { code: 'amount_too_large', param: 'amount' });
    const r: Refund = { id: newId('re_', 24), object: 'refund', amount, currency: ch.currency, charge: ch.id, payment_intent: pi.id, status: 'succeeded', reason: (f.reason as string) ?? null, created: now(), metadata: (f.metadata ?? {}) as Record<string, string> };
    refunds.set(r.id, r);
    ch.amount_refunded += amount;
    ch.refunded = ch.amount_refunded === ch.amount;
    c.set('summary', `Refund of CHF ${(amount / 100).toFixed(2)}${ch.refunded ? ' (all of it)' : ''}`);
    queueMicrotask(() => {
      emit('refund.created', r, pi!.metadata.basket_id, `refund.created CHF ${(amount / 100).toFixed(2)}`);
      emit('charge.refunded', ch, pi!.metadata.basket_id, `charge.refunded CHF ${(ch!.amount_refunded / 100).toFixed(2)} refunded in all`);
    });
    return c.json(r);
  });
  app.get('/v1/refunds/:id', (c) => {
    const r = refunds.get(c.req.param('id'));
    return r ? c.json(r) : stripeError(c, 404, 'No such refund', { code: 'resource_missing' });
  });
  app.all('/v1/*', (c) => stripeError(c, 404, `Unrecognized request URL (${c.req.method}: ${new URL(c.req.url).pathname}). The mock serves checkout sessions, payment intents (read) and refunds.`));

  // ── Hosted payment page ─────────────────────────────────────────────────────────────
  app.get('/pay/:id', (c) => {
    const s = sessions.get(c.req.param('id'));
    if (!s) return c.html(payShell(undefined, `<h1>${PAY_TEXT.en.notFound}</h1>`), 404);
    const b = basketOf(s.metadata, s.client_reference_id);
    if (b) c.set('basket', b);
    sweep();
    if (s.status === 'expired') { c.set('summary', 'Payment page: session expired'); return c.html(payShell(s, `<h1>${words(s).expired}</h1><p class="muted">${words(s).startAgain}</p>${s.cancel_url ? `<a class="cta" href="${escapeHtml(s.cancel_url)}">${words(s).back}</a>` : ''}`), 410); }
    if (s.status === 'complete') return c.redirect(successUrl(s));
    c.set('summary', `Payment page shown: CHF ${(s.amount_total / 100).toFixed(2)}`);
    return c.html(payPage(s, c.req.query('error') ?? undefined));
  });

  app.post('/pay/:id', async (c) => {
    const s = sessions.get(c.req.param('id'));
    if (!s) return c.html(payShell(undefined, `<h1>${PAY_TEXT.en.notFound}</h1>`), 404);
    const b = basketOf(s.metadata, s.client_reference_id);
    if (b) c.set('basket', b);
    const f = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    if (s.status !== 'open') return c.redirect(`${info.publicUrl}/pay/${s.id}`);
    if (f.action === 'cancel') {
      c.set('summary', 'The customer left the payment page');
      return c.redirect(s.cancel_url ?? `${info.publicUrl}/pay/${s.id}`);
    }
    // The page's form: a typed card number (any spacing), expiry and CVC. Only the test cards are taken; a real-looking
    // number is turned away, never stored. Scripts and tests may send just the card number.
    const digits = (x?: string) => (x ?? '').replace(/\D/g, '');
    const card = f.card === undefined ? TEST_CARDS[0] : TEST_CARDS.find((x) => digits(x.number) === digits(f.card));
    if (!card) { c.set('summary', 'Payment page: not a test card, turned away'); return c.redirect(`${info.publicUrl}/pay/${s.id}?error=unknown`); }
    if (f.step === undefined && ('exp' in f || 'cvc' in f) && (!expiryOk(f.exp) || !/^\d{3,4}$/.test((f.cvc ?? '').trim()))) {
      return c.redirect(`${info.publicUrl}/pay/${s.id}?error=details`);
    }
    let outcome: string = card.outcome;
    if (faults.on('decline_all')) outcome = 'declined';
    if (outcome === '3ds' && f.step !== '3ds-ok' && f.step !== '3ds-fail') {
      s._attempts.push({ at: new Date().toISOString(), card: card.number, outcome: '3-D Secure asked' });
      const pi = intentFor(s);
      pi.status = 'requires_action';
      c.set('summary', 'Card needs 3-D Secure: the mock bank page is shown');
      return c.html(threeDsPage(s, card.number));
    }
    if (f.step === '3ds-fail') outcome = 'declined';
    const pi = intentFor(s);
    if (outcome === 'declined') {
      s._attempts.push({ at: new Date().toISOString(), card: card.number, outcome: f.step === '3ds-fail' ? '3-D Secure failed' : 'declined' });
      pi.status = 'requires_payment_method';
      pi.last_payment_error = { type: 'card_error', code: 'card_declined', decline_code: f.step === '3ds-fail' ? 'authentication_required' : 'insufficient_funds', message: 'Your card was declined.' };
      c.set('summary', `Card declined (${card.number.slice(-4)})${faults.on('decline_all') ? ', fault switch' : ''}`);
      emit('payment_intent.payment_failed', pi, b, 'payment_intent.payment_failed');
      return c.redirect(`${info.publicUrl}/pay/${s.id}?error=declined`);
    }
    // Success.
    const ch: Charge = { id: newId('ch_', 24), object: 'charge', amount: s.amount_total, amount_refunded: 0, currency: s.currency, payment_intent: pi.id, refunded: false, paid: true, status: 'succeeded', created: now(), metadata: s.metadata, livemode: false };
    charges.set(ch.id, ch);
    Object.assign(pi, { status: 'succeeded', amount_received: s.amount_total, latest_charge: ch.id, last_payment_error: null });
    s.status = 'complete';
    s.payment_status = 'paid';
    s._attempts.push({ at: new Date().toISOString(), card: card.number, outcome: 'paid' });
    c.set('summary', `Paid CHF ${(s.amount_total / 100).toFixed(2)} with ${card.number.slice(-4)}; back to Plaza`);
    emit('payment_intent.succeeded', pi, b, `payment_intent.succeeded CHF ${(pi.amount / 100).toFixed(2)}`);
    emit('checkout.session.completed', publicSession(s), b, `checkout.session.completed, paid CHF ${(s.amount_total / 100).toFixed(2)}`);
    return c.redirect(successUrl(s));
  });

  // Console actions.
  app.post('/console/webhooks/:eventId/resend', (c) => {
    c.set('skipLog', true);
    const ev = events.find((e) => e.id === c.req.param('eventId'));
    if (!ev) return c.json({ error: 'unknown event' }, 404);
    const obj = ev.data.object as { metadata?: Record<string, string>; client_reference_id?: string };
    deliver(ev, basketOf(obj.metadata, obj.client_reference_id), `${ev.type} resent from the console`);
    return c.json({ ok: true });
  });

  function intentFor(s: Session): PaymentIntent {
    if (s.payment_intent) return intents.get(s.payment_intent)!;
    const pi: PaymentIntent = { id: newId('pi_', 24), object: 'payment_intent', amount: s.amount_total, amount_received: 0, currency: s.currency, created: now(), status: 'requires_payment_method', latest_charge: null, metadata: { ...s.metadata, ...(s.client_reference_id && !s.metadata.basket_id ? { basket_id: s.client_reference_id } : {}) }, last_payment_error: null, livemode: false, payment_method_types: ['card'] };
    intents.set(pi.id, pi);
    s.payment_intent = pi.id;
    return pi;
  }

  function expire(s: Session, why: string) {
    s.status = 'expired';
    const b = basketOf(s.metadata, s.client_reference_id);
    note('stripe', 'note', `Checkout expired: ${why}`, { basketId: b });
    emit('checkout.session.expired', publicSession(s), b, 'checkout.session.expired');
  }
  function sweep() {
    for (const s of sessions.values()) if (s.status === 'open' && s.expires_at <= now()) expire(s, 'its time limit passed');
  }
  const sweeper = setInterval(sweep, 15_000);
  sweeper.unref();

  function successUrl(s: Session) { return s.success_url.replace('{CHECKOUT_SESSION_ID}', s.id); }

  function lineItems(s: Session) {
    return { object: 'list', has_more: false, url: `/v1/checkout/sessions/${s.id}/line_items`, data: s._lines.map((l, i) => ({ id: `li_${s.id.slice(8, 20)}${i}`, object: 'item', amount_subtotal: l.unit_amount * l.quantity, amount_total: l.unit_amount * l.quantity, currency: l.currency, description: l.name, quantity: l.quantity, price: { object: 'price', unit_amount: l.unit_amount, currency: l.currency } })) };
  }

  function state(basket?: string) {
    const ofBasket = (m?: Record<string, string>, r?: string | null) => !basket || basketOf(m, r) === basket;
    const ss = [...sessions.values()].filter((s) => ofBasket(s.metadata, s.client_reference_id)).reverse().slice(0, 40);
    return {
      webhookUrl: webhookUrl(),
      sessions: ss.map((s) => ({ ...publicSession(s), lines: s._lines, attempts: s._attempts, intent: s.payment_intent ? intents.get(s.payment_intent) : null })),
      refunds: [...refunds.values()].filter((r) => ofBasket(intents.get(r.payment_intent)?.metadata)).reverse(),
      deliveries: deliveries.filter((d) => !basket || d.basketId === basket).slice(-60).reverse().map((d) => ({ ...d, body: undefined, signature: d.headers['Stripe-Signature'] })),
    };
  }

  /** The payment page in the session's locale (Plaza sends the basket's language), English otherwise. */
  const words = (s?: Session) => PAY_TEXT[(s?.locale ?? '').slice(0, 2) as keyof typeof PAY_TEXT] ?? PAY_TEXT.en;
  function payShell(s: Session | undefined, body: string) {
    const w = words(s);
    return mockPage({ title: 'Stripe Checkout', imitates: 'Stripe Checkout · test cards only, nothing is charged', bar: w.bar, lang: w.lang, body });
  }
  const money = (s: Session) => `${s.currency.toUpperCase()} ${(s.amount_total / 100).toFixed(2)}`;
  function payPage(s: Session, error?: string) {
    const w = words(s);
    const lang = (['en', 'de', 'fr', 'it'] as const).find((l) => l === w.lang) ?? 'en';
    const lines = s._lines.map((l) => `<div style="display:flex;justify-content:space-between;gap:8px"><span>${escapeHtml(l.name)}${l.quantity > 1 ? ` × ${l.quantity}` : ''}</span><span class="tab">${(l.unit_amount * l.quantity / 100).toFixed(2)}</span></div>`).join('');
    const until = new Date(s.expires_at * 1000).toLocaleTimeString('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit' });
    const err = error === 'declined' ? w.declined : error === 'unknown' ? w.unknown : error === 'details' ? w.details : '';
    // The card holder's name for the helper: from the e-mail Plaza sent ("anna.muster@…" → "Anna Muster").
    const holder = (s.customer_email ?? '').split('@')[0]!.split(/[._-]+/).filter(Boolean).map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(' ');
    const fill = (number: string) => ({ card: number, exp: '12 / 30', cvc: '123', ...(holder ? { holder } : {}) });
    const [plain, ...others] = TEST_CARDS;
    const opt = (t: (typeof TEST_CARDS)[number]) => ({ badge: t.outcome === 'succeeds' ? '✓' : t.outcome === 'declined' ? '✕' : '3D', title: t.outcome === 'succeeds' ? w.helper.succeeds : w.cards[t.outcome].label, meta: t.outcome === 'succeeds' ? t.number : w.cards[t.outcome].note, fill: fill(t.number) });
    const helper = demoHelper({
      formId: 'pay-form',
      text: { ...HELPER_CHROME[lang], title: w.helper.title, intro: w.helper.intro, auto: w.helper.auto, foot: w.helper.foot, group: w.helper.group },
      groups: [[opt(plain)], others.map(opt)],
    });
    return mockPage({ title: 'Stripe Checkout', imitates: 'Stripe Checkout', bar: w.bar, lang: w.lang, extraCss: PAY_CSS + DEMO_HELPER_CSS, after: `${helper}<script>${DEMO_HELPER_JS}</script>`, body: `<div><div class="lbl">${w.payTo}</div><h1 class="tab">${money(s)}</h1></div>
      <div class="card" style="display:grid;gap:4px">${lines}</div>
      ${err ? `<p class="err" role="alert">${escapeHtml(err)}</p>` : ''}
      <form method="post" id="pay-form" style="display:grid;gap:12px">
        ${s.customer_email ? `<label class="field">${w.email}<input type="email" value="${escapeHtml(s.customer_email)}" readonly></label>` : ''}
        <div class="field">${w.cardDetails}<div class="cardbox"><input name="card" inputmode="numeric" placeholder="1234 1234 1234 1234" autocomplete="off" aria-label="${w.card}" required>
          <div class="split"><input name="exp" placeholder="${w.expiry}" autocomplete="off" aria-label="${w.expiry}" required><input name="cvc" inputmode="numeric" placeholder="${w.cvc}" autocomplete="off" aria-label="${w.cvc}" required></div></div></div>
        <label class="field">${w.cardName}<input name="holder" autocomplete="off"></label>
        <button class="cta" type="submit" name="action" value="pay" data-dh-submit>${w.pay(money(s))}</button></form>
      <form method="post"><button class="cta ghost" type="submit" name="action" value="cancel">${w.cancel}</button></form>
      <p class="subtle">${w.expires(until)}</p>` });
  }
  function threeDsPage(s: Session, card: string) {
    const w = words(s);
    return payShell(s, `<div><div class="lbl">${w.bank}</div><h1>${w.confirmTitle}</h1></div>
      <p class="muted">${w.asks(money(s), card.slice(-4))}</p>
      <form method="post" style="display:grid;gap:8px"><input type="hidden" name="card" value="${card}">
        <button class="cta" name="step" value="3ds-ok" type="submit">${w.confirm}</button>
        <button class="cta ghost" name="step" value="3ds-fail" type="submit">${w.refuse}</button></form>`);
  }

  return mock;
}

function publicSession(s: Session): Obj {
  const { _lines, _attempts, ...rest } = s;
  void _lines; void _attempts;
  return rest;
}

const PAY_CSS = `.cardbox{border:1px solid var(--border-control);border-radius:6px;overflow:hidden;background:#fff}
.cardbox input{width:100%;min-height:42px;padding:0 12px;border:0;font:400 15px var(--font-sans)}
.cardbox .split{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--border-control)}
.cardbox .split input+input{border-left:1px solid var(--border-control)}
.cardbox input:focus{outline:2px solid var(--accent);outline-offset:-2px}`;

/** MM/YY (spaces and the slash optional), not before this month. */
function expiryOk(exp?: string): boolean {
  const m = /^\s*(0[1-9]|1[0-2])\s*\/?\s*(\d{2})\s*$/.exec(exp ?? '');
  if (!m) return false;
  const now = new Date();
  const year = 2000 + Number(m[2]);
  return year > now.getFullYear() || (year === now.getFullYear() && Number(m[1]) >= now.getMonth() + 1);
}

