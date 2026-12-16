// Run inside the Umami container by setup-stats.sh: gives the dashboard's "admin" a password of
// its own and creates the sites the pages count for. Safe to run again.
// The ids are those of apps/web/src/lib/track.ts: a page says which site it counts for.
const SITES = [
  { id: '0c268647-09ef-4862-b86e-acb2bc246be0', name: 'Pareto', domain: process.env.SITE_DOMAIN },
  { id: 'ec55a02f-d397-47f3-9f07-8a81042e7b3b', name: 'Paths', domain: process.env.PATHS_DOMAIN },
  { id: '4d6cf11b-adbc-4d1c-bf31-a2fff311195a', name: 'Prism', domain: process.env.PRISME_DOMAIN },
  // Pendular (deploy/pendular): the real company and the demo, counted apart.
  { id: '419ad429-a5aa-4d68-a034-1474656094ae', name: 'Pendular', domain: process.env.PENDULAR_DOMAIN },
  { id: '2264af62-fb25-4864-950e-06c22e2482d0', name: 'Pendular demo', domain: process.env.PENDULAR_DEMO_DOMAIN },
  // The Plaza demo's shop (deploy/plaza, apps/plaza/src/track.ts; its Paths counts for "Paths").
  { id: '8f3c2a61-5d4e-4b7a-9c1f-2e6d8a0b4c37', name: 'Plaza demo', domain: process.env.PLAZA_DEMO_DOMAIN },
];
const BASE = 'http://127.0.0.1:3000/api';
const wanted = process.env.ADMIN_PASSWORD;
if (!wanted || wanted.length < 8) throw new Error('ADMIN_PASSWORD: at least 8 characters');

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const login = async (password) => (await call('POST', '/auth/login', { username: 'admin', password })).body?.token;

let token = await login(wanted);
if (!token) {
  // A new installation: Umami creates "admin" with the password "umami".
  const first = await login('umami');
  if (!first) throw new Error('cannot log in as admin: neither with UMAMI_ADMIN_PASSWORD of .env nor with the password of a new installation');
  const changed = await call('POST', '/me/password', { currentPassword: 'umami', newPassword: wanted }, first);
  if (changed.status !== 200) throw new Error(`the password of admin was not changed: ${changed.status} ${JSON.stringify(changed.body)}`);
  token = await login(wanted);
  if (!token) throw new Error('the password of admin was changed, but logging in with it fails');
  console.log('admin: password set');
}

for (const s of SITES) {
  const there = await call('GET', `/websites/${s.id}`, null, token);
  if (there.status === 200 && there.body?.id === s.id) {
    // There already: its name and domain brought up to date (Prisme became Prism, on a new host).
    const domain = s.domain || there.body.domain;
    if (there.body.name === s.name && there.body.domain === domain) {
      console.log(`${s.name}: already there`);
      continue;
    }
    const changed = await call('POST', `/websites/${s.id}`, { name: s.name, domain }, token);
    if (changed.status !== 200) throw new Error(`${s.name} was not updated: ${changed.status} ${JSON.stringify(changed.body)}`);
    console.log(`${s.name}: updated (was ${there.body.name}, ${there.body.domain}; now ${domain})`);
    continue;
  }
  const made = await call('POST', '/websites', { id: s.id, name: s.name, domain: s.domain || 'localhost' }, token);
  if (made.status !== 200) throw new Error(`${s.name} was not created: ${made.status} ${JSON.stringify(made.body)}`);
  console.log(`${s.name}: created (${s.domain || 'localhost'})`);
}
