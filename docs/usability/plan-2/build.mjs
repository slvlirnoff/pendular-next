import { writeFileSync } from 'node:fs';
import { tasks, waves, COMMON, sources, discuss, questions, RUN2 } from './tasks.mjs';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const P = { P0: 'Must, before any demo', P1: 'Asked by Cyprien or needed for a credible demo', P2: 'Later' };
const full = (t) => `${t.id} · ${t.title}\n\n${COMMON}\n\nYou own: ${t.area}.${t.deps.length ? ` Wait for: ${t.deps.join(', ')}.` : ''}\n\n${t.prompt}`;
const SRC = Object.fromEntries(sources.map((x) => [x.id, x.label]));
const card = (t) => `<article class="task" id="${t.id}">
<header><span class="tid">${t.id}</span><span class="pr p-${t.p}">${t.p}</span><h3>${esc(t.title)}</h3><span class="src">${esc(SRC[t.src])}</span></header>
<p class="why">${esc(t.why)}</p>
<dl><dt>Owns</dt><dd><code>${esc(t.area)}</code></dd><dt>Waits for</dt><dd>${t.deps.length ? t.deps.map((d) => `<a href="#${d}">${d}</a>`).join(', ') : 'nothing'}</dd>
${t.findings.length ? `<dt>Findings</dt><dd><ul>${t.findings.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></dd>` : ''}</dl>
<details><summary>Prompt for the thread</summary><div class="pw"><button type="button" class="copy" data-id="${t.id}">Copy prompt</button><pre id="p-${t.id}">${esc(full(t))}</pre></div></details>
</article>`;
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pendular fix plan 2</title>
<meta name="claude:search" content="A second work plan for a parking management demo, combining a usability run with design reviews of space types, carpooling and company configuration: tasks in three parallel waves with priorities, owned code areas, dependencies, open questions with recommendations, and a ready-to-paste prompt per task. Laid out like an engineering backlog.">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE: an engineering backlog, terse and exact.
   IDEA: a sprint board read top to bottom: waves as lanes, tasks as cards.
   PICTURE: the three waves as lanes with task chips and their dependencies.
   COLOUR and TYPE: PathWorks Tech: white, ink, blue #1D4ED8; red for P0, amber P1, grey P2. Inter.
   LAYOUT: the lanes first, then the four sources, questions with recommendations, then one card per task with its prompt. */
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
.src{margin-left:auto;font-size:12px;color:var(--mut);border:1px solid var(--line);border-radius:10px;padding:2px 8px}.q td:first-child{font-weight:700;color:var(--blue);white-space:nowrap}.rec{color:var(--mut)}.srcs{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:18px}.srcs div{border-top:3px solid var(--blue);padding-top:8px;font-size:14px}.srcs b{display:block;font-size:15px}
.legend{display:flex;gap:16px;flex-wrap:wrap;font-size:14px}.legend span{display:flex;gap:6px;align-items:center}
</style></head><body>
<header class="band">
<h1>Pendular fix plan 2: ${tasks.length} tasks in three waves, ${tasks.filter((t) => t.p === 'P0').length} of them before any demo</h1>
<p class="mut">Usability run 2 fixed most of run 1 (57 of 86 steps pass, up from 17 of 90) but left two fails and six steps worse. This plan turns them into six fixes that can start now, and folds in the space types and carpool review, the tool-rules vs company-config review and the follow-ups still open from plan 1. Each task owns a code area, says what it waits for and carries a prompt ready for a new thread. Cyprien answered the nine open questions on 9 Dec; the tasks follow those answers.</p>
<div class="srcs">${sources.map((x) => `<div><b>${x.link ? `<a href="${x.link}">${esc(x.label)}</a>` : esc(x.label)}</b>${esc(x.detail)}</div>`).join('')}</div>
<div class="legend" style="margin-top:18px">${Object.entries(P).map(([k, v]) => `<span><span class="pr p-${k}">${k}</span>${v}</span>`).join('')}</div>
<div class="lanes">${waves.map((w) => `<section class="lane"><h3>${esc(w.title)}</h3><p>${esc(w.note)}</p>${tasks.filter((t) => t.wave === w.id).map((t) => `<a class="chip c-${t.p}" href="#${t.id}"><b>${t.id}</b>${esc(t.title)}<small>${t.deps.length ? '← ' + t.deps.join(' ') : 'start'}</small></a>`).join('')}</section>`).join('')}</div>
</header>
<section class="band" style="padding-top:0"><h2>Questions for Cyprien, answered 9 Dec</h2>
<p class="mut" style="font-size:14px">All nine answered on 9 Dec; the tasks now follow the answers.</p>
<div class="scroll"><table class="q"><thead><tr><th>#</th><th>Question</th><th>Recommended</th><th>Answer</th><th>Task</th></tr></thead><tbody>${questions.map((q) => `<tr><td>${q.id}</td><td>${esc(q.q)}</td><td class="rec">${esc(q.rec)}</td><td>${esc(q.ans ?? 'open')}</td><td><a href="#${q.task}">${q.task}</a></td></tr>`).join('')}</tbody></table></div>
<h2 style="margin-top:28px">To discuss before building</h2>
${discuss.map((d) => `<p><b>${d.id} · ${esc(d.title)}.</b> ${esc(d.text)}</p>`).join('')}
<p class="mut" style="font-size:14px">Ownership rule: a task edits only its “Owns” files, apart from the hooks it names. Contract changes go through X0 only. Seed data belongs to K5 in wave B. R6 merges last in wave A since it touches every language file.</p></section>
<section class="band" style="padding-top:0"><h2>Tasks</h2>${tasks.map(card).join('')}</section>
<script>{document.addEventListener('click',async e=>{const b=e.target.closest('.copy');if(!b)return;const t=document.getElementById('p-'+b.dataset.id).textContent;try{await navigator.clipboard.writeText(t);b.textContent='Copied';}catch{const r=document.createRange();r.selectNodeContents(document.getElementById('p-'+b.dataset.id));const s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent='Selected: copy it';}setTimeout(()=>b.textContent='Copy prompt',2000);});}</script>
</body></html>`;
writeFileSync(process.argv[2] + '/index.html', html);
const md = [`# Pendular fix plan 2 (${tasks.length} tasks)`, '', `From usability run 2 (${RUN2}), the space types and carpool review, the rules vs company config review and open follow-ups, 9 Dec 2026.`, '', '## Questions for Cyprien', ...questions.map((q) => `- ${q.id} (${q.task}): ${q.q} Recommended: ${q.rec} Answer: ${q.ans ?? 'open'}`), '', '## To discuss before building', ...discuss.map((d) => `- ${d.id} ${d.title}: ${d.text}`), '', ...waves.flatMap((w) => [`## ${w.title}`, w.note, '', ...tasks.filter((t) => t.wave === w.id).flatMap((t) => [`### ${t.id} · ${t.p} · ${t.title}`, t.why, '', `Owns: ${t.area}`, `Waits for: ${t.deps.join(', ') || 'nothing'}`, ...(t.findings.length ? ['From:', ...t.findings.map((f) => `- ${f}`)] : []), '', '```', full(t), '```', ''])])];
writeFileSync(process.argv[2] + '/fix-plan.md', md.join('\n'));
