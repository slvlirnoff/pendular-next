#!/usr/bin/env node
/**
 * Sets up the real company of a production API (PARKING_MODE=production). Idempotent: run it again after
 * a change to the file, it only adds what is missing and links what is not linked yet.
 *
 *   PARKING_ADMIN_TOKEN=… node apps/parking-api/scripts/bootstrap.mjs company.json [--api http://127.0.0.1:8789] [--links]
 *
 * company.json (keep it out of git; names, e-mails and addresses are real):
 *   {
 *     "company": { "id": "pathworks", "name": "PathWorks Tech Sàrl", "lang": "fr" },
 *     "modules": { "parking": false, "fleet": false, "carpool": false, "travelExpense": true },
 *     "site": { "id": "office", "name": "Office", "address": "<street, postcode town>", "lat": 46.5, "lon": 6.6 },
 *     "people": [
 *       { "id": "P-001", "firstName": "…", "lastName": "…", "email": "…", "desk": "mobilityManager",
 *         "home": { "address": "<street>", "postcode": "<postcode>", "town": "<town>" } }
 *     ]
 *   }
 *
 * Each person is an employee (their own app). "desk": a role gives them the desk too, linked to their
 * employee record (one sign-in, a switch between the desk and their app; they never decide their own file).
 * The first desk person is the first desk user. --links prints a one-time set-password link (72 h) per
 * person; with the company sign-in (PARKING_OIDC_*) nobody needs one.
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const api = (opt('api', process.env.PARKING_API_URL ?? 'http://127.0.0.1:8789')).replace(/\/$/, '');
const token = process.env.PARKING_ADMIN_TOKEN;
if (!file || !token) {
  console.error('usage: PARKING_ADMIN_TOKEN=… node bootstrap.mjs company.json [--api URL] [--links]');
  process.exit(2);
}
const cfg = JSON.parse(readFileSync(file, 'utf8'));
const people = cfg.people ?? [];
const deskPeople = people.filter((p) => p.desk);
if (!cfg.company?.id || !cfg.company?.name || !deskPeople.length) {
  console.error('company.id, company.name and at least one person with "desk" are needed');
  process.exit(2);
}

async function call(method, path, body, as) {
  const headers = { 'content-type': 'application/json', 'x-admin-token': token, 'x-audit-reason': encodeURIComponent('Bootstrap of the company') };
  if (as) headers['x-demo-user'] = as;
  const res = await fetch(`${api}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  const out = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${out?.message ?? text}`);
  return out;
}
const fullName = (p) => `${p.firstName} ${p.lastName}`.trim();

const health = await call('GET', '/api/health');
if (health.mode !== 'production') throw new Error(`${api} is not in production mode (mode: ${health.mode ?? 'demo'})`);

// 1. The company and its first desk user (a fresh server), or a check that this is the same company.
const first = deskPeople[0];
const boot = await call('POST', '/api/admin/bootstrap', { companyId: cfg.company.id, companyName: cfg.company.name, lang: cfg.company.lang, deskUser: { name: fullName(first), email: first.email, role: first.desk } });
const me = boot.deskUser;
if (!me) throw new Error(`no desk user with ${first.email}`);
console.log(boot.created ? `created ${boot.companyId}, desk user ${me}` : `${boot.companyId} already set up`);

// 2. The site.
const co = await call('GET', '/api/company', undefined, me);
if (cfg.site && !co.sites.some((s) => s.id === cfg.site.id)) {
  const s = cfg.site;
  await call('POST', '/api/sites', { id: s.id, name: s.name, address: s.address, location: { lat: s.lat, lon: s.lon }, openingHours: s.openingHours ?? { from: '07:00', to: '19:00' }, arrivalWindow: s.arrivalWindow ?? { from: '08:00', to: '09:00' }, shifts: [] }, me);
  console.log(`site ${s.id} added`);
}

// 3. Modules (absent = on).
if (cfg.modules) {
  await call('PUT', '/api/company/config', { modules: cfg.modules }, me);
  console.log(`modules: ${Object.entries(cfg.modules).map(([k, v]) => `${k} ${v ? 'on' : 'off'}`).join(', ')}`);
}

// 4. Employees (one upload, adds and updates only).
const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csv = [['id', 'firstName', 'lastName', 'email', 'address', 'postcode', 'town'].join(','), ...people.map((p) => [p.id, p.firstName, p.lastName, p.email, p.home?.address, p.home?.postcode, p.home?.town].map(q).join(','))].join('\n');
const mapping = { id: 'id', firstName: 'firstName', lastName: 'lastName', email: 'email', address: 'address', postcode: 'postcode', town: 'town' };
const up = await call('POST', '/api/employees/upload', { csv, mapping }, me);
if (up.errors?.length) throw new Error(`upload: ${up.errors.map((e) => `line ${e.line}: ${e.message}`).join('; ')}`);
console.log(`employees: ${up.added} added, ${up.updated} updated`);

// 5. Desk users, each linked to their own employee record.
const users = await call('GET', '/api/desk-users', undefined, me);
const next = [...users];
for (const p of deskPeople) {
  const i = next.findIndex((u) => u.email?.toLowerCase() === p.email.toLowerCase());
  if (i < 0) next.push({ id: `desk-${p.id.toLowerCase()}`, name: fullName(p), role: p.desk, readOnly: false, email: p.email.toLowerCase(), employeeId: p.id });
  else next[i] = { ...next[i], employeeId: p.id };
}
await call('PUT', '/api/desk-users', next, me);
console.log(`desk users: ${next.map((u) => `${u.name} (${u.role}${u.employeeId ? `, app ${u.employeeId}` : ''})`).join(', ')}`);

// 6. Set-password links.
if (args.includes('--links')) {
  for (const p of people) {
    const l = await call('POST', '/api/admin/password-link', { email: p.email });
    console.log(`${l.name}: ${l.url}  (${l.hours} h, once)`);
  }
}
console.log(health.signIn?.sso ? `sign-in: ${health.signIn.sso}${health.signIn.password ? ' or password' : ''}` : 'sign-in: password (run with --links)');
