#!/usr/bin/env node
/**
 * S3 (organic usage simulation): the director. Owns the demo clock, wakes each actor when their
 * life or their own plan says so, gives them a short wake note, runs their turn as a bare
 * `claude -p` whose only tool is the browser (browser-mcp.mjs), reads their end block, and
 * schedules what follows. Review: https://claude.ai/artifact/AEdtGBGqzM5GnYbhM2kth1
 *
 *   node docs/usability/sim/director.mjs docs/usability/sim/pilot.json [--dry] [--resume]
 *
 * Needs: the parking stack (pnpm dev:parking), browser-server.mjs running, `claude` signed in.
 * Writes to <out>/: turns.jsonl, diaries/<actor>.md, world.log, shots/ (browser server), snapshots via the API.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const cfgPath = resolve(process.argv[2] ?? join(HERE, 'pilot.json'));
const DRY = process.argv.includes('--dry');
const RESUME = process.argv.includes('--resume');
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
const API = process.env.SIM_API ?? cfg.api ?? 'http://127.0.0.1:8789';
const BROWSER_PORT = Number(process.env.SIM_PORT ?? cfg.browserPort ?? 8799);
const BROWSER = `http://127.0.0.1:${BROWSER_PORT}`;
const OUT = resolve(dirname(cfgPath), cfg.out ?? 'sim-out');
const TZ = '+01:00';
mkdirSync(join(OUT, 'diaries'), { recursive: true });
const RULES = readFileSync(join(HERE, 'actor-rules.md'), 'utf8');
const EMPTY = join(tmpdir(), 'pendular-sim-actor');
mkdirSync(EMPTY, { recursive: true });

const world = (line) => {
  console.log(line);
  appendFileSync(join(OUT, 'world.log'), `${line}\n`);
};

// ---------------------------------------------------------------------------------------------
// Time helpers: demo times are Europe/Zurich winter time (+01:00) for the whole pilot.
// ---------------------------------------------------------------------------------------------
const ms = (iso) => new Date(iso).getTime();
const iso = (t) => {
  const d = new Date(t + 3600_000);
  return `${d.toISOString().slice(0, 16)}:00${TZ}`;
};
const snap15 = (t) => Math.ceil(t / 900_000) * 900_000;
const dayOf = (t) => iso(t).slice(0, 10);
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const human = (t) => {
  const d = new Date(t + 3600_000);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${iso(t).slice(11, 16)}`;
};
const weekday = (t) => new Date(t + 3600_000).getUTCDay();
const isWorkday = (t) => weekday(t) >= 1 && weekday(t) <= 5;

/** "16.12 08:30" -> time in ms (year from the sim's span). */
function parseWhen(s, now) {
  const m = /(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\s+(\d{1,2})[:h](\d{2})/.exec(s);
  if (!m) return null;
  const month = Number(m[2]);
  const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : month === 1 && new Date(now).getUTCMonth() === 11 ? new Date(now).getUTCFullYear() + 1 : new Date(now).getUTCFullYear();
  return ms(`${year}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}:00${TZ}`);
}

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------
const statePath = join(OUT, 'state.json');
/** queue items: { at, actor, kind: 'wake'|'event'|'msg', text } */
let state = { queue: [], turns: 0, lastTurnAt: {}, done: false };
const actors = Object.fromEntries(cfg.cast.map((a) => [a.id, a]));
const diaryPath = (id) => join(OUT, 'diaries', `${id}.md`);
const saveState = () => writeFileSync(statePath, JSON.stringify(state, null, 1));

async function api(method, path, body, user = 'desk-mobility') {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const push = (item) => state.queue.push({ ...item, at: snap15(item.at) });

function seed() {
  const start = ms(cfg.start);
  const end = ms(cfg.end);
  for (const a of cfg.cast) {
    writeFileSync(diaryPath(a.id), `# Diary of ${a.name}\n\n${a.diary ?? '(first day of the simulation)'}\n`);
    // Desk roles look in at their usual times on working days; employees only when life says so.
    for (let d = start - (start % 86_400_000); d <= end; d += 86_400_000) {
      for (const hhmm of a.routine ?? []) {
        const t = ms(`${dayOf(d + 43_200_000)}T${hhmm}:00${TZ}`);
        if (t >= start && t <= end && isWorkday(t) && !(a.offDays ?? []).includes(weekday(t))) push({ at: t, actor: a.id, kind: 'wake', text: 'Your usual look at the tool.', routine: true });
      }
    }
  }
  for (const e of cfg.events) push({ at: ms(e.at), actor: e.actor, kind: 'event', text: e.text });
}

// ---------------------------------------------------------------------------------------------
// One actor turn
// ---------------------------------------------------------------------------------------------
function systemPrompt(a) {
  return `${RULES}\n\n# Who you are\n\n${readFileSync(join(HERE, a.card), 'utf8')}\n\nYour browser tool is called "browser". Your name for the tool's commands: look, menu, click, type, select, press, scroll, back, shot, mail.`;
}

async function unreadMail(a, since) {
  if (a.app !== 'me') return 0;
  try {
    const list = await api('GET', `/api/desk/outbox?employeeId=${a.user}`);
    const now = (await api('GET', '/api/demo/clock')).now;
    return list.filter((m) => !m.scheduled && m.at <= now && (!since || m.at > since)).length;
  } catch {
    return 0;
  }
}

function runClaude(a, prompt) {
  const mcp = JSON.stringify({ mcpServers: { browser: { command: process.execPath, args: [join(HERE, 'browser-mcp.mjs')], env: { SIM_ACTOR: a.id, SIM_PORT: String(BROWSER_PORT) } } } });
  const args = ['-p', prompt, '--system-prompt', systemPrompt(a), '--setting-sources', '', '--strict-mcp-config', '--mcp-config', mcp, '--tools', '', '--allowedTools', 'mcp__browser__browser', '--model', a.model ?? cfg.model ?? 'claude-sonnet-5-5', '--max-turns', String(cfg.maxActions ?? 45), '--output-format', 'json', '--no-session-persistence'];
  return new Promise((res) => {
    const started = Date.now();
    const p = spawn(cfg.claude ?? 'claude', args, { cwd: EMPTY, env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const kill = setTimeout(() => p.kill('SIGTERM'), (cfg.turnTimeoutMin ?? 12) * 60_000);
    p.on('close', (code) => {
      clearTimeout(kill);
      let json = null;
      try {
        json = JSON.parse(out);
      } catch {
        /* not json */
      }
      res({ code, json, raw: out, err: err.slice(-2000), seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

const FIELDS = ['DIARY', 'FELT', 'FRICTION', 'INTENTS', 'CONTACT', 'NEXT'];
function parseEnd(text) {
  const out = {};
  const re = new RegExp(`^\\s*\\**(${FIELDS.join('|')})\\**:\\s*`, 'm');
  const parts = String(text ?? '').split(re);
  for (let i = 1; i < parts.length; i += 2) out[parts[i]] = parts[i + 1].trim();
  return out;
}

/** CONTACT "phone Claire Dubois to …" -> a message on the named actor's next wake. */
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/**
 * CONTACT may hold several messages ("A: ... · B: ..."). Each goes only to the cast member it is
 * addressed to: the name before its first ":", matched in full (or an alias), or by a first name
 * not followed by another surname. A surname alone never routes: the demo company has its own
 * Morels and Kellers. At most 2 messages a day from one actor to another, so a misunderstanding
 * cannot turn into a call every 15 minutes.
 */
function routeContact(from, contact, t) {
  if (!contact || /^none\b/i.test(contact)) return [];
  const sent = [];
  const day = dayOf(t);
  state.sentPerDay ??= {};
  for (const part of contact.split(/\s+·\s+|\n+/).filter((x) => x.trim())) {
    const raw = part.split(':')[0].slice(0, 80).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const head = raw.toLowerCase();
    const to = cfg.cast.find((a) => {
      if (a.id === from.id) return false;
      if ([a.name, ...(a.aliases ?? [])].some((n) => new RegExp(`\\b${fold(n)}\\b`).test(head))) return true;
      const [first, last] = fold(a.name).split(' ');
      // "Claire at the desk" is Claire; "Inès Morel" is not Ines Bovet.
      const m = new RegExp(`\\b${first}\\b(?:\\s+([\\p{L}][\\p{L}-]*))?`, 'iu').exec(raw);
      return m && (!m[1] || m[1].toLowerCase() === last || m[1][0] !== m[1][0].toUpperCase());
    });
    if (!to) continue;
    const key = `${day}:${from.id}>${to.id}`;
    if ((state.sentPerDay[key] ?? 0) >= 2) {
      world(`  (${from.id} -> ${to.id} dropped: already 2 messages today)`);
      continue;
    }
    state.sentPerDay[key] = (state.sentPerDay[key] ?? 0) + 1;
    const phone = /phone|call|appel|téléphon/i.test(part);
    push({ at: t + (phone ? 15 : 60) * 60_000, actor: to.id, kind: 'msg', text: `${phone ? 'A call' : 'An e-mail'} from ${from.name}: "${part.trim()}"` });
    if (!sent.includes(to.id)) sent.push(to.id);
  }
  return sent;
}

async function turn(a, t, items) {
  const since = state.lastTurnAt[a.id];
  const mails = await unreadMail(a, since);
  const agenda = (a.agenda ?? {})[DAYS[weekday(t)].toLowerCase()] ?? a.agendaDefault ?? '';
  const lines = items.map((i) => (i.kind === 'wake' ? `- ${i.text}` : i.kind === 'msg' ? `- ${i.text}` : `- ${i.text}`));
  const note = [
    `WAKE NOTE: ${human(t)}.${a.where ? ` ${a.where}` : ''}`,
    agenda ? `Your agenda today: ${agenda}` : '',
    `Since last time:\n${lines.join('\n')}`,
    mails ? `New e-mail: ${mails} (use mail to read).` : '',
    '',
    `YOUR DIARY SO FAR:\n${readFileSync(diaryPath(a.id), 'utf8')}`,
    '',
    'Start with look. End with the block described in your rules.',
  ]
    .filter((l) => l !== '')
    .join('\n');
  await fetch(`${BROWSER}/do`, { method: 'POST', body: JSON.stringify({ actor: a.id, cmd: 'reload' }) }).catch(() => {});
  if (DRY) {
    world(`  [dry] ${a.id}: ${note.split('\n')[0]} | ${lines.join(' | ')}`);
    return { a, t, note, end: { NEXT: '' }, dry: true };
  }
  const r = await runClaude(a, note);
  const text = r.json?.result ?? r.raw;
  const end = parseEnd(text);
  return { a, t, note, r, text, end };
}

function record({ a, t, note, r, text, end, dry }) {
  state.turns++;
  state.lastTurnAt[a.id] = iso(t);
  if (dry) return;
  appendFileSync(diaryPath(a.id), `\n## ${human(t)}\n${end.DIARY ?? '(no diary written)'}\n`);
  const next = (end.NEXT ?? '').split(/[;\n]|,(?=\s*\d)/).map((s) => s.trim()).filter(Boolean);
  for (const n of next) {
    const at = parseWhen(n, t);
    if (at && at > t) push({ at: Math.max(at, t + 15 * 60_000), actor: a.id, kind: 'wake', text: `You planned: ${n.replace(/^\s*[\d.]+\s+\d{1,2}[:h]\d{2}\s*/, '')}` });
  }
  const routed = routeContact(a, end.CONTACT, t);
  const u = r?.json?.usage ?? {};
  appendFileSync(
    join(OUT, 'turns.jsonl'),
    `${JSON.stringify({ n: state.turns, actor: a.id, at: iso(t), model: a.model ?? cfg.model, seconds: r?.seconds, exit: r?.code, actions: r?.json?.num_turns, costUsd: r?.json?.total_cost_usd, usage: { in: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, out: u.output_tokens }, wake: note.split('\nYOUR DIARY')[0], end, routed, error: r?.code ? r.err : undefined, result: end.DIARY ? undefined : String(text).slice(0, 3000) })}\n`,
  );
  world(`  ${a.id} done in ${r?.seconds}s, ${r?.json?.num_turns ?? '?'} steps, $${(r?.json?.total_cost_usd ?? 0).toFixed(2)} · felt ${end.FELT ?? '?'} · next ${end.NEXT ?? '-'}${routed.length ? ` · contacted ${routed.join(', ')}` : ''}`);
}

// ---------------------------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------------------------
async function main() {
  await fetch(`${BROWSER}/health`).catch(() => {
    throw new Error(`browser server not reachable on ${BROWSER}`);
  });
  // A state never seeded (a run that stopped before its first turn) is started afresh.
  const saved = RESUME && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  if (saved && (saved.turns > 0 || saved.queue.length)) {
    state = saved;
    world(`Resumed at turn ${state.turns}${state.snapshot ? `, state ${state.snapshot}` : ''}`);
    if (state.snapshot) await api('POST', '/api/demo/restore', { name: state.snapshot });
  } else {
    const s = await api('POST', '/api/demo/scenario', { name: cfg.scenario ?? 'open-round-2027' });
    world(`Start state ${s.name}: ${s.requestsTakenBack} requests taken back`);
    seed();
    await api('POST', '/api/demo/clock', { now: cfg.start });
  }
  // Preflight: every actor's screen must load with clickable refs before any turn runs.
  for (const a of cfg.cast) {
    const r = await fetch(`${BROWSER}/open`, { method: 'POST', body: JSON.stringify({ actor: a.id, user: a.user, app: a.app, device: a.device }) });
    const page = await r.text();
    const refs = (page.match(/\[ref=/g) ?? []).length;
    if (!r.ok || refs < 5) {
      world(`Preflight failed for ${a.id} (${a.app}, ${a.user}): ${refs} refs\n${page.slice(0, 600)}`);
      throw new Error(`screen did not load for ${a.id}: no turn was run`);
    }
    world(`  preflight ${a.id}: ${page.split('\n')[0]} · ${refs} refs`);
  }
  const end = ms(cfg.end);
  let day = null;
  while (state.queue.length && state.turns < (cfg.maxTurns ?? 80)) {
    state.queue.sort((x, y) => x.at - y.at);
    const t = state.queue[0].at;
    if (t > end) break;
    if (day && dayOf(t) !== day) {
      const name = `${cfg.name ?? 'pilot'}-${day}`;
      await api('POST', '/api/demo/snapshot', { name });
      state.snapshot = name;
      world(`— end of ${day}: snapshot ${name}`);
    }
    day = dayOf(t);
    const now = (await api('GET', '/api/demo/clock')).now;
    if (t > ms(now)) {
      const moved = await api('POST', '/api/demo/clock', { now: iso(t) });
      world(`${human(t)}${moved.ran?.length ? ` · the tool ran ${moved.ran.join(', ')}` : ''}`);
    }
    // Everyone due now, one turn each (their items merged); a routine look within an hour of
    // another wake of the same person is dropped.
    const due = state.queue.filter((q) => q.at === t);
    state.queue = state.queue.filter((q) => q.at !== t);
    const byActor = new Map();
    for (const q of due) byActor.set(q.actor, [...(byActor.get(q.actor) ?? []), q]);
    for (const [id, items] of byActor) {
      if (items.every((i) => i.routine) && state.queue.some((q) => q.actor === id && !q.routine && Math.abs(q.at - t) <= 3600_000)) byActor.delete(id);
    }
    const jobs = [...byActor].map(([id, items]) => ({ a: actors[id], items }));
    for (let i = 0; i < jobs.length; i += cfg.parallel ?? 4) {
      const batch = jobs.slice(i, i + (cfg.parallel ?? 4));
      world(`  wakes: ${batch.map((j) => j.a.id).join(', ')}`);
      const results = await Promise.all(batch.map((j) => turn(j.a, t, j.items)));
      for (const res of results) record(res);
    }
    saveState();
  }
  if (day) {
    const name = `${cfg.name ?? 'pilot'}-${day}`;
    await api('POST', '/api/demo/snapshot', { name }).catch(() => {});
  }
  state.done = true;
  saveState();
  world(`Done: ${state.turns} turns.`);
}

main().catch((e) => {
  world(`Stopped: ${e instanceof Error ? e.stack : e}`);
  saveState();
  process.exit(1);
});
