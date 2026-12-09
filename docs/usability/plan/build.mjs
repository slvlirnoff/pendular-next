import { writeFileSync } from 'node:fs';
import { tasks, waves, COMMON, RUN } from './tasks.mjs';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const P = { P0: 'Must, before any demo', P1: 'Asked by Cyprien or needed for a credible demo', P2: 'Later' };
const full = (t) => `${t.id} · ${t.title}\n\n${COMMON}\n\nYou own: ${t.area}.${t.deps.length ? ` Wait for: ${t.deps.join(', ')}.` : ''}\n\n${t.prompt}`;
const inputs = [
  ['Slot types (shift, half day, full day) per company', 'T6'], ['Offer versions instead of edits', 'T7'], ['Address change needs desk approval', 'T8'], ['Address update forces a data refresh', 'T8, T9'],
  ['Missing saved Pareto/Paths data: fetch and refresh', 'T9'], ['Exports in XLSX', 'T10'], ['CO2 report as a PDF (mobitool full life cycle, direct-only too)', 'T10'], ['Survey mandatory before any request', 'T12'],
  ['Leavers and mid-year joiners', 'T13'], ['Privacy between employees', 'T14'], ['Company onboarding flows', 'T16'], ['Inbox and request review unclear', 'T1'], ['Carpool partner cannot accept; grant on first partner, add later', 'T3; redesign K0–K5 (T19 pointer)'],
  ['Messages between desk and employee on a request', 'T18'],
];
const card = (t) => `<article class="task" id="${t.id}">
<header><span class="tid">${t.id}</span><span class="pr p-${t.p}">${t.p}</span><h3>${esc(t.title)}</h3></header>
<p class="why">${esc(t.why)}</p>
<dl><dt>Owns</dt><dd><code>${esc(t.area)}</code></dd><dt>Waits for</dt><dd>${t.deps.length ? t.deps.map((d) => `<a href="#${d}">${d}</a>`).join(', ') : 'nothing'}</dd>
${t.findings.length ? `<dt>From</dt><dd><ul>${t.findings.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></dd>` : ''}</dl>
<details><summary>Prompt for the thread</summary><div class="pw"><button type="button" class="copy" data-id="${t.id}">Copy prompt</button><pre id="p-${t.id}">${esc(full(t))}</pre></div></details>
</article>`;
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pendular fix plan</title>
<meta name="claude:search" content="A work plan of 18 tasks for a parking management demo, drawn from a usability run, a code review and product inputs: priorities, owned code areas, dependencies in waves, and a ready-to-paste prompt for each task. Laid out like an engineering backlog with a dependency timeline.">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE: an engineering backlog, terse and exact.
   IDEA: a sprint board read top to bottom: waves as lanes, tasks as cards.
   PICTURE: the three waves as lanes with task chips and their dependencies.
   COLOUR and TYPE: PathWorks Tech: white, ink, blue #1D4ED8; red for P0, amber P1, grey P2. Inter.
   LAYOUT: the lanes first, then inputs mapped to tasks, then one card per task with its prompt. */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0f1420);--ink:light-dark(#0f172a,#e6eaf2);--mut:light-dark(#5b6476,#9aa4b8);--line:light-dark(#e3e7ee,#283044);--alt:light-dark(#f5f7fb,#161d2c);--blue:light-dark(#1D4ED8,#7aa2ff);--p0:light-dark(#b91c1c,#f87171);--p1:light-dark(#b45309,#f5b14c);--p2:light-dark(#64748b,#94a3b8)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
.band{padding:clamp(22px,3.5vw,44px) max(5vw,16px);max-width:1240px;margin:0 auto}
h1{font-size:clamp(30px,4.2vw,44px);line-height:1.05;margin:0 0 12px;text-wrap:balance}
h2{font-size:26px;margin:0 0 10px}h3{font-size:18px;margin:0}
p{max-width:72ch}.mut{color:var(--mut)}code{font:13px ui-monospace,Menlo,monospace;color:var(--blue);overflow-wrap:anywhere}
a{color:var(--blue)}
.lanes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:20px}
@media(max-width:820px){.lanes{grid-template-columns:minmax(0,1fr)}}
.lane{border:1px solid var(--line);border-radius:10px;padding:14px;background:var(--alt)}
.lane h3{font-size:16px}.lane p{font-size:13px;color:var(--mut);margin:4px 0 10px}
.chip{display:flex;gap:8px;align-items:baseline;background:var(--bg);border:1px solid var(--line);border-left:4px solid var(--p2);border-radius:8px;padding:8px 10px;margin-bottom:8px;text-decoration:none;color:var(--ink);font-size:14px}
.chip b{color:var(--blue)}.chip small{margin-left:auto;color:var(--mut);white-space:nowrap}
.c-P0{border-left-color:var(--p0)}.c-P1{border-left-color:var(--p1)}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}th{color:var(--mut);font-weight:600}
.task{border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin-bottom:14px;scroll-margin-top:16px}
.task header{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}
.tid{font-weight:700;font-size:18px;color:var(--blue)}
.pr{font-size:12px;font-weight:700;color:#fff;padding:2px 8px;border-radius:10px}.p-P0{background:var(--p0)}.p-P1{background:var(--p1)}.p-P2{background:var(--p2)}
.why{margin:0 0 8px}
dl{display:grid;grid-template-columns:80px minmax(0,1fr);gap:4px 10px;font-size:14px;margin:0 0 8px}dt{color:var(--mut)}dd{margin:0}dd ul{margin:0;padding-left:16px}
summary{cursor:pointer;font-weight:600;color:var(--blue);min-height:32px;display:flex;align-items:center}
.pw{position:relative}pre{background:var(--alt);border-radius:8px;padding:12px;font:13px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0}
.copy{position:absolute;right:8px;top:8px;font:inherit;font-size:13px;min-height:36px;padding:0 12px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.scroll{overflow-x:auto}.chip{flex-wrap:wrap}
.legend{display:flex;gap:16px;flex-wrap:wrap;font-size:14px}.legend span{display:flex;gap:6px;align-items:center}
</style></head><body>
<header class="band">
<h1>Pendular fix plan: ${tasks.length} tasks in three waves, ${tasks.filter((t) => t.p === 'P0').length} of them before any demo</h1>
<p class="mut">Built from <a href="${RUN}">usability run 1</a> (90 steps: 17 pass, 49 partial, 20 fail, 4 blocked), the 16 gaps found in the code, and Cyprien’s inputs of 9 Dec. Each task owns a code area so threads can run side by side, says what it waits for, and carries a prompt ready to paste into a new thread. Comments left on the run page will be folded in.</p>
<div class="legend">${Object.entries(P).map(([k, v]) => `<span><span class="pr p-${k}">${k}</span>${v}</span>`).join('')}</div>
<div class="lanes">${waves.map((w) => `<section class="lane"><h3>${esc(w.title)}</h3><p>${esc(w.note)}</p>${tasks.filter((t) => t.wave === w.id).map((t) => `<a class="chip c-${t.p}" href="#${t.id}"><b>${t.id}</b>${esc(t.title)}<small>${t.deps.length ? '← ' + t.deps.join(' ') : 'start'}</small></a>`).join('')}</section>`).join('')}</div>
</header>
<section class="band" style="padding-top:0"><h2>Cyprien’s inputs, and where each one lands</h2>
<div class="scroll"><table><thead><tr><th>Input</th><th>Task</th></tr></thead><tbody>${inputs.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${b.split(', ').map((x) => `<a href="#${x}">${x}</a>`).join(', ')}</td></tr>`).join('')}</tbody></table></div>
<p class="mut" style="font-size:14px">Ownership rule: a task edits only its “Owns” files, apart from the small hooks it names. Contract changes go through T0 only. Seed data belongs to T5 until it merges, then T13 adds leavers and joiners.</p></section>
<section class="band" style="padding-top:0"><h2>Tasks</h2>${tasks.map(card).join('')}</section>
<script>{document.addEventListener('click',async e=>{const b=e.target.closest('.copy');if(!b)return;const t=document.getElementById('p-'+b.dataset.id).textContent;try{await navigator.clipboard.writeText(t);b.textContent='Copied';}catch{const r=document.createRange();r.selectNodeContents(document.getElementById('p-'+b.dataset.id));const s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent='Selected: copy it';}setTimeout(()=>b.textContent='Copy prompt',2000);});}</script>
</body></html>`;
writeFileSync(process.argv[2] + '/index.html', html);
const md = [`# Pendular fix plan (${tasks.length} tasks)`, '', `From usability run 1 (${RUN}), the code gaps and Cyprien's inputs, 9 Dec 2026.`, '', ...waves.flatMap((w) => [`## ${w.title}`, w.note, '', ...tasks.filter((t) => t.wave === w.id).flatMap((t) => [`### ${t.id} · ${t.p} · ${t.title}`, t.why, '', `Owns: ${t.area}`, `Waits for: ${t.deps.join(', ') || 'nothing'}`, ...(t.findings.length ? ['From:', ...t.findings.map((f) => `- ${f}`)] : []), '', '```', full(t), '```', ''])])];
writeFileSync(process.argv[2] + '/fix-plan.md', md.join('\n'));
