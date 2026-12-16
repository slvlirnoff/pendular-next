#!/usr/bin/env node
/**
 * Checks that the simulation's cards, events and directory agree with the demo data before a run:
 * every plate, employee id, "First Last" of an employee, home town and pool car named in them exists
 * (and belongs together), and nothing speaks of numbered or personal spaces (the demo has none).
 *   node docs/usability/sim/check-coherence.mjs [pilot.json]   -> exit 1 on a problem
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(readFileSync(resolve(process.argv[2] ?? join(HERE, 'pilot.json')), 'utf8'));
const DEMO = process.env.PARKING_DEMO_DIR ?? join(HERE, '..', '..', '..', 'data', 'demo');
// A run on the world's year state (cfg.state "world") checks against that state, not the classic fixtures.
const worldState = cfg.state === 'world' ? JSON.parse(gunzipSync(readFileSync(join(DEMO, 'world', 'state.json.gz'))).toString('utf8')).collections : null;
const emps = worldState ? worldState.employees : JSON.parse(readFileSync(join(DEMO, 'employees.json'), 'utf8')).employees;
const fleet = worldState ? { vehicles: worldState.fleetVehicles } : JSON.parse(readFileSync(join(DEMO, 'fleet.json'), 'utf8'));
const fold = (x) => String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const plates = new Map();
for (const e of emps) for (const p of [...(e.declared?.plates ?? []), ...(e.vehicles ?? []).map((v) => v.plate)]) plates.set(p, e);
for (const v of fleet.vehicles) if (v.plate) plates.set(v.plate, { fleet: v });
const byId = new Map(emps.map((e) => [e.id, e]));
const problems = [];
const SPACE = /\b(space|place|spot)\s*(n[o°]|#|number|\d)|\b(her|his|my|their|your|usual)\s+(own\s+)?(space|spot|parking place)|\b(sa|ma|leur|votre)\s+place\b|\bniveau\s*-?\d|\blevel\s*-?\d/i;

function check(where, text, persona) {
  for (const p of text.match(/\b[A-Z]{2} \d{3} \d{3}\b/g) ?? []) {
    if (!plates.has(p) && !/visitor|visiteur|never seen|unknown|inconnu/i.test(text)) problems.push(`${where}: plate ${p} is in no employee or pool car`);
    if (persona && plates.get(p) && plates.get(p).id && plates.get(p).id !== persona.id) problems.push(`${where}: plate ${p} belongs to ${plates.get(p).id}, not ${persona.id}`);
  }
  for (const id of text.match(/\bE-\d{4}\b/g) ?? []) if (!byId.has(id)) problems.push(`${where}: no employee ${id}`);
  if (SPACE.test(text)) problems.push(`${where}: speaks of a numbered or personal space ("${SPACE.exec(text)[0]}")`);
  if (persona) {
    const town = persona.home?.town;
    const m = /lives in ([^,.(:]+)/i.exec(text);
    if (m && town && !fold(m[1]).includes(fold(town).split(/[- ]/)[0])) problems.push(`${where}: lives in "${m[1].trim()}" but the data says ${town}`);
    const off = /off (mondays|tuesdays|wednesdays|thursdays|fridays)/i.exec(text);
    if (off && persona.workPattern?.weekdays?.includes(off[1].slice(0, 3).toLowerCase())) problems.push(`${where}: off ${off[1]} but works that day in the data`);
  }
}

for (const a of cfg.cast) {
  const persona = byId.get(a.user);
  const card = readFileSync(join(HERE, a.card), 'utf8');
  if (persona && !card.includes(persona.lastName)) problems.push(`${a.card}: card does not name ${persona.firstName} ${persona.lastName}`);
  check(a.card, card + (a.diary ?? ''), persona);
}
for (const e of cfg.events) check(`event ${e.at.slice(5, 16)} ${e.actor}`, e.text, null);
for (const f of ['company.md', 'actor-rules.md', 'others.md']) check(f, readFileSync(join(HERE, f), 'utf8').replace(/no numbered or personal spaces[^.]*\./i, ''), null);
for (const e of cfg.events) for (const v of fleet.vehicles) if (e.text.includes(v.name ?? '\u0000') && v.plate && /VD \d/.test(e.text) && !e.text.includes(v.plate) && e.text.match(/VD \d{3} \d{3}/)?.some?.((p) => plates.get(p)?.fleet)) problems.push(`event ${e.at}: ${v.name} with another car's plate`);

// Run 4 (Ines): a change the demo makes at start (a move waiting for the desk) must be on the person's card.
try {
  const api = process.env.SIM_API ?? 'http://127.0.0.1:8790';
  const res = await fetch(`${api}/api/desk/address-changes?status=pending`, { headers: { 'X-Demo-User': 'desk-mobility' }, signal: AbortSignal.timeout(3000) });
  const changes = res.ok ? await res.json() : [];
  for (const a of cfg.cast) {
    const card = readFileSync(join(HERE, a.card), 'utf8');
    for (const c of (Array.isArray(changes) ? changes : []).filter((x) => x.employeeId === a.user))
      if (!fold(card).includes(fold(c.requested.address))) problems.push(`${a.card}: the demo has a ${c.kind ?? 'move'} to ${c.requested.address} waiting (${c.id}) that the card does not mention`);
  }
} catch {
  console.log('(API not reachable: address changes not checked)');
}

if (problems.length) {
  console.log(`Coherence problems (${problems.length}):\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Cards, events and directory agree with the demo data.');
