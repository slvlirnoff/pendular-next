/**
 * Plaza Admin API (Hono), under /admin/api. Staff sign in with e-mail and password; the session
 * cookie carries role and operator. Operators see only their own bookings and revenue; support
 * refunds up to CHF 200; admin does everything. Every write and export goes to audit_log.
 */
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { SqlClient, StaffRole } from '@pareto/plaza-db';
import { MOCKS, seedShop } from '@pareto/plaza-db';
import { checkPassword, hashPassword, signer, SESSION_COOKIE, SESSION_HOURS, SUPPORT_REFUND_LIMIT_CHF, DEMO_STAFF, type Session } from './auth.js';
import * as Q from './queries.js';
import { exportBody, FORMATS, toPdf, toXlsx, toCsv, type Format, type Sheet } from './export.js';
import { label, type Lang } from './labels.js';

export interface AppOptions {
  db: SqlClient;
  secret: string;
  /** Demo mode: the login page lists the demo accounts. */
  demo?: boolean;
  /** Partners hub (e.g. http://localhost:8800) and its admin token, for fault switches. */
  partners?: { hub: string; token: string; mocks?: Record<string, string> };
  /** The shop API, to replay a webhook (e.g. http://localhost:8791). */
  plazaApi?: string;
  /** The demo's admin token (DEMO_ADMIN_TOKEN), kept here: the #/demo full reset sends it to the shop API. */
  demoToken?: string;
  /** After a full reset, fill the empty shop with the demo history again (seedShop). */
  reseed?: boolean;
  now?: () => Date;
  secure?: boolean;
}

type Env = { Variables: { session: Session } };

/** Faults the partner mocks offer (partner contract, 16 Dec 2026). */
export const FAULTS = [
  { name: 'ondemand.shuttle_full', mock: 'ondemand', kind: 'boolean' },
  { name: 'smapi.confirm_timeout', mock: 'smapi', kind: 'boolean' },
  { name: 'stripe.webhook_delay_s', mock: 'stripe', kind: 'number' },
] as const;

const today = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(now);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function createApp(o: AppOptions) {
  const { db } = o;
  const now = o.now ?? (() => new Date());
  const sessions = signer(o.secret);
  const revoked = new Set<string>();
  const app = new Hono<Env>().basePath('/admin/api');

  const audit = (staff: string | null, action: string, target: string | null, detail: unknown = {}) =>
    db.query('insert into audit_log (staff_id, action, target, detail) values ($1,$2,$3,$4)', [staff, action, target, JSON.stringify(detail)]);
  const scope = (c: Context<Env>): Q.Scope => ({ operator: c.get('session').operator });
  const range = (c: Context<Env>): Q.Range => {
    const t = today(now());
    const to = DATE.test(c.req.query('to') ?? '') ? c.req.query('to')! : t;
    const from = DATE.test(c.req.query('from') ?? '') ? c.req.query('from')! : addDays(to, -6);
    return from <= to ? { from, to } : { from: to, to: from };
  };
  const listArgs = (c: Context<Env>): Q.ListArgs => ({
    page: Number(c.req.query('page') ?? 1) || 1,
    pageSize: Math.min(Number(c.req.query('pageSize') ?? 50) || 50, 200),
    q: c.req.query('q') || undefined,
    status: c.req.query('status') || undefined,
    source: c.req.query('source') || undefined,
    operator: c.req.query('operator') || undefined,
    kind: c.req.query('kind') || undefined,
    range: c.req.query('from') || c.req.query('to') ? range(c) : undefined,
  });
  const lang = (c: Context<Env>): Lang => (['en', 'de', 'fr'].includes(c.req.query('lang') ?? '') ? (c.req.query('lang') as Lang) : 'en');
  const format = (c: Context<Env>): Format | null => (FORMATS.includes(c.req.query('format') as Format) ? (c.req.query('format') as Format) : null);
  const need = (c: Context<Env>, ...roles: StaffRole[]) => (roles.includes(c.get('session').role) ? null : c.json({ error: 'forbidden', message: 'Your role cannot do this.' }, 403));

  async function send(c: Context<Env>, f: Format, s: Sheet, name: string) {
    const r = range(c);
    const out = await exportBody(f, s, s.title, `${r.from} – ${r.to}`);
    await audit(c.get('session').staff, 'export', name, { format: f, rows: s.rows.length, ...r });
    c.header('Content-Type', out.type);
    c.header('Content-Disposition', `attachment; filename="plaza-${name}-${r.from}-${r.to}.${out.ext}"`);
    return c.body(out.body as never);
  }
  const sheet = (l: Lang, title: string, cols: [string, Sheet['columns'][number]['kind']?][], rows: Record<string, unknown>[]): Sheet => ({
    title: label(l, title),
    columns: cols.map(([key, kind]) => ({ key, label: label(l, key), kind })),
    rows,
  });

  app.get('/health', (c) => c.json({ ok: true, demo: !!o.demo }));
  app.get('/demo-accounts', (c) => (o.demo ? c.json(DEMO_STAFF.map(({ email, name, role, operator, password }) => ({ email, name, role, operator, password }))) : c.json([])));

  app.post('/login', async (c) => {
    const { email, password } = (await c.req.json().catch(() => ({}))) as { email?: string; password?: string };
    const u = (await db.query<{ id: string; role: StaffRole; operator: string | null; password_hash: string; name: string; email: string; lang: string }>('select * from staff_user where lower(email) = lower($1)', [email ?? ''])).rows[0];
    const ok = await checkPassword(password ?? '', u?.password_hash);
    if (!u || !ok) {
      await audit(null, 'login_failed', email ?? null);
      return c.json({ error: 'bad_credentials', message: 'E-mail or password is wrong.' }, 401);
    }
    setCookie(c, SESSION_COOKIE, sessions.issue({ staff: u.id, role: u.role, operator: u.operator }, now().getTime()), { httpOnly: true, sameSite: 'Lax', path: '/admin', maxAge: SESSION_HOURS * 3600, secure: !!o.secure });
    await audit(u.id, 'login', u.email);
    return c.json({ id: u.id, name: u.name, email: u.email, role: u.role, operator: u.operator, lang: u.lang });
  });

  app.use('*', async (c, next) => {
    if (['/admin/api/login', '/admin/api/health', '/admin/api/demo-accounts'].includes(c.req.path)) return next();
    const s = sessions.read(getCookie(c, SESSION_COOKIE), now().getTime());
    if (!s || revoked.has(s.sid)) return c.json({ error: 'signed_out', message: 'Please sign in.' }, 401);
    c.set('session', s);
    return next();
  });

  app.post('/logout', async (c) => {
    revoked.add(c.get('session').sid);
    deleteCookie(c, SESSION_COOKIE, { path: '/admin' });
    await audit(c.get('session').staff, 'logout', null);
    return c.json({ ok: true });
  });
  app.get('/me', async (c) => {
    const u = (await db.query('select id, name, email, role, operator, lang from staff_user where id = $1', [c.get('session').staff])).rows[0];
    return u ? c.json(u) : c.json({ error: 'signed_out', message: 'Please sign in.' }, 401);
  });
  app.put('/me/lang', async (c) => {
    const { lang: l } = (await c.req.json().catch(() => ({}))) as { lang?: string };
    if (!['en', 'de', 'fr'].includes(l ?? '')) return c.json({ error: 'bad_lang', message: 'Unknown language.' }, 400);
    await db.query('update staff_user set lang = $1 where id = $2', [l, c.get('session').staff]);
    return c.json({ ok: true });
  });

  app.get('/overview', async (c) => c.json({ range: range(c), ...(await Q.overview(db, scope(c), range(c))) }));
  app.get('/baskets/stats', async (c) => c.json({ range: range(c), ...(await Q.basketStats(db, scope(c), range(c))) }));

  app.get('/baskets', async (c) => {
    const f = format(c);
    const l = lang(c);
    const data = await Q.baskets(db, scope(c), f ? { ...listArgs(c), page: 1, pageSize: 10_000 } : listArgs(c));
    if (f) return send(c, f, sheet(l, 'baskets', [['id'], ['created_at', 'datetime'], ['status'], ['source'], ['partner_site'], ['customer'], ['kinds'], ['value', 'chf'], ['extended_count', 'int'], ['last_step'], ['order_id']], data.rows), 'baskets');
    return c.json(data);
  });
  app.get('/baskets/:id', async (c) => {
    const d = await Q.basketDetail(db, scope(c), c.req.param('id'));
    return d ? c.json(d) : c.json({ error: 'not_found', message: 'No such basket.' }, 404);
  });

  app.get('/orders', async (c) => {
    const f = format(c);
    const l = lang(c);
    const data = await Q.orders(db, scope(c), f ? { ...listArgs(c), page: 1, pageSize: 10_000 } : listArgs(c));
    if (f) {
      const rows = data.rows.map((r) => ({ ...r, bookings: ((r as { bookings: { operator: string; status: string }[] | null }).bookings ?? []).map((b) => `${b.operator}: ${b.status}`).join(', ') }));
      const op = !!scope(c).operator;
      return send(c, f, sheet(l, 'orders', [['number'], ['created_at', 'datetime'], ['customer'], ...(op ? [] : [['email'] as [string]]), ['source'], ['items'], ['travellers', 'int'], ['total_chf', 'chf'], ['status'], ['bookings']], rows), 'orders');
    }
    return c.json(data);
  });
  app.get('/orders/:id', async (c) => {
    const d = await Q.orderDetail(db, scope(c), c.req.param('id'));
    return d ? c.json(d) : c.json({ error: 'not_found', message: 'No such order.' }, 404);
  });

  // Refund: a whole order, one booking, or one traveller ("my son can't come"). Everything is read and
  // written in one transaction that locks the order row, so two refunds sent at once cannot over-refund.
  app.post('/orders/:id/refund', async (c) => {
    const denied = need(c, 'admin', 'support');
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { bookingId?: string; travellerId?: string; amount?: number; reason?: string };
    const reason = (body.reason ?? '').trim();
    if (!reason) return c.json({ error: 'reason_required', message: 'Give a reason.' }, 400);
    const d = await Q.orderDetail(db, scope(c), c.req.param('id'));
    if (!d) return c.json({ error: 'not_found', message: 'No such order.' }, 404);
    const orderId = (d.order as unknown as { id: string }).id;
    const session = c.get('session');
    const staff = session.staff;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    class Refuse extends Error { constructor(public code: string, msg: string, public status: 400 | 403 | 404 | 409) { super(msg); } }
    try {
      const amount = await db.tx(async (q) => {
        const order = (await q.query<{ id: string; basket_id: string; total_chf: number }>('select id, basket_id, total_chf from orders where id = $1 for update', [orderId])).rows[0]!;
        type Bk = { id: string; amount_chf: number; status: string; operator: string };
        let bookings = (await q.query<Bk>('select id, amount_chf, status, operator from booking where order_id = $1 order by operator', [order.id])).rows;
        if (session.operator) bookings = bookings.filter((b) => b.operator === session.operator);
        const refunds = (await q.query<{ booking_id: string | null; ticket_id: string | null; amount_chf: number }>('select booking_id, ticket_id, amount_chf from refund where order_id = $1', [order.id])).rows;
        const tickets = (await q.query<{ id: string; booking_id: string; traveller_id: string | null; status: string; cancelled_by: string | null; refund_pending_chf: number | string | null }>(
          'select k.id, k.booking_id, k.traveller_id, k.status, k.cancelled_by, k.refund_pending_chf from ticket k join booking b on b.id = k.booking_id where b.order_id = $1 order by k.id', [order.id])).rows;
        const items = (await q.query<{ operator: string; travellers: { traveller_id: string; price_chf?: number }[] }>('select operator, travellers from basket_item where basket_id = $1', [order.basket_id])).rows;
        // What is left to refund on a booking: its price less what was paid back on it (a traveller's own refund or an operator
        // cancel paid back included) and less what is still owed after an operator cancel (that goes back with "Pay back").
        const pendingOn = (b: Bk) => tickets.filter((k) => k.booking_id === b.id).reduce((t, k) => t + Number(k.refund_pending_chf ?? 0), 0);
        const left = (b: Bk) => r2(Number(b.amount_chf) - refunds.filter((r) => r.booking_id === b.id).reduce((t, r) => t + Number(r.amount_chf), 0) - pendingOn(b));
        // One traveller's share of a booking: the per-passenger prices of the operator's items, else an equal split.
        const share = (b: Bk, travellerId: string) => {
          const per = items.filter((i) => i.operator === b.operator).map((i) => i.travellers.find((t) => t.traveller_id === travellerId)?.price_chf);
          if (per.length && per.every((x) => typeof x === 'number')) return r2(per.reduce((t, x) => t + (x as number), 0));
          const n = tickets.filter((k) => k.booking_id === b.id).length;
          return n ? r2(Number(b.amount_chf) / n) : 0;
        };
        // Parts to refund: [booking, max amount, ticket to cancel].
        let parts: { b: Bk; max: number; ticket: string | null }[];
        if (body.travellerId) {
          const own = tickets.filter((k) => k.traveller_id === body.travellerId && k.status === 'valid' && bookings.some((b) => b.id === k.booking_id));
          if (!own.length) throw new Refuse('not_found', 'This traveller has no valid ticket on this order.', 404);
          parts = own.map((k) => { const b = bookings.find((x) => x.id === k.booking_id)!; return { b, max: Math.min(share(b, body.travellerId!), left(b)), ticket: k.id }; });
        } else {
          // A booking the operator withdrew whole (a pass cancelled in its portal) is paid back with "Pay back" on its ticket, not here.
          const withdrawn = (b: Bk) => { const own = tickets.filter((k) => k.booking_id === b.id); return own.length > 0 && own.every((k) => k.status === 'cancelled' && k.cancelled_by === 'operator'); };
          const asked = body.bookingId ? bookings.filter((b) => b.id === body.bookingId) : bookings;
          if (!asked.length) throw new Refuse('not_found', 'No such booking on this order.', 404);
          const targets = asked.filter((b) => !withdrawn(b));
          if (!targets.length) throw new Refuse('operator_cancelled', 'The operator cancelled this: pay it back with "Pay back" on the ticket.', 409);
          parts = targets.map((b) => ({ b, max: left(b), ticket: null }));
        }
        const max = r2(parts.reduce((t, x) => t + Math.max(0, x.max), 0));
        const amount = body.amount == null ? max : r2(Number(body.amount));
        // A traveller who rode free (a child under 12 on mybuxi, GA on the train) has CHF 0 to give back: cancel the ticket only.
        const freeTraveller = !!body.travellerId && max === 0 && amount === 0;
        if (!freeTraveller && (!(amount > 0) || amount > max + 0.001)) throw new Refuse('bad_amount', `The amount must be between CHF 0.01 and CHF ${max.toFixed(2)}.`, 400);
        if (session.role === 'support' && amount > SUPPORT_REFUND_LIMIT_CHF) throw new Refuse('over_limit', `Support can refund up to CHF ${SUPPORT_REFUND_LIMIT_CHF}. Ask an admin.`, 403);
        let rest = amount;
        for (const x of parts) {
          const part = r2(Math.min(rest, x.max));
          if (part <= 0 && !x.ticket) continue;
          rest = r2(rest - part);
          const rid = `R-A${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          if (part > 0) {
            await q.query('insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, stripe_refund_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)', [rid, order.id, x.b.id, x.ticket, part, reason, `re_admin_${rid}`, staff]);
          }
          const bookingDone = left(x.b) - part <= 0.001;
          if (x.ticket) await q.query(`update ticket set status = 'cancelled' where id = $1`, [x.ticket]);
          const stillValid = tickets.some((k) => k.booking_id === x.b.id && k.status === 'valid' && k.id !== x.ticket);
          if (bookingDone || !stillValid) {
            await q.query(`update booking set status = 'cancelled' where id = $1`, [x.b.id]);
            await q.query(`update ticket set status = 'cancelled' where booking_id = $1`, [x.b.id]);
          }
          await q.query(`insert into event (basket_id, order_id, source, direction, type, payload) values ($1,$2,'admin','internal','refund_issued',$3)`,
            [order.basket_id, order.id, JSON.stringify({ booking: x.b.id, operator: x.b.operator, ticket: x.ticket, traveller: body.travellerId ?? null, amount_chf: part, reason, staff })]);
        }
        const tot = (await q.query<{ t: number }>('select coalesce(sum(amount_chf),0) t from refund where order_id = $1', [order.id])).rows[0]!.t;
        await q.query('update orders set status = $1 where id = $2', [Number(tot) >= Number(order.total_chf) - 0.001 ? 'refunded' : 'partially_refunded', order.id]);
        return amount;
      });
      await audit(staff, 'refund', orderId, { amount, bookingId: body.bookingId ?? null, travellerId: body.travellerId ?? null, reason });
    } catch (e) {
      if (e instanceof Refuse) return c.json({ error: e.code, message: e.message }, e.status);
      throw e;
    }
    return c.json(await Q.orderDetail(db, scope(c), orderId));
  });

  app.post('/bookings/:id/cancel', async (c) => {
    const denied = need(c, 'admin', 'support');
    if (denied) return denied;
    const { reason } = (await c.req.json().catch(() => ({}))) as { reason?: string };
    if (!reason?.trim()) return c.json({ error: 'reason_required', message: 'Give a reason.' }, 400);
    const b = (await db.query<{ id: string; order_id: string; basket_id: string; status: string; operator: string; gateway: string }>('select * from booking where id = $1', [c.req.param('id')])).rows[0];
    if (!b) return c.json({ error: 'not_found', message: 'No such booking.' }, 404);
    if (b.status === 'cancelled') return c.json({ error: 'already_cancelled', message: 'This booking is already cancelled.' }, 409);
    await db.query(`update booking set status = 'cancelled' where id = $1`, [b.id]);
    await db.query(`insert into event (basket_id, order_id, source, direction, type, payload) values ($1,$2,'admin','internal','booking_cancelled',$3)`, [b.basket_id, b.order_id, JSON.stringify({ booking: b.id, operator: b.operator, reason, staff: c.get('session').staff, money_returned: false })]);
    await db.query(`update ticket set status = 'cancelled' where booking_id = $1`, [b.id]);
    await audit(c.get('session').staff, 'cancel_booking', b.id, { reason, moneyReturned: false });
    return c.json(await Q.orderDetail(db, scope(c), b.order_id));
  });

  // An operator cancelled one traveller's ticket (e.g. mybuxi through its Perron portal): the shop marked it
  // refund pending. Paying it back moves real money (Stripe), so the shop API does it; this route checks the
  // role and the limit, then asks the shop.
  app.post('/tickets/:id/settle', async (c) => {
    const denied = need(c, 'admin', 'support');
    if (denied) return denied;
    if (!o.plazaApi || !o.demoToken) return c.json({ error: 'not_configured', message: 'Paying back is not set up on this server.' }, 409);
    const t = (await db.query<{ id: string; order_id: string; basket_id: string; cancelled_by: string | null; refund_pending_chf: number | string }>(
      'select t.id, b.order_id, b.basket_id, t.cancelled_by, t.refund_pending_chf from ticket t join booking b on b.id = t.booking_id where t.id = $1', [c.req.param('id')])).rows[0];
    if (!t) return c.json({ error: 'not_found', message: 'No such ticket.' }, 404);
    const pending = Number(t.refund_pending_chf ?? 0);
    if (t.cancelled_by !== 'operator' || pending <= 0) return c.json({ error: 'not_pending', message: 'Nothing is pending on this ticket.' }, 409);
    const session = c.get('session');
    if (session.role === 'support' && pending > SUPPORT_REFUND_LIMIT_CHF) return c.json({ error: 'over_limit', message: `Support refunds up to CHF ${SUPPORT_REFUND_LIMIT_CHF}.` }, 403);
    const fid = t.id.replace(/^T-/, '');
    let res: Response;
    try {
      res = await fetch(`${o.plazaApi}/api/backoffice/baskets/${encodeURIComponent(t.basket_id)}/tickets/${encodeURIComponent(fid)}/settle`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Backoffice-Token': o.demoToken }, body: JSON.stringify({ staff: session.staff }), signal: AbortSignal.timeout(20_000),
      });
    } catch {
      return c.json({ error: 'shop_unreachable', message: 'The shop did not answer. Try again.' }, 502);
    }
    const out = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    if (!res.ok) return c.json({ error: out.error ?? 'settle_failed', message: out.message ?? 'The shop could not pay this back.' }, res.status === 409 ? 409 : 502);
    await audit(session.staff, 'settle_operator_cancel', t.id, { amount: pending });
    return c.json(await Q.orderDetail(db, scope(c), t.order_id));
  });

  app.post('/tickets/:id/resend', async (c) => {
    const denied = need(c, 'admin', 'support');
    if (denied) return denied;
    const t = (await db.query<{ id: string; booking_id: string; order_id: string; basket_id: string }>('select t.id, t.booking_id, b.order_id, b.basket_id from ticket t join booking b on b.id = t.booking_id where t.id = $1', [c.req.param('id')])).rows[0];
    if (!t) return c.json({ error: 'not_found', message: 'No such ticket.' }, 404);
    await db.query('update ticket set resent_count = resent_count + 1 where id = $1', [t.id]);
    await db.query(`insert into event (basket_id, order_id, source, direction, type, payload) values ($1,$2,'admin','internal','ticket_resent',$3)`, [t.basket_id, t.order_id, JSON.stringify({ ticket: t.id, staff: c.get('session').staff })]);
    await audit(c.get('session').staff, 'resend_ticket', t.id);
    return c.json({ ok: true });
  });

  app.get('/customers', async (c) => {
    const f = format(c);
    const data = await Q.customers(db, scope(c), f ? { ...listArgs(c), page: 1, pageSize: 10_000 } : listArgs(c));
    // An operator's export has the name only (no e-mail, SwissPass id or cards).
    const contact: [string][] = scope(c).operator ? [] : [['email'], ['swisspass_uid'], ['travel_cards']];
    if (f) return send(c, f, sheet(lang(c), 'customers', [['id'], ['name'], ...contact, ['orders', 'int'], ['spent', 'chf'], ['last_order', 'datetime'], ['created_at', 'date']], data.rows.map((r) => ({ ...r, travel_cards: ((r as { travel_cards: string[] }).travel_cards ?? []).join(', ') }))), 'customers');
    return c.json(data);
  });
  app.get('/customers/:id', async (c) => {
    const d = await Q.customerDetail(db, scope(c), c.req.param('id'));
    return d ? c.json(d) : c.json({ error: 'not_found', message: 'No such customer.' }, 404);
  });
  app.post('/customers/:id/anonymise', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    const id = c.req.param('id');
    // The customer, their saved companions and everyone in their baskets' travel parties (names on tickets too).
    const found = await db.tx(async (q) => {
      const r = await q.query<{ id: string }>(`update customer set name = 'Anonymised', email = null, phone = null, swisspass_uid = null, travel_cards = '[]', anonymised_at = now() where id = $1 and anonymised_at is null returning id`, [id]);
      if (!r.rows.length) return false;
      await q.query(`update companion set first_name = null, last_name = null, birth_date = null, anonymised_at = now() where customer_id = $1`, [id]);
      await q.query(`update traveller set first_name = null, last_name = null, birth_date = null, companion_id = null, anonymised_at = now() where basket_id in (select id from basket where customer_id = $1)`, [id]);
      await q.query(`update ticket set traveller = 'Anonymised' where booking_id in (select bk.id from booking bk join basket b on b.id = bk.basket_id where b.customer_id = $1)`, [id]);
      return true;
    });
    if (!found) return c.json({ error: 'not_found', message: 'No such customer, or already anonymised.' }, 404);
    await audit(c.get('session').staff, 'anonymise_customer', id);
    return c.json(await Q.customerDetail(db, { operator: null }, id));
  });

  app.get('/rides', async (c) => c.json({ range: range(c), ...(await Q.rides(db, scope(c), range(c))) }));

  app.get('/events', async (c) => {
    const f = format(c);
    const data = await Q.events(db, scope(c), f ? { ...listArgs(c), page: 1, pageSize: 10_000 } : listArgs(c));
    if (f) return send(c, f, sheet(lang(c), 'events', [['ts', 'datetime'], ['source'], ['direction'], ['type'], ['status'], ['duration_ms', 'int'], ['basket_id'], ['order_number'], ['payload']], data.rows), 'events');
    return c.json(data);
  });
  app.post('/events/:id/replay', async (c) => {
    const denied = need(c, 'admin', 'support');
    if (denied) return denied;
    const e = (await db.query<{ id: number; source: string; direction: string; type: string; payload: unknown; basket_id: string | null; order_id: string | null }>('select * from event where id = $1', [Number(c.req.param('id'))])).rows[0];
    if (!e) return c.json({ error: 'not_found', message: 'No such event.' }, 404);
    if (e.direction !== 'webhook') return c.json({ error: 'not_webhook', message: 'Only webhooks can be replayed.' }, 400);
    let status = 'recorded';
    if (o.plazaApi) {
      const path = e.source === 'stripe' ? '/api/webhooks/stripe' : '/api/webhooks/osdm';
      try {
        const res = await fetch(o.plazaApi + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Plaza-Replay': String(e.id) }, body: JSON.stringify({ type: e.type, data: e.payload, replay: true }) });
        status = `sent ${res.status}`;
      } catch (err) {
        status = `failed: ${(err as Error).message}`;
      }
    }
    await db.query(`insert into event (basket_id, order_id, source, direction, type, status, payload) values ($1,$2,'admin','internal','webhook_replayed',$3,$4)`, [e.basket_id, e.order_id, status.startsWith('failed') ? 'failed' : 'ok', JSON.stringify({ event: e.id, type: e.type, result: status })]);
    await audit(c.get('session').staff, 'replay_webhook', String(e.id), { result: status });
    return c.json({ ok: true, result: status });
  });

  app.get('/reports/:name', async (c) => {
    const name = c.req.param('name');
    const r = range(c);
    const data = await Q.report(db, scope(c), name, r);
    if (!data) return c.json({ error: 'not_found', message: 'No such report.' }, 404);
    const f = format(c);
    if (!f) return c.json({ range: r, ...data });
    const l = lang(c);
    const sheets: Sheet[] = [];
    if (name === 'daily-sales') {
      sheets.push(sheet(l, 'daily-sales', [['day', 'date'], ['kind'], ['source'], ['orders', 'int'], ['revenue', 'chf']], data.rows as Record<string, unknown>[]));
      sheets.push(sheet(l, 'refunds', [['day', 'date'], ['amount', 'chf']], (data as { refundsByDay: Record<string, unknown>[] }).refundsByDay));
    } else if (name === 'settlement') {
      sheets.push({ ...sheet(l, 'settlement', [['month'], ['operator'], ['bookings', 'int'], ['gross', 'chf'], ['refunds', 'chf'], ['due', 'chf']], data.rows as Record<string, unknown>[]), note: label(l, 'settlement_note') });
    } else if (name === 'funnel') {
      sheets.push(sheet(l, 'funnel', [['week', 'date'], ['source'], ['created', 'int'], ['checkout', 'int'], ['paid', 'int'], ['abandoned', 'int'], ['expired', 'int'], ['extended', 'int'], ['conversion', 'pct']], data.rows as Record<string, unknown>[]));
    } else {
      const u = data as { rows: Record<string, unknown>[]; zones: Record<string, unknown>[]; noOffer: Record<string, unknown>[] };
      sheets.push(sheet(l, 'utilisation', [['dow', 'int'], ['hour', 'int'], ['n', 'int']], u.rows));
      sheets.push(sheet(l, 'zones', [['zone'], ['n', 'int'], ['revenue', 'chf']], u.zones));
      sheets.push(sheet(l, 'no_offer', [['reason'], ['n', 'int']], u.noOffer));
    }
    await audit(c.get('session').staff, 'export', `report:${name}`, { format: f, ...r });
    const file = `plaza-${name}-${r.from}-${r.to}`;
    if (f === 'xlsx') {
      c.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      c.header('Content-Disposition', `attachment; filename="${file}.xlsx"`);
      return c.body(new Uint8Array(await toXlsx(sheets)) as never);
    }
    if (f === 'pdf') {
      c.header('Content-Type', 'application/pdf');
      c.header('Content-Disposition', `attachment; filename="${file}.pdf"`);
      return c.body(new Uint8Array(await toPdf(label(l, name), `${r.from} – ${r.to}${c.get('session').operator ? ` · ${c.get('session').operator}` : ''}`, sheets)) as never);
    }
    if (f === 'csv') {
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="${file}.csv"`);
      return c.body(toCsv(sheets[0]!));
    }
    return c.json(sheets.map((s) => ({ title: s.title, rows: s.rows })));
  });

  // Settings (admin only): staff, partner faults, audit log.
  app.get('/settings/staff', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    return c.json((await db.query('select id, email, name, role, operator, lang, created_at from staff_user order by role, name')).rows);
  });
  app.post('/settings/staff', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    const b = (await c.req.json().catch(() => ({}))) as { email?: string; name?: string; role?: StaffRole; operator?: string | null; password?: string };
    if (!b.email?.includes('@') || !b.name?.trim()) return c.json({ error: 'bad_staff', message: 'Name and e-mail are required.' }, 400);
    if (!['admin', 'support', 'operator'].includes(b.role ?? '')) return c.json({ error: 'bad_role', message: 'Unknown role.' }, 400);
    if (b.role === 'operator' && !b.operator) return c.json({ error: 'operator_required', message: 'Pick the operator.' }, 400);
    if ((b.password ?? '').length < 8) return c.json({ error: 'weak_password', message: 'The password needs at least 8 characters.' }, 400);
    const id = `S-${Date.now().toString(36)}`;
    try {
      await db.query('insert into staff_user (id, email, name, role, operator, password_hash) values ($1,$2,$3,$4,$5,$6)', [id, b.email.trim(), b.name.trim(), b.role, b.role === 'operator' ? b.operator : null, await hashPassword(b.password!)]);
    } catch {
      return c.json({ error: 'email_taken', message: 'Someone already uses this e-mail.' }, 409);
    }
    await audit(c.get('session').staff, 'add_staff', id, { email: b.email, role: b.role, operator: b.operator ?? null });
    return c.json({ id });
  });
  app.delete('/settings/staff/:id', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    const id = c.req.param('id');
    if (id === c.get('session').staff) return c.json({ error: 'self', message: 'You cannot remove yourself.' }, 400);
    await db.query('delete from staff_user where id = $1', [id]);
    await audit(c.get('session').staff, 'remove_staff', id);
    return c.json({ ok: true });
  });

  const faultsKey = 'partner_faults';
  const readFaults = async () => ((await db.query<{ value: Record<string, boolean | number> }>('select value from setting where key = $1', [faultsKey])).rows[0]?.value ?? {});
  app.get('/settings/faults', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    const v = await readFaults();
    return c.json({ connected: !!o.partners, mocks: MOCKS, faults: FAULTS.map((f) => ({ ...f, value: v[f.name] ?? (f.kind === 'number' ? 0 : false) })) });
  });
  app.put('/settings/faults', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const v = await readFaults();
    for (const f of FAULTS) {
      if (!(f.name in body)) continue;
      const x = body[f.name];
      v[f.name] = f.kind === 'number' ? Math.max(0, Math.min(120, Number(x) || 0)) : !!x;
    }
    await db.query('insert into setting (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value', [faultsKey, JSON.stringify(v)]);
    let pushed: string = 'not connected';
    if (o.partners) {
      const results: string[] = [];
      for (const mock of new Set(FAULTS.map((f) => f.mock))) {
        const base = o.partners.mocks?.[mock];
        if (!base) continue;
        // The mocks know their own switch names (shuttle_full), not the admin's (ondemand.shuttle_full).
        const payload = Object.fromEntries(FAULTS.filter((f) => f.mock === mock).map((f) => [f.name.slice(mock.length + 1), v[f.name] ?? (f.kind === 'number' ? 0 : false)]));
        try {
          const r = await fetch(`${base}/console/faults`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Demo-Admin': o.partners.token }, body: JSON.stringify(payload) });
          results.push(`${mock} ${r.status}`);
        } catch (e) {
          results.push(`${mock} failed`);
        }
      }
      pushed = results.join(', ') || 'no mock urls';
    }
    await audit(c.get('session').staff, 'set_faults', null, { faults: v, pushed });
    return c.json({ ok: true, pushed, faults: v });
  });
  // Demo tools (#/demo): the whole demo afresh. The shop API wipes its baskets and orders, the mocks and the
  // test inbox (X-Demo-Admin, held here, never sent to the browser); then the admin's demo history is seeded again.
  // Any signed-in admin may reset the demo (Cyprien 16.12: it is a demo). One reset at a time.
  let resetting = false;
  app.post('/demo/reset', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    if (!o.demo || !o.plazaApi || !o.demoToken) return c.json({ error: 'not_configured', message: 'The full reset is not set up on this server.' }, 409);
    if (resetting) return c.json({ error: 'in_progress', message: 'A reset is already running.' }, 409);
    resetting = true;
    try {
      return await fullReset(c);
    } finally {
      resetting = false;
    }
  });
  async function fullReset(c: Context) {
    let r: Response;
    try {
      r = await fetch(`${o.plazaApi}/api/demo/reset`, { method: 'POST', headers: { 'X-Demo-Admin': o.demoToken! }, signal: AbortSignal.timeout(20_000) });
    } catch {
      return c.json({ error: 'shop_unreachable', message: 'The shop API did not answer.' }, 502);
    }
    const body = (await r.json().catch(() => ({}))) as { ok?: boolean; scope?: string; partners?: string; people?: string; message?: string };
    if (!r.ok || !body.ok || body.scope !== 'all') return c.json({ error: 'shop_reset_failed', message: `The shop could not reset: ${body.message ?? `HTTP ${r.status}`}` }, 502);
    await db.query('delete from setting where key = $1', [faultsKey]);
    const seeded = o.reseed ? await seedShop(db) : null;
    await audit(c.get('session').staff, 'demo_reset', null, { partners: body.partners, people: body.people, seeded });
    return c.json({ ok: true, partners: body.partners ?? 'not configured', people: body.people ?? 'not configured', seeded });
  }
  app.get('/settings/audit', async (c) => {
    const denied = need(c, 'admin');
    if (denied) return denied;
    return c.json((await db.query('select a.*, s.name staff_name from audit_log a left join staff_user s on s.id = a.staff_id order by a.ts desc, a.id desc limit 200')).rows);
  });

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'server', message: 'Something went wrong on the server.' }, 500);
  });
  return app;
}

/** Creates the demo staff when the table is empty. */
export async function seedStaff(db: SqlClient): Promise<void> {
  const n = (await db.query<{ n: number }>('select count(*)::int n from staff_user')).rows[0]!.n;
  if (n) return;
  for (const s of DEMO_STAFF) await db.query('insert into staff_user (id, email, name, role, operator, password_hash) values ($1,$2,$3,$4,$5,$6)', [s.id, s.email, s.name, s.role, s.operator, await hashPassword(s.password)]);
}
