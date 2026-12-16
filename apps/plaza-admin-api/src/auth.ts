/**
 * Staff sign-in: scrypt password hashes and an HMAC-signed session cookie (HTTP only, 8 hours).
 * Customers sign in on the shop with SwissPass; that never opens the admin.
 */
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { StaffRole } from '@pareto/plaza-db';

export const SESSION_COOKIE = 'plaza_admin';
export const SESSION_HOURS = 8;
const N = 1 << 14;

function scrypt(password: string, salt: Buffer, n: number): Promise<Buffer> {
  return new Promise((ok, ko) => scryptCb(password.normalize('NFC'), salt, 32, { N: n, r: 8, p: 1, maxmem: 64 << 20 }, (e, k) => (e ? ko(e) : ok(k))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return ['scrypt', N, salt.toString('base64url'), (await scrypt(password, salt, N)).toString('base64url')].join('$');
}

const DUMMY = randomBytes(16);
export async function checkPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const p = stored?.split('$');
  if (!p || p.length !== 4 || p[0] !== 'scrypt') {
    await scrypt(password, DUMMY, N);
    return false;
  }
  const want = Buffer.from(p[3]!, 'base64url');
  const got = await scrypt(password, Buffer.from(p[2]!, 'base64url'), Number(p[1]));
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface Session {
  staff: string;
  role: StaffRole;
  operator: string | null;
  sid: string;
  exp: number;
}

export function signer(secret: string) {
  if (secret.length < 32) throw new Error('PLAZA_ADMIN_SECRET must be at least 32 characters');
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('base64url');
  return {
    issue(s: Omit<Session, 'sid' | 'exp'>, nowMs = Date.now()): string {
      const body = Buffer.from(JSON.stringify({ ...s, sid: randomBytes(12).toString('base64url'), exp: nowMs + SESSION_HOURS * 3600_000 })).toString('base64url');
      return `${body}.${sign(body)}`;
    },
    read(value: string | undefined, nowMs = Date.now()): Session | null {
      if (!value) return null;
      const dot = value.lastIndexOf('.');
      if (dot <= 0) return null;
      const body = value.slice(0, dot);
      const sig = Buffer.from(value.slice(dot + 1));
      const want = Buffer.from(sign(body));
      if (sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
      try {
        const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
        return typeof s.staff === 'string' && s.exp > nowMs ? s : null;
      } catch {
        return null;
      }
    },
  };
}

/** Demo staff, one per role; the login page offers them in demo mode. */
export const DEMO_STAFF = [
  { id: 'S-admin', email: 'admin@plaza.demo', name: 'Alex Admin', role: 'admin', operator: null, password: 'plaza-admin' },
  { id: 'S-support', email: 'support@plaza.demo', name: 'Sam Support', role: 'support', operator: null, password: 'plaza-support' },
  { id: 'S-mybuxi', email: 'ops@mybuxi.demo', name: 'Mira (mybuxi)', role: 'operator', operator: 'mybuxi', password: 'plaza-mybuxi' },
  { id: 'S-sbb', email: 'ops@sbb.demo', name: 'Stefan (SBB)', role: 'operator', operator: 'SBB', password: 'plaza-sbb' },
] as const;

/** Support may refund up to this amount per action. */
export const SUPPORT_REFUND_LIMIT_CHF = 200;
