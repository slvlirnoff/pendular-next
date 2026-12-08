// The page of the data pipeline (index.html): reads what deploy/update-data.sh wrote beside it.
//
//   runs.json                   the runs kept, the releases on the disk, the one served
//   runs/<run>/events.jsonl     one line per thing that happened in a run: {"t":"run"|"stage"|
//                               "facts"|"log"|"end"|"done", …}
//   runs/<run>/logs/<name>.txt  what a stage printed
//
// What a stage made comes as numbers, files and tables (data/scripts/pipeline-facts.py) and is
// shown as it is: nothing here knows one stage from another. Everything read is put on the page
// as text, never as HTML: a log may hold anything.
'use strict';

const ZONE = 'Europe/Zurich';
/** A run still "running" whose last word is older than this was stopped without saying so. */
const SILENT_MS = 3 * 3600 * 1000;
/** The end of a log shown at first: the reason of a failure is there. */
const LOG_LINES = 400;

const $ = (id) => document.getElementById(id);
function el(tag, props, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'on') for (const [name, fn] of Object.entries(v)) e.addEventListener(name, fn);
    else e.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) if (c !== undefined && c !== null && c !== false && c !== '') e.append(c);
  return e;
}
/** What is in a box, replaced: lists inside lists and what is not there are taken as by el(). */
const put = (box, ...children) => box.replaceChildren(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false && c !== ''));

const number = new Intl.NumberFormat('en-GB');
function bytes(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' GB';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + ' MB';
  if (n >= 1e3) return Math.round(n / 1e3) + ' kB';
  return n + ' B';
}
function took(s) {
  if (s === undefined || s === null) return '';
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s';
  return Math.floor(s / 3600) + ' h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + ' min';
}
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { timeZone: ZONE, weekday: 'short', day: 'numeric', month: 'short' });
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' });
const when = (iso) => (iso ? day(iso) + ', ' + clock(iso) : '');
const WORD = { ok: 'done', failed: 'failed', running: 'running', silent: 'stopped', waiting: 'not reached' };

/** A number or a word of a table or a tile; `unit` "bytes" is given a size. */
function value(v, unit) {
  if (v === null || v === undefined || v === '') return '–';
  if (unit === 'bytes') return bytes(v);
  return (typeof v === 'number' ? number.format(v) : String(v)) + (unit ? ' ' + unit : '');
}

async function read(path, as) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(path + ': ' + res.status);
  return as === 'text' ? res.text() : res.json();
}

/** A run still marked as running that has said nothing for hours: the machine or the script was stopped. */
function statusOf(run, lastWordAt) {
  if (run.status !== 'running') return run.status;
  const last = Date.parse(lastWordAt || run.startedAt);
  return Date.now() - last > SILENT_MS ? 'silent' : 'running';
}

// ---- the list of runs -------------------------------------------------------------------------
let list = { runs: [], kept: [], current: '' };
let chosen = '';
/** The logs opened, by run and stage, so that a refresh keeps them open. */
const opened = new Map();

function showList() {
  const box = $('runs');
  box.replaceChildren(
    ...list.runs.map((r) => {
      const st = statusOf(r);
      const what = r.stamp === list.current ? 'served now' : st === 'failed' ? (r.failedStage ? r.failedStage + ': ' : '') + (r.why || 'failed') : st === 'ok' ? (list.kept.includes(r.stamp) ? 'kept, for a way back' : 'replaced since') : WORD[st];
      return el(
        'a',
        { href: '#' + r.stamp, class: r.stamp === chosen ? 'on' : '', title: r.why },
        el('span', { class: 'dot ' + st }),
        el('span', { class: 'when' }, when(r.startedAt)),
        el('span', { class: 'took' }, took(r.seconds)),
        el('span', { class: 'what' }, what),
      );
    }),
  );
  if (!list.runs.length) box.append(el('p', { class: 'empty' }, 'No run yet.'));
  const live = list.runs.find((r) => r.stamp === list.current);
  $('served').textContent = live ? 'Served now: the release of ' + when(live.startedAt) + ' (' + live.stamp + ').' : 'The data behind Pareto, Paths and Prisme: every update, stage by stage.';
  $('read').textContent = 'read at ' + clock(new Date().toISOString());
}

// ---- one run ------------------------------------------------------------------------------------
/** The lines of events.jsonl as a run: its stages in order, each with what it made and its logs. */
function runFrom(text) {
  const run = { stages: [], lastAt: undefined };
  const byId = new Map();
  const stage = (id) => {
    if (!byId.has(id)) {
      const s = { id, title: id, status: 'running', numbers: [], files: [], tables: [], logs: [{ name: 'what it printed', file: id + '.txt' }] };
      byId.set(id, s);
      run.stages.push(s);
    }
    return byId.get(id);
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue; // a line being written
    }
    if (e.at) run.lastAt = e.at;
    if (e.t === 'run') Object.assign(run, { stamp: e.stamp, startedAt: e.at, prisme: !!e.prisme, motis: e.motis, code: e.code });
    else if (e.t === 'stage') Object.assign(stage(e.id), { title: e.title, startedAt: e.at });
    else if (e.t === 'facts') {
      const s = stage(e.stage);
      for (const k of ['numbers', 'files', 'tables']) if (Array.isArray(e.facts?.[k])) s[k].push(...e.facts[k]);
    } else if (e.t === 'log') stage(e.stage).logs.push({ name: e.name, file: e.file });
    else if (e.t === 'end') Object.assign(stage(e.id), { status: e.status, endedAt: e.at, seconds: e.seconds, why: e.why });
    else if (e.t === 'done') Object.assign(run, { done: e.status, endedAt: e.at, seconds: e.seconds, why: e.why });
  }
  return run;
}

function table(t) {
  // A column is of numbers when every value in it is one: set to the right, sizes as sizes.
  const numeric = t.columns.map((_, i) => t.rows.some((r) => r[i] !== null && r[i] !== undefined) && t.rows.every((r) => r[i] === null || r[i] === undefined || typeof r[i] === 'number'));
  const cell = (v, i) => el('td', { class: numeric[i] ? 'n' : '' }, value(v, t.columns[i] === 'bytes' ? 'bytes' : undefined));
  return el(
    'div',
    { class: 'scroll' },
    el(
      'table',
      {},
      el('caption', {}, t.title),
      el('thead', {}, el('tr', {}, t.columns.map((c, i) => el('th', { class: numeric[i] ? 'n' : '' }, c === 'bytes' ? 'size' : c)))),
      el('tbody', {}, t.rows.map((r) => el('tr', {}, r.map(cell)))),
    ),
  );
}

function filesTable(files) {
  const sha = files.some((f) => f.sha256);
  return el(
    'div',
    { class: 'scroll' },
    el(
      'table',
      { class: 'files' },
      el('caption', { class: 'files' }, 'Files'),
      el('thead', {}, el('tr', {}, el('th', {}, 'file'), el('th', { class: 'n' }, 'size'), el('th', {}, 'written'), sha && el('th', {}, 'sha256'), el('th', {}, 'what it is'))),
      el(
        'tbody',
        {},
        files.map((f) =>
          el(
            'tr',
            {},
            el('td', { class: 'f' }, f.name),
            el('td', { class: 'n', title: number.format(f.bytes) + ' bytes' }, bytes(f.bytes)),
            el('td', { class: 'n' }, when(f.modified)),
            sha &&
              el(
                'td',
                {
                  class: 'sha',
                  title: f.sha256 ? f.sha256 + ' (click to copy)' : undefined,
                  on: { click: () => f.sha256 && navigator.clipboard?.writeText(f.sha256) },
                },
                f.sha256 ? f.sha256.slice(0, 12) + '…' : '',
              ),
            el('td', { class: 'from' }, f.from || ''),
          ),
        ),
      ),
    ),
  );
}

function stageSection(stamp, s, runStatus) {
  const status = s.status === 'running' && runStatus !== 'running' ? (runStatus === 'silent' ? 'silent' : 'failed') : s.status;
  const key = stamp + '/' + s.id;
  const logBox = el('div', { class: 'log' });
  const buttons = s.logs.map((l) => el('button', { type: 'button' }, l.name));
  async function open(i) {
    const l = s.logs[i];
    const wasOpen = opened.get(key) === i && logBox.childElementCount > 0 && !open.refresh;
    buttons.forEach((b, j) => b.classList.toggle('on', j === i && !wasOpen));
    if (wasOpen) {
      opened.delete(key);
      logBox.replaceChildren();
      return;
    }
    opened.set(key, i);
    const href = 'runs/' + stamp + '/logs/' + l.file;
    let text;
    try {
      text = await read(href, 'text');
    } catch {
      text = null;
    }
    if (opened.get(key) !== i) return;
    if (text === null) {
      logBox.replaceChildren(el('p', {}, 'Nothing was printed.'));
      return;
    }
    const lines = text.replace(/\n$/, '').split('\n');
    const shown = lines.slice(-LOG_LINES);
    const pre = el('pre', {}, shown.join('\n'));
    logBox.replaceChildren(
      el('p', {}, lines.length > shown.length ? 'The last ' + shown.length + ' of ' + number.format(lines.length) + ' lines. ' : number.format(lines.length) + ' lines. ', el('a', { class: 'plain', href, target: '_blank', rel: 'noopener' }, 'The whole log')),
      pre,
    );
    pre.scrollTop = pre.scrollHeight;
  }
  buttons.forEach((b, i) => b.addEventListener('click', () => open(i)));
  const section = el(
    'section',
    { class: 'stage ' + status, id: 'stage-' + s.id },
    el('header', {}, el('h3', {}, s.title), el('span', { class: 'pill ' + status }, WORD[status] || status), el('span', { class: 'time' }, [s.startedAt && clock(s.startedAt), took(s.seconds)].filter(Boolean).join(' · '))),
    s.why && el('p', { class: 'why' }, s.why),
    s.numbers.length > 0 && el('div', { class: 'numbers' }, s.numbers.map((n) => el('div', {}, el('b', {}, value(n.value, n.unit)), el('span', {}, n.label)))),
    s.tables.map(table),
    s.files.length > 0 && filesTable(s.files),
    el('div', { class: 'logs' }, buttons),
    logBox,
  );
  // Kept open across a refresh; a failed stage shows what it printed without being asked.
  const again = opened.has(key) ? opened.get(key) : status === 'failed' && !opened.has(key + '!') ? 0 : undefined;
  if (again !== undefined && s.logs[again]) {
    opened.set(key + '!', true);
    open.refresh = true;
    open(again).finally(() => (open.refresh = false));
  }
  return section;
}

function showRun(summary, run) {
  const status = run.done || statusOf(summary, run.lastAt);
  const stamp = summary.stamp;
  const seconds = run.seconds ?? summary.seconds ?? (status === 'running' ? Math.round((Date.now() - Date.parse(summary.startedAt)) / 1000) : undefined);
  const about = [
    'started ' + when(summary.startedAt),
    seconds !== undefined && (status === 'running' ? 'going for ' : 'took ') + took(seconds),
    run.prisme ? 'with Prisme' : run.stamp && 'without Prisme',
    run.motis && 'MOTIS ' + run.motis,
    run.code && 'code ' + run.code,
  ].filter(Boolean);
  put(
    $('run'),
    el(
      'div',
      { class: 'head' },
      el('h2', {}, stamp),
      el('span', { class: 'pill ' + status }, status === 'ok' ? 'succeeded' : status === 'silent' ? 'stopped without a word' : WORD[status] || status),
      stamp === list.current && el('span', { class: 'pill live' }, 'served now'),
      stamp !== list.current && list.kept.includes(stamp) && status === 'ok' && el('span', { class: 'pill' }, 'kept on the disk'),
    ),
    el('p', { class: 'meta' }, about.join(' · ')),
    (run.why || summary.why) && el('p', { class: 'why' }, run.why || summary.why),
    el(
      'div',
      { class: 'rail' },
      run.stages.map((s) => {
        const st = s.status === 'running' && status !== 'running' ? 'failed' : s.status;
        return el('a', { href: '#' + stamp + '/' + s.id, class: st, title: s.title }, el('b', {}, s.id), el('span', {}, s.status === 'running' && status === 'running' ? 'running…' : took(s.seconds) || '–'));
      }),
    ),
    run.stages.map((s) => stageSection(stamp, s, status)),
    run.stages.length === 0 && el('p', { class: 'empty' }, 'Nothing written of this run yet.'),
  );
}

// ---- reading, again and again ---------------------------------------------------------------------
let timer;
async function refresh(scrollTo) {
  clearTimeout(timer);
  let next = 60_000;
  try {
    list = await read('runs.json');
    const [stamp, stageId] = location.hash.slice(1).split('/');
    chosen = list.runs.some((r) => r.stamp === stamp) ? stamp : list.runs[0]?.stamp || '';
    showList();
    const summary = list.runs.find((r) => r.stamp === chosen);
    if (summary) {
      const run = runFrom(await read('runs/' + chosen + '/events.jsonl', 'text'));
      const at = scrollTo ? 0 : window.scrollY;
      showRun(summary, run);
      if (scrollTo && stageId) $('stage-' + stageId)?.scrollIntoView();
      else window.scrollTo(0, at);
      if ((run.done || statusOf(summary, run.lastAt)) === 'running') next = 8_000;
    } else {
      $('run').replaceChildren(el('p', { class: 'empty' }, 'No run yet: the first deploy/update-data.sh writes one.'));
    }
  } catch (err) {
    $('read').textContent = 'not read: ' + err.message;
    if (!list.runs.length) $('run').replaceChildren(el('p', { class: 'empty' }, 'No run yet: the first deploy/update-data.sh writes one.'));
  }
  timer = setTimeout(refresh, next);
}
window.addEventListener('hashchange', () => refresh(true));
refresh(true);
