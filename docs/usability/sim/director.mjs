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
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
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
const COMPANY = readFileSync(join(HERE, 'company.md'), 'utf8');
const DEMO_DIR = process.env.PARKING_DEMO_DIR ?? join(HERE, '..', '..', '..', 'data', 'demo');
mkdirSync(join(OUT, 'memory'), { recursive: true });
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
/** "Everyone else": plays every person outside the cast (others.md). */
const OTHERS = cfg.others ? { app: 'me', device: 'phone', ...cfg.others } : null;
if (OTHERS) actors[OTHERS.id] = OTHERS;
const memoryPath = (id) => join(OUT, 'memory', `${id}.md`);

/** The company phone book (demo employees), for "everyone else" to know who a name may be. */
const foldName = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const PHONEBOOK = new Map();
const PHONEBOOK_BY_ID = new Map();
/** The people of the start state: the world's year run when the config says so (moves, joiners), else data/demo. */
function staff() {
  if (cfg.state === 'world') {
    try {
      return JSON.parse(gunzipSync(readFileSync(join(DEMO_DIR, 'world', 'state.json.gz'))).toString('utf8')).collections.employees;
    } catch (e) {
      console.warn(`World state not readable, phone book from employees.json: ${e}`);
    }
  }
  return JSON.parse(readFileSync(join(DEMO_DIR, 'employees.json'), 'utf8')).employees;
}
try {
  const emps = staff();
  const cast = new Set(cfg.cast.map((a) => a.user));
  // Run 4: what a person knows about themselves when the HR record is short (Marta's house number).
  let truth = {};
  try {
    truth = JSON.parse(readFileSync(join(HERE, 'people.json'), 'utf8'));
  } catch {}
  for (const e of emps) {
    const key = foldName(`${e.firstName} ${e.lastName}`);
    const home = truth[e.id]?.home ? `, really lives at ${truth[e.id].home} (HR's record: ${[e.home?.address, e.home?.postcode, e.home?.town].filter(Boolean).join(' ')})` : '';
    const line = `${e.id} ${e.firstName} ${e.lastName} (${e.department}, ${e.siteId}, lives in ${e.home?.town ?? '?'}${home})${cast.has(e.id) ? ' MAIN CHARACTER, not yours' : ''}`;
    PHONEBOOK.set(key, [...(PHONEBOOK.get(key) ?? []), line]);
    PHONEBOOK_BY_ID.set(e.id, { key, line });
  }
} catch (e) {
  console.warn(`No phone book: ${e}`);
}
/**
 * Phone-book lines for every "First Last" and every employee id (E-0210) in a text. sim-world-1: an id
 * settles a name clash (two Thomas Perret): its line alone stands for that name.
 */
function whoMayBe(text) {
  const hits = new Set();
  const settled = new Set();
  for (const id of String(text).match(/\bE-\d{4}\b/g) ?? []) {
    const p = PHONEBOOK_BY_ID.get(id);
    if (p) {
      hits.add(p.line);
      settled.add(p.key);
    }
  }
  const words = foldName(text).replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length - 1; i++) {
    const k = `${words[i]} ${words[i + 1]}`;
    if (settled.has(k)) continue;
    for (const l of PHONEBOOK.get(k) ?? []) hits.add(l);
  }
  return [...hits];
}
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
      // sim-world-1: weekly habits ({ days: [weekday numbers as offDays], at: "HH:MM", text }), e.g. planning next week's car days.
      for (const h of a.habits ?? []) {
        const t = ms(`${dayOf(d + 43_200_000)}T${h.at}:00${TZ}`);
        if (t >= start && t <= end && (h.days ?? []).includes(weekday(t))) push({ at: t, actor: a.id, kind: 'wake', text: h.text });
      }
    }
  }
  for (const e of cfg.events) push({ at: ms(e.at), actor: e.actor, kind: 'event', text: e.text });
  if (OTHERS) writeFileSync(diaryPath(OTHERS.id), '# Notes of everyone else\n\n(nothing yet)\n');
}

// ---------------------------------------------------------------------------------------------
// One actor turn
// ---------------------------------------------------------------------------------------------
function systemPrompt(a) {
  const memory = existsSync(memoryPath(a.id)) ? `\n\n# How the tool works for you (your own notes from the training morning)\n\n${readFileSync(memoryPath(a.id), 'utf8')}` : '';
  if (OTHERS && a.id === OTHERS.id) {
    const cast = cfg.cast.map((c) => `- ${c.name} (${c.user}): main character, not yours`).join('\n');
    const support = cfg.support ? '\n\nPendular support is not yours in this run: it answers its own tickets.' : '';
    return `${readFileSync(join(HERE, a.card), 'utf8')}${support}\n\n# The cast (never play them)\n\n${cast}\n\n${COMPANY}\n\nYour browser tool is called "browser".`;
  }
  return `${RULES}\n\n${COMPANY}\n\n# Who you are\n\n${readFileSync(join(HERE, a.card), 'utf8')}${memory}\n\nYour browser tool is called "browser". Your name for the tool's commands: look, menu, click, type, select, press, scroll, back, shot, mail.`;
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

function runClaude(a, prompt, maxTurns) {
  const mcp = JSON.stringify({ mcpServers: { browser: { command: process.execPath, args: [join(HERE, 'browser-mcp.mjs')], env: { SIM_ACTOR: a.id, SIM_PORT: String(BROWSER_PORT), ...(OTHERS && a.id === OTHERS.id ? { SIM_CAN_BECOME: '1' } : {}) } } } });
  const args = ['-p', prompt, '--system-prompt', systemPrompt(a), '--setting-sources', '', '--strict-mcp-config', '--mcp-config', mcp, '--tools', '', '--allowedTools', 'mcp__browser__browser', '--model', a.model ?? cfg.model ?? 'claude-sonnet-5-5', '--max-turns', String(maxTurns ?? cfg.maxActions ?? 45), '--output-format', 'json', '--no-session-persistence'];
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

const FIELDS = ['SAY', 'END', 'DIARY', 'FELT', 'FRICTION', 'INTENTS', 'CONTACT', 'NEXT', 'MEMORY', 'REPLIES', 'DID', 'LATER', 'NOTES', 'REPLY', 'FIXED'];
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
  // A line that does not start with a name (a quoted sentence, a continuation) belongs to the line before.
  const parts = [];
  for (const p of contact.split(/\s+·\s+|\n+/).map((x) => x.trim().replace(/^[-•]\s*/, '')).filter(Boolean)) {
    if (parts.length && (/^["«“'(]/.test(p) || !/^\p{Lu}/u.test(p) || !p.includes(':'))) parts[parts.length - 1] += ` ${p}`;
    else parts.push(p);
  }
  for (const part of parts) {
    const raw = part.split(':')[0].slice(0, 80).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const head = raw.toLowerCase();
    const to = cfg.cast.find((a) => {
      if (a.id === from.id) return false;
      // sim-world-1: an id after the name settles a homonym ("Thomas Perret (E-0581)" is not the cast's Thomas).
      const id = /\bE-\d{4}\b/.exec(raw)?.[0];
      if (id) return id === a.user;
      if ([a.name, ...(a.aliases ?? [])].some((n) => new RegExp(`\\b${fold(n)}\\b`).test(head))) return true;
      const [first, last] = fold(a.name).split(' ');
      // "Claire at the desk" is Claire; "Inès Morel" is not Ines Bovet.
      const m = new RegExp(`\\b${first}\\b(?:\\s+([\\p{L}][\\p{L}-]*))?`, 'iu').exec(raw);
      return m && (!m[1] || m[1].toLowerCase() === last || m[1][0] !== m[1][0].toUpperCase());
    });
    if (!to && fold(raw).startsWith(fold(from.name))) continue; // writing to oneself
    if (!to && cfg.support && /pendular|support|supplier|fournisseur|lieferant|fornitore/i.test(raw)) {
      // Cyprien 13 Dec: Pendular support is a real developer session (Opus in the repository), not a role
      // of "everyone else". The clock waits while it investigates, answers and, for a clear bug, fixes it.
      push({ at: t, actor: 'support', kind: 'support', from: from.id, text: part.slice(part.indexOf(':') + 1).trim() || part.trim(), phone: /phone|call|appel|téléphon/i.test(raw) });
      if (!sent.includes('support')) sent.push('support');
      continue;
    }
    if (!to) {
      // Someone outside the cast: "everyone else" gets it (phone sooner than e-mail).
      if (!OTHERS || from.id === OTHERS.id) continue;
      const phone = /phone|call|appel|téléphon|sms|text/i.test(part.split(':')[0]);
      if (phone && cfg.liveCalls !== false) push({ at: t, actor: OTHERS.id, kind: 'call', from: from.id, callee: part.split(':')[0].replace(/\s+by\s+.*$/i, '').trim(), text: part.slice(part.indexOf(':') + 1).trim() || part.trim() });
      else push({ at: t + (phone ? 15 : 30) * 60_000, actor: OTHERS.id, kind: 'msg', text: `${phone ? 'A call' : 'An e-mail'} from ${from.name} (${from.user}): "${part.trim()}"` });
      if (!sent.includes(OTHERS.id)) sent.push(OTHERS.id);
      continue;
    }
    const key = `${day}:${from.id}>${to.id}`;
    if ((state.sentPerDay[key] ?? 0) >= 2) {
      world(`  (${from.id} -> ${to.id} dropped: already 2 messages today)`);
      continue;
    }
    state.sentPerDay[key] = (state.sentPerDay[key] ?? 0) + 1;
    const phone = /phone|call|appel|téléphon/i.test(part.split(':')[0]);
    if (phone && cfg.liveCalls !== false) push({ at: t, actor: to.id, kind: 'call', from: from.id, text: part.slice(part.indexOf(':') + 1).trim() || part.trim() });
    else push({ at: t + (phone ? 15 : 60) * 60_000, actor: to.id, kind: 'msg', text: `${phone ? 'A call' : 'An e-mail'} from ${from.name}: "${part.trim()}"` });
    if (!sent.includes(to.id)) sent.push(to.id);
  }
  return sent;
}

/** Request numbers an actor wrote that the tool does not have (a sign of a made-up fact), for the log. */
async function unknownIds(text) {
  const out = [];
  for (const id of new Set(text.match(/\bR-\d{5}\b/g) ?? [])) {
    const hit = await api('GET', `/api/desk/search?q=${id}`).catch(() => null);
    if (hit && !(hit.requests ?? []).some((r) => r.requestId === id)) out.push(id);
  }
  return out;
}

/** Word overlap of two texts (0..1), to spot an actor going round in circles. */
function overlap(x, y) {
  const w = (s) => new Set(foldName(s).split(/[^a-z0-9-]+/).filter((v) => v.length > 3));
  const A = w(x);
  const B = w(y);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const v of A) if (B.has(v)) n++;
  return n / Math.min(A.size, B.size);
}

async function othersTurn(a, t, items) {
  const msgs = items.map((i) => `- ${i.text}`);
  // sim-world-1: the whole item (a voicemail "for Camille Bonvin", "the call as …" name the person before any quote).
  const book = [...new Set(items.flatMap((i) => whoMayBe(i.text)))];
  const note = [
    `WAKE NOTE: ${human(t)}.`,
    `Messages and things due for your people:\n${msgs.join('\n')}`,
    book.length ? `Phone book, people these may be:\n${book.map((b) => `- ${b}`).join('\n')}` : '',
    `YOUR NOTES SO FAR:\n${readFileSync(diaryPath(a.id), 'utf8')}`,
    'End with the block described in your rules.',
  ].filter(Boolean).join('\n\n');
  if (DRY) {
    world(`  [dry] ${a.id}: ${msgs.join(' | ')}${book.length ? ` · book: ${book.length}` : ''}`);
    return { a, t, note, end: {}, dry: true };
  }
  const r = await runClaude(a, note);
  const text = r.json?.result ?? r.raw;
  return { a, t, note, r, text, end: parseEnd(text) };
}

async function turn(a, t, items) {
  if (OTHERS && a.id === OTHERS.id) return othersTurn(a, t, items);
  const since = state.lastTurnAt[a.id];
  const mails = await unreadMail(a, since);
  const agenda = (a.agenda ?? {})[DAYS[weekday(t)].toLowerCase()] ?? a.agendaDefault ?? '';
  const lines = items.map((i) => (i.kind === 'wake' ? `- ${i.text}` : i.kind === 'msg' ? `- ${i.text}` : `- ${i.text}`));
  const note = [
    `WAKE NOTE: ${human(t)}.${a.where ? ` ${a.where}` : ''}`,
    agenda ? `Your agenda today: ${agenda}` : '',
    state.letGo?.[a.id] === dayOf(t) ? 'You already went over the same open points several times today with no change: act only on what is new below.' : '',
    `Since last time:\n${lines.join('\n')}`,
    mails ? `New e-mail: ${mails} (use mail to read).` : '',
    '',
    `YOUR DIARY SO FAR:\n${readFileSync(diaryPath(a.id), 'utf8')}`,
    '',
    items.every((i) => i.kind === 'msg')
      ? 'Only messages reached you. Open the tool only if this needs it; otherwise just answer. End with the block described in your rules.'
      : 'Start with look. End with the block described in your rules.',
  ]
    .filter((l) => l !== '')
    .join('\n');
  await fetch(`${BROWSER}/do`, { method: 'POST', body: JSON.stringify({ actor: a.id, cmd: 'reload' }) }).catch(() => {});
  if (DRY) {
    world(`  [dry] ${a.id}: ${note.split('\n')[0]} | ${lines.join(' | ')}`);
    return { a, t, note, end: { NEXT: '' }, dry: true, items };
  }
  const r = await runClaude(a, note);
  const text = r.json?.result ?? r.raw;
  const end = parseEnd(text);
  return { a, t, note, r, text, end, items, unknownIds: await unknownIds(`${end.DIARY ?? ''}\n${end.CONTACT ?? ''}`) };
}

function recordOthers({ a, t, note, r, text, end }) {
  const replies = [];
  for (const line of (end.REPLIES ?? '').split('\n').map((l) => l.trim().replace(/^[-•]\s*/, '')).filter((l) => l && !/^none\b/i.test(l))) {
    const head = foldName(line.split(':')[0]);
    const to = cfg.cast.find((c) => head.startsWith(foldName(c.name)));
    if (!to) { world(`  (others: no cast member in "${line.slice(0, 80)}")`); continue; }
    const hours = Number(/\bin\s+([\d.]+)\s*h/i.exec(line)?.[1] ?? 1);
    const phone = /\bphone\b|call|sms|text/i.test(line.split(':')[0]);
    const rest = line.split(':').slice(1);
    const who = rest.length > 1 ? rest[0].trim() : 'someone';
    const said = (rest.length > 1 ? rest.slice(1) : rest).join(':').trim();
    push({ at: t + Math.max(0.25, hours) * 3600_000, actor: to.id, kind: 'msg', text: `${phone ? 'A call' : 'An e-mail'} from ${who}: "${said}"` });
    replies.push(to.id);
  }
  for (const line of (end.LATER ?? '').split('\n').map((l) => l.trim().replace(/^[-•]\s*/, '')).filter((l) => l && !/^none\b/i.test(l))) {
    const at = parseWhen(line, t);
    if (at && at > t) push({ at, actor: a.id, kind: 'wake', text: `Due now: ${line.replace(/^\s*[\d.]+\s+\d{1,2}[:h]\d{2}\s*/, '')}` });
  }
  appendFileSync(diaryPath(a.id), `\n## ${human(t)}\n${end.NOTES ?? '(no notes)'}\n`);
  const u = r?.json?.usage ?? {};
  state.cost = (state.cost ?? 0) + (r?.json?.total_cost_usd ?? 0);
  appendFileSync(join(OUT, 'turns.jsonl'), `${JSON.stringify({ n: state.turns, actor: a.id, at: iso(t), model: a.model ?? cfg.model, seconds: r?.seconds, exit: r?.code, actions: r?.json?.num_turns, costUsd: r?.json?.total_cost_usd, usage: { in: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, out: u.output_tokens }, wake: note.split('\nYOUR NOTES')[0], end, routed: replies, error: r?.code ? r.err : undefined, result: end.NOTES ? undefined : String(text).slice(0, 3000) })}\n`);
  world(`  ${a.id} done in ${r?.seconds}s, ${r?.json?.num_turns ?? '?'} steps, $${(r?.json?.total_cost_usd ?? 0).toFixed(2)} · did ${(end.DID ?? '-').slice(0, 160)}${replies.length ? ` · replied to ${replies.join(', ')}` : ''}`);
}

function record(res) {
  const { a, t, note, r, text, end, dry } = res;
  state.turns++;
  state.lastTurnAt[a.id] = iso(t);
  if (dry) return;
  if (OTHERS && a.id === OTHERS.id) return recordOthers(res);
  state.cost = (state.cost ?? 0) + (r?.json?.total_cost_usd ?? 0);
  appendFileSync(diaryPath(a.id), `\n## ${human(t)}\n${end.DIARY ?? '(no diary written)'}\n`);
  const next = (end.NEXT ?? '').split(/[;\n]|,(?=\s*\d)/).map((s) => s.trim()).filter(Boolean);
  // Loop guard (run 3: reception re-planned "go and read the plate" every 30 min for a day). A turn woken
  // only by the actor's own plan that did little (few actions, nobody contacted) counts as idle; after two
  // idle turns in a row the actor plans nothing more that day: only messages, events and routine wake them.
  state.idle ??= {};
  const selfOnly = (res.items ?? []).length > 0 && res.items.every((i) => i.kind === 'wake' && i.planned);
  const contacted = (end.CONTACT ?? '').trim() && !/^none\b/i.test((end.CONTACT ?? '').trim());
  state.idle[a.id] = selfOnly && (r?.json?.num_turns ?? 0) <= 3 && !contacted ? (state.idle[a.id] ?? 0) + 1 : 0;
  const stuck = state.idle[a.id] >= 2;
  if (stuck) world(`  (${a.id}: two idle self-planned turns in a row, no more self-planned wakes today)`);
  for (const n of next) {
    const at = parseWhen(n, t);
    if (!at || at <= t) continue;
    if (state.letGo?.[a.id] === dayOf(at)) continue;
    if (stuck && dayOf(at) === dayOf(t)) continue;
    // Desk staff re-check on their own at most every 2 hours, counted from now too (run 3: the queue-only
    // check below let a re-check 30 min after the last one through, once that one had left the queue).
    if (a.app === 'desk' && at - t < 2 * 3600_000) continue;
    // Employees look at the app at most once a day on their own (messages and events still wake them).
    if (a.app === 'me' && (res.items ?? []).some((i) => i.planned) && dayOf(at) === dayOf(t)) continue;
    if (a.app === 'me' && state.queue.some((q) => q.actor === a.id && q.planned && dayOf(q.at) === dayOf(at))) continue;
    // Desk staff re-check on their own at most every 2 hours (run 2: reception looked every 30 min for a reply).
    if (a.app === 'desk' && state.queue.some((q) => q.actor === a.id && (q.planned || q.routine) && Math.abs(q.at - at) < 2 * 3600_000)) continue;
    push({ at: Math.max(at, t + 15 * 60_000), actor: a.id, kind: 'wake', planned: true, text: `You planned: ${n.replace(/^\s*[\d.]+\s+\d{1,2}[:h]\d{2}\s*/, '')}` });
  }
  // Going round in circles: three turns in a day about the same thing with nothing done. Drop the
  // person's own re-checks for the rest of the day; messages and events still reach them.
  state.recent ??= {};
  const recent = (state.recent[a.id] ??= []);
  recent.push({ day: dayOf(t), intents: end.INTENTS ?? '', done: /\bdone\b/i.test(end.INTENTS ?? '') });
  if (recent.length > 3) recent.shift();
  const circling = recent.length === 3 && recent.every((x) => x.day === dayOf(t) && !x.done) && overlap(recent[0].intents, recent[2].intents) >= 0.5 && overlap(recent[1].intents, recent[2].intents) >= 0.5;
  if (circling) {
    state.queue = state.queue.filter((q) => !(q.actor === a.id && q.planned && dayOf(q.at) === dayOf(t)));
    state.letGo ??= {};
    state.letGo[a.id] = dayOf(t);
    recent.length = 0;
    world(`  (${a.id} keeps checking the same thing: own re-checks dropped for today)`);
  }
  if (res.unknownIds?.length) world(`  (${a.id} wrote ${res.unknownIds.join(', ')}, which the tool does not have)`);
  const routed = routeContact(a, end.CONTACT, t);
  const u = r?.json?.usage ?? {};
  appendFileSync(
    join(OUT, 'turns.jsonl'),
    `${JSON.stringify({ n: state.turns, actor: a.id, at: iso(t), model: a.model ?? cfg.model, seconds: r?.seconds, exit: r?.code, actions: r?.json?.num_turns, costUsd: r?.json?.total_cost_usd, usage: { in: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, out: u.output_tokens }, wake: note.split('\nYOUR DIARY')[0], end, routed, unknownIds: res.unknownIds, error: r?.code ? r.err : undefined, result: end.DIARY ? undefined : String(text).slice(0, 3000) })}\n`,
  );
  world(`  ${a.id} done in ${r?.seconds}s, ${r?.json?.num_turns ?? '?'} steps, $${(r?.json?.total_cost_usd ?? 0).toFixed(2)} · felt ${end.FELT ?? '?'} · next ${end.NEXT ?? '-'}${routed.length ? ` · contacted ${routed.join(', ')}` : ''}`);
}

// ---------------------------------------------------------------------------------------------
// The tool's own e-mails to people outside the cast (a carpool partner's invitation, a reminder, a
// desk question) reach "everyone else", who decides whether that person reacts. Cast members read
// theirs with the browser's mail action. Mass mailings are cut down to the people already in play.
// ---------------------------------------------------------------------------------------------
const NAMES = new Map();
try {
  for (const e of staff()) NAMES.set(e.id, `${e.firstName} ${e.lastName} (${e.id}, ${e.department})`);
} catch {
  /* phone book already warned */
}
const ACTIONABLE = /covoiturage|carpool|fahrgemeinschaft|confirm|propos|offer|offre|angebot|justificatif|document|proof|adresse|address|question|répond|reply|message|visite|visitor/i;

async function toolMail(t, { seedOnly = false } = {}) {
  if (!OTHERS) return;
  state.mailSeen ??= [];
  const seen = new Set(state.mailSeen);
  let list;
  try {
    list = await api('GET', '/api/desk/outbox');
  } catch {
    return;
  }
  const now = iso(t);
  const cast = new Set(cfg.cast.map((a) => a.user));
  const fresh = list.filter((m) => !m.scheduled && m.at <= now && !seen.has(m.id));
  for (const m of fresh) state.mailSeen.push(m.id);
  if (seedOnly) return;
  const outside = fresh.filter((m) => m.employeeId && !cast.has(m.employeeId));
  if (!outside.length) return;
  const inPlay = [
    ...[OTHERS.id, ...cfg.cast.map((a) => a.id)].map((id) => (existsSync(diaryPath(id)) ? readFileSync(diaryPath(id), 'utf8') : '')),
    ...cfg.cast.map((a) => readFileSync(join(HERE, a.card), 'utf8')),
  ].join('\n');
  const named = (m) => inPlay.includes(m.employeeId) || inPlay.includes((NAMES.get(m.employeeId) ?? '').split(' (')[0]);
  // A mass mailing (a round reminder to hundreds) is not played person by person: the people already in
  // the story get theirs, plus a few drawn at random (cfg.crowdSample) to stand for the crowd's reaction.
  const mass = outside.length > (cfg.mailCap ?? 8);
  const drawn = mass ? outside.filter((m) => !named(m)).sort((a, b) => hash(a.id + t) - hash(b.id + t)).slice(0, cfg.crowdSample ?? 3) : [];
  const pick = [...outside.filter((m) => named(m) || (!mass && ACTIONABLE.test(m.subject))), ...drawn].slice(0, cfg.mailCap ?? 8);
  const left = outside.length - pick.length;
  if (left) world(`  (tool e-mails: ${left} to staff outside the story not passed on)`);
  const byPerson = new Map();
  for (const m of pick) byPerson.set(m.employeeId, [...(byPerson.get(m.employeeId) ?? []), m]);
  pick.length = 0;
  for (const [, ms_] of byPerson) pick.push({ ...ms_[0], body: ms_.map((m) => `${m.subject}\n${m.body}`).join('\n\n---\n'), subject: ms_.length > 1 ? `${ms_.length} e-mails` : ms_[0].subject });
  for (const m of pick) {
    push({ at: t + 30 * 60_000, actor: OTHERS.id, kind: 'msg', text: `An e-mail from the parking tool (Pendular) to ${NAMES.get(m.employeeId) ?? m.employeeId}: "${m.subject}"\n${String(m.body).slice(0, 900)}` });
  }
  if (pick.length) world(`  tool e-mails to ${pick.map((m) => m.employeeId).join(', ')} passed to everyone else`);
}

// ---------------------------------------------------------------------------------------------
// Live phone calls: the caller's opening line, then the two sides answer each other line by line
// (each line a short turn of its own; the one called may look in the tool while on the phone).
// Afterwards both remember the call; the one called gets a turn to do what was agreed.
// ---------------------------------------------------------------------------------------------
const reachable = (callee, from, t) => {
  if (callee.offDays?.includes(weekday(t)) || !isWorkday(t)) return (hash(`${callee.id}${from.id}${t}`) % 3) !== 0; // off: picks up 2 in 3
  return (hash(`${callee.id}${from.id}${t}`) % 6) !== 0; // at work: 5 in 6
};
function hash(x) {
  let h = 0;
  for (const c of String(x)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

async function phoneCall(c, t) {
  const caller = actors[c.from];
  const callee = actors[c.actor];
  const calleeName = callee.id === OTHERS?.id ? c.callee : callee.name;
  if (!reachable(callee, caller, t)) {
    world(`  call ${caller.id} -> ${calleeName}: no answer, voicemail`);
    push({ at: t + 15 * 60_000, actor: callee.id, kind: 'msg', text: `A voicemail from ${caller.name}${callee.id === OTHERS?.id ? ` for ${calleeName}` : ''}: "${c.text}"` });
    return;
  }
  const lines = [`${caller.name}: ${c.text}`];
  const speak = async (who, other) => {
    const self = who.id === OTHERS?.id ? `${calleeName} (played by you, everyone else)` : who.name;
    const note = [
      `PHONE CALL, ${human(t)}. You are ${self}, on the phone with ${who === caller ? calleeName : caller.name}. This is not a normal turn.`,
      'What has been said so far:',
      ...lines.map((l) => `  ${l}`),
      '',
      who === callee ? 'You may look something up in the tool while on the phone (a few actions at most), as a person would.' : 'You are on the phone: do not use the tool now.',
      ...(who.id === OTHERS?.id && whoMayBe(`${calleeName} ${c.text}`).length ? ['', 'Phone book, who you may be:', ...whoMayBe(`${calleeName} ${c.text}`).map((b) => `- ${b}`)] : []),
      'Answer with your next spoken line, short and natural, in the language of the call. End with exactly:',
      'SAY: <your line>',
      'END: <yes if you hang up after this line, else no>',
      '',
      `${who.id === OTHERS?.id ? 'YOUR NOTES' : 'YOUR DIARY'} SO FAR:\n${readFileSync(diaryPath(who.id), 'utf8')}`,
    ].join('\n');
    if (DRY) return { SAY: '(dry)', END: 'yes', cost: 0 };
    const r = await runClaude(who, note, who === callee ? 8 : 1);
    const end = parseEnd(r.json?.result ?? r.raw);
    return { ...end, cost: r.json?.total_cost_usd ?? 0 };
  };
  let cost = 0;
  for (let i = 0; i < (cfg.callLines ?? 8); i++) {
    const who = i % 2 === 0 ? callee : caller;
    const said = await speak(who, i % 2 === 0 ? caller : callee);
    cost += said.cost;
    lines.push(`${who === callee ? calleeName : caller.name}: ${said.SAY ?? '…'}`);
    if (/^yes/i.test(said.END ?? 'yes')) break;
  }
  state.cost = (state.cost ?? 0) + cost;
  const transcript = lines.join('\n');
  for (const who of [caller, callee]) appendFileSync(diaryPath(who.id), `\n## ${human(t)}, phone call${who === callee && callee.id === OTHERS?.id ? ` (as ${calleeName})` : ''}\n${transcript}\n`);
  appendFileSync(join(OUT, 'calls.jsonl'), `${JSON.stringify({ at: iso(t), from: caller.id, to: callee.id, callee: calleeName, lines, costUsd: cost })}\n`);
  world(`  call ${caller.id} -> ${calleeName}: ${lines.length} lines, $${cost.toFixed(2)}`);
  push({ at: t + 15 * 60_000, actor: callee.id, kind: 'msg', text: `You just had this phone call${callee.id === OTHERS?.id ? ` as ${calleeName}` : ''} (now do what was agreed, if anything):\n${transcript}` });
}

// ---------------------------------------------------------------------------------------------
// Training morning: the listed actors read their role's guide and practise; then everything they
// did is undone (snapshot before, restore after). What they keep is their own MEMORY notes.
// ---------------------------------------------------------------------------------------------
async function training() {
  const who = (cfg.training ?? []).map((id) => actors[id]).filter(Boolean);
  if (!who.length) return;
  await api('POST', '/api/demo/snapshot', { name: 'pre-training' });
  world(`Training morning for ${who.map((a) => a.id).join(', ')}`);
  for (let i = 0; i < who.length; i += cfg.parallel ?? 4) {
    const batch = who.slice(i, i + (cfg.parallel ?? 4));
    await Promise.all(
      batch.map(async (a) => {
        await fetch(`${BROWSER}/open`, { method: 'POST', body: JSON.stringify({ actor: a.id, user: a.user, app: a.app, device: a.device }) });
        const guide = cfg.guides?.[a.app === 'me' ? 'me' : a.user];
        const note = [
          'TRAINING MORNING, Tuesday 8 December. The trainer gives you the user guide for your role (below) and',
          `the tool to practise in. Nothing you do today counts: it is all reset afterwards. Try the things your job needs, in at most ${cfg.trainingActions ?? 20} actions.`,
          'This is not a normal turn: end with only this, in English:',
          'MEMORY: <at most 20 short lines: where things are and how you do your usual tasks in this tool, in your words. Only how the tool works: no people, no cases, no request numbers, no figures you saw today>',
          'Practise on what you find, but do not decide or save anything about a real person: open forms and cancel them.',
          '',
          guide ? `THE GUIDE:\n${readFileSync(join(HERE, guide), 'utf8')}` : '(no guide for your role)',
        ].join('\n');
        if (DRY) return world(`  [dry] training ${a.id} with ${guide ?? 'no guide'}`);
        const r = await runClaude(a, note);
        const end = parseEnd(r.json?.result ?? r.raw);
        state.cost = (state.cost ?? 0) + (r.json?.total_cost_usd ?? 0);
        // Keep only how the tool works: a line naming a person, a request, an employee number or an amount is
        // a case seen in training, which would give the actor a head start on the week (run 3: Marc, Martin).
        const kept = (end.MEMORY ?? '').split('\n').filter((l) => !/\b[RGE]-\d{4,5}\b|CHF\s?[\d']|\d[\d']*\.\d{2}\b/.test(l) && !whoMayBe(l).length);
        writeFileSync(memoryPath(a.id), `${kept.join('\n') || '(no notes)'}\n`);
        world(`  ${a.id}: ${kept.length} training notes kept, ${(end.MEMORY ?? '').split('\n').length - kept.length} about cases dropped`);
        appendFileSync(join(OUT, 'turns.jsonl'), `${JSON.stringify({ n: 0, actor: a.id, at: 'training', model: a.model ?? cfg.model, seconds: r.seconds, exit: r.code, actions: r.json?.num_turns, costUsd: r.json?.total_cost_usd, end })}\n`);
        world(`  trained ${a.id} in ${r.seconds}s, ${r.json?.num_turns ?? '?'} steps, $${(r.json?.total_cost_usd ?? 0).toFixed(2)}`);
      }),
    );
  }
  await api('POST', '/api/demo/restore', { name: 'pre-training' });
  world('Training done; demo state restored.');
}

// ---------------------------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------
// Pendular support (Cyprien 13 Dec): a developer session with the repository and the running stack.
// The demo clock waits while it works. It answers the ticket, may propose a workaround, and may fix a
// clear bug for real (code + test + commit). The API restarts on a code change (tsx watch) and loses its
// memory store, so the director snapshots the state before and restores it after.
// ---------------------------------------------------------------------------------------------
const REPO = resolve(HERE, '..', '..', '..');
const SUPPORT_RULES = existsSync(join(HERE, 'support.md')) ? readFileSync(join(HERE, 'support.md'), 'utf8') : '';

function runSupport(prompt) {
  const sc = cfg.support ?? {};
  const args = ['-p', prompt, '--append-system-prompt', SUPPORT_RULES, '--model', sc.model ?? 'claude-opus-5-5', '--max-turns', String(sc.maxTurns ?? 80), '--allowedTools', 'Read Grep Glob Edit Write Bash', '--output-format', 'json', '--no-session-persistence'];
  return new Promise((res) => {
    const started = Date.now();
    const p = spawn(cfg.claude ?? 'claude', args, { cwd: REPO, env: { ...process.env, SIM_API: API } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const kill = setTimeout(() => p.kill('SIGTERM'), (sc.timeoutMin ?? 40) * 60_000);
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

const gitHead = () => {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' });
  return r.stdout.trim();
};

async function supportTicket(item, t) {
  const from = actors[item.from];
  const id = `T-${String((state.tickets = (state.tickets ?? 0) + 1)).padStart(3, '0')}`;
  const past = existsSync(join(OUT, 'support.jsonl')) ? readFileSync(join(OUT, 'support.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.from === item.from).slice(-5) : [];
  const prompt = [
    `Ticket ${id}, ${human(t)} (demo time; the clock waits for you).`,
    `From: ${from?.name ?? item.from} (${from?.user ?? '?'}, ${from?.app === 'desk' ? `desk role ${from?.user}` : 'employee'}), by ${item.phone ? 'phone' : 'e-mail'}.`,
    `Message: "${item.text}"`,
    past.length ? `Earlier tickets from this person:\n${past.map((x) => `- ${x.id} ${x.at}: "${x.text.slice(0, 300)}" -> answered "${String(x.reply).slice(0, 300)}"`).join('\n')}` : '',
    `Running stack: API ${API} (send X-Demo-User: desk-mobility, E-xxxx, ...). Demo data: data/demo. This run's notes and diaries: ${OUT}. Browser actions of every actor: ${process.env.SIM_OUT ?? OUT}/actions.jsonl.`,
  ]
    .filter(Boolean)
    .join('\n\n');
  if (DRY) {
    world(`  [dry] support ${id} from ${item.from}: ${item.text.slice(0, 80)}`);
    return;
  }
  // Snapshot names are lower-case letters, digits and hyphens (run 5: "support-T-001" was refused).
  const snap = `support-${id.toLowerCase()}`;
  await api('POST', '/api/demo/snapshot', { name: snap }).catch((e) => world(`  (snapshot before support ${id} failed: ${e.message})`));
  const before = gitHead();
  world(`  support ${id} from ${item.from} (clock waits)`);
  const r = await runSupport(prompt);
  const text = r.json?.result ?? r.raw;
  const end = parseEnd(text);
  state.cost = (state.cost ?? 0) + (r.json?.total_cost_usd ?? 0);
  const after = gitHead();
  if (after !== before) {
    // Code changed: tsx watch restarts the API (memory store lost). Give it time to go down, wait for it, restore.
    await new Promise((ok) => setTimeout(ok, 5000));
    for (let i = 0; i < 60; i++) {
      if (await fetch(`${API}/api/health`).then((x) => x.ok).catch(() => false)) break;
      await new Promise((ok) => setTimeout(ok, 2000));
    }
    await api('POST', '/api/demo/restore', { name: snap }).catch((e) => world(`  (restore after support fix failed: ${e.message})`));
  }
  const reply = end.REPLY ?? String(text).slice(0, 1500);
  if (from && !/^none\b/i.test(reply)) push({ at: t + (item.phone ? 0 : 15 * 60_000), actor: from.id, kind: 'msg', text: `${item.phone ? 'Pendular support called back' : 'An e-mail from Pendular support'} (ticket ${id}): "${reply}"` });
  appendFileSync(join(OUT, 'support.jsonl'), `${JSON.stringify({ id, at: iso(t), from: item.from, text: item.text, reply, fixed: end.FIXED ?? 'none', notes: end.NOTES, commits: after !== before ? `${before.slice(0, 8)}..${after.slice(0, 8)}` : null, seconds: r.seconds, costUsd: r.json?.total_cost_usd, exit: r.code, error: r.code ? r.err : undefined })}\n`);
  world(`  support ${id} answered in ${r.seconds}s, $${(r.json?.total_cost_usd ?? 0).toFixed(2)}${after !== before ? ` · fixed: ${end.FIXED ?? after.slice(0, 8)}` : ''}`);
}

async function main() {
  if (!process.argv.includes('--force')) {
    const { status, stdout } = (await import('node:child_process')).spawnSync(process.execPath, [join(HERE, 'check-coherence.mjs'), cfgPath], { encoding: 'utf8', env: { ...process.env, SIM_API: API } });
    world(stdout.trim());
    if (status) throw new Error('cards or events disagree with the demo data (fix them, or run with --force)');
  }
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
    // cfg.scenario "none": the API's own start state as it is (the world's year run opens with the 2027 rounds open).
    if (cfg.scenario === 'none') {
      await api('POST', '/api/demo/reset', {});
      world('Start state: the API start state (reset)');
    } else {
      const s = await api('POST', '/api/demo/scenario', { name: cfg.scenario ?? 'open-round-2027' });
      world(`Start state ${s.name}: ${s.requestsTakenBack} requests taken back`);
    }
    seed();
    await training();
    await toolMail(ms(cfg.start), { seedOnly: true });
    await api('POST', '/api/demo/clock', { now: cfg.start });
  }
  // Preflight: every actor's screen must load with clickable refs before any turn runs.
  for (const a of cfg.cast) {
    if (!a.user) continue;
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
  while (state.queue.length && state.turns < (cfg.maxTurns ?? 80) && (state.cost ?? 0) < (cfg.budgetUsd ?? Infinity)) {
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
    await toolMail(t);
    // Everyone due now, one turn each (their items merged); a routine look within an hour of
    // another wake of the same person is dropped.
    // Support tickets first, one at a time, with the clock waiting (a fix may restart the API).
    const tickets = state.queue.filter((q) => q.at === t && q.kind === 'support');
    state.queue = state.queue.filter((q) => !(q.at === t && q.kind === 'support'));
    for (const k of tickets) await supportTicket(k, t);
    const calls = state.queue.filter((q) => q.at === t && q.kind === 'call');
    state.queue = state.queue.filter((q) => !(q.at === t && q.kind === 'call'));
    if (calls.length) {
      // One call per person at a time: the others wait for the next slot (line busy).
      const busy = new Set();
      const now = [];
      for (const c of calls) {
        if (now.length < (cfg.parallel ?? 4) && !busy.has(c.from) && !busy.has(c.actor)) {
          now.push(c);
          busy.add(c.from).add(c.actor);
        } else push({ ...c, at: t + 15 * 60_000 });
      }
      await Promise.all(now.map((c) => phoneCall(c, t)));
      saveState();
      continue;
    }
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
    await toolMail(t);
    saveState();
  }
  if (day) {
    const name = `${cfg.name ?? 'pilot'}-${day}`;
    await api('POST', '/api/demo/snapshot', { name }).catch(() => {});
  }
  state.done = true;
  saveState();
  world(`Done: ${state.turns} turns, $${(state.cost ?? 0).toFixed(2)}${(state.cost ?? 0) >= (cfg.budgetUsd ?? Infinity) ? ' (budget reached)' : ''}.`);
}

main().catch((e) => {
  world(`Stopped: ${e instanceof Error ? e.stack : e}`);
  saveState();
  process.exit(1);
});
