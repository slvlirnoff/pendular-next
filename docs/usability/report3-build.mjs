// Run 3 findings page: node report3-build.mjs <results.json> <outdir>  (shots as <outdir>/shots/*.webp)
import { readFileSync, writeFileSync } from 'node:fs';
import { parts, tasks, meta } from './steps.mjs';
import { fixes, decisions } from './run-3-fixes.mjs';

const [resultsPath, out] = process.argv.slice(2);
const R = JSON.parse(readFileSync(resultsPath, 'utf8'));
const byId = Object.fromEntries(R.steps.map((s) => [s.id, s]));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const groupsOf = (p) => p.groups ?? [{ title: null, steps: p.steps }];
const N = R.steps.length;
const count = (k) => R.steps.filter((s) => s.result === k).length;
const label = { pass: 'Pass', partial: 'Partial', fail: 'Fail', blocked: 'Blocked' };
const CHK = { F: 'Found in under 30 s', A: 'All facts in one place', M: 'Action matches the step', E: 'Employee side shows it' };
const VL = { yes: 'Supported', part: 'Partly', wip: 'Being built', no: 'Missing' };
const shotName = (f) => f.replace(/^shots\//, '').replace(/\.png$/, '');
const shotLabel = (f) => shotName(f).split('_').slice(1).join(' · ').replace(/-/g, ' ');
const stepLink = (id) => `<a href="#${id}">${id}</a>`;

// Run 2 steps close to the run 3 step, where the runner compared them.
const RUN2 = { 'D-11': 'A10-02 gate list', 'D-13': 'A2-03, A8-05', 'D-16': 'A5 quota', 'D-17': 'A7-01 remind', 'D-18': 'T18 messages', 'X-05': 'B10-01', 'E-11': 'A4-02 to A4-06', 'M-02': 'A1-05 publish', 'M-06': 'B10-01', 'M-07': 'A11-04 survey', 'L-04': 'B7-01, B8-01', 'L-06': 'A6-02 release' };

const card = (s) => {
  const r = byId[s.id] ?? { result: 'blocked', note: 'Not run', shots: [] };
  const meta2 = [r.seconds != null ? `${r.seconds} s to find` : '', r.clicks != null ? `${r.clicks} clicks` : '', r.vsRun2 && r.vsRun2 !== 'new' ? `vs run 2: ${r.vsRun2}` : ''].filter(Boolean).join(' · ');
  return `<article class="step" id="${s.id}" data-r="${r.result}">
<header><a class="sid" href="#${s.id}">${s.id}</a><span class="badge b-${r.result}">${label[r.result]}</span>${Object.keys(CHK).map((k) => `<span class="c c-${r[k] ?? 'na'}" title="${CHK[k]}: ${esc(r[k] ?? 'na')}">${k}</span>`).join('')}<span class="tks">${s.tasks.map((t) => `<a href="#task-${t}">${t}</a>`).join(' ')}</span>${meta2 ? `<span class="mut sm">${esc(meta2)}</span>` : ''}</header>
<div class="body"><dl>${s.trigger ? `<dt>Trigger</dt><dd class="trg">${esc(s.trigger)}</dd>` : ''}<dt>Who</dt><dd>${esc(s.who)}</dd><dt>Action</dt><dd>${esc(s.act)}</dd><dt>Expected</dt><dd>${esc(s.exp)}</dd></dl>
<div class="seen"><h4>What the run saw</h4><p>${esc(r.note)}</p></div></div>
${r.shots?.length ? `<div class="shots">${r.shots.map((f) => `<figure><button type="button" class="zoom" data-src="shots/${shotName(f)}.webp" data-cap="${esc(shotName(f))}"><img loading="lazy" src="shots/${shotName(f)}.webp" alt="${esc(s.id + ' ' + shotLabel(f))}"></button><figcaption>${esc(shotLabel(f))}</figcaption></figure>`).join('')}</div>` : ''}
</article>`;
};

const sections = parts.map((p) => `<section class="band part" id="part-${p.id}"><h2>${esc(p.title)}</h2>${groupsOf(p).map((g) => `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}${g.steps.map(card).join('')}`).join('')}</section>`).join('');

const verdicts = R.taskVerdicts;
const vCount = (v) => Object.values(verdicts).filter((x) => x.verdict === v).length;
const moved = tasks.filter(([id, , , st]) => (st === 'no' || st === 'wip') && verdicts[id]?.verdict !== 'no').length;
const taskRows = tasks.map(([id, who, what, st]) => { const v = verdicts[id]; return `<tr id="task-${id}"><td class="sid">${id}</td><td><b>${esc(what)}</b><span class="mut sm blk">${esc(who)}</span></td><td><span class="pill s-${st}">${VL[st]}</span></td><td><span class="pill s-${v.verdict}">${VL[v.verdict]}</span></td><td>${esc(v.note)}</td><td>${v.steps.map(stepLink).join(' ')}</td></tr>`; }).join('');

const fixCards = fixes.map((f) => `<article class="fix" id="${f.id}"><header><b class="sid">${f.id}</b><h3>${esc(f.title)}</h3><span class="pill p${f.prio}">Priority ${f.prio}</span><span class="pill">Size ${f.size}</span></header>
<p class="mut sm">${esc(f.area)} · evidence ${f.steps.map(stepLink).join(', ')}</p><div class="two"><div><h4>What is wrong</h4><p>${esc(f.wrong)}</p></div><div><h4>Change</h4><p>${esc(f.fix)}</p></div></div></article>`).join('');

const run2Rows = Object.entries(RUN2).map(([id, r2]) => { const r = byId[id]; return `<tr><td>${stepLink(id)}</td><td>${esc(r2)}</td><td><span class="badge b-${r.result}">${label[r.result]}</span></td><td>${esc(r.vsRun2)}</td></tr>`; }).join('');

const bar = ['pass', 'partial', 'fail', 'blocked'].map((k) => `<span class="seg b-${k}" style="width:${(count(k) / N) * 100}%" title="${label[k]} ${count(k)}"></span>`).join('');

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pendular usability run 3 findings</title>
<meta name="claude:search" content="Findings of a trigger-based usability run of a parking management demo: 80 test steps with what the tester saw, scores and screenshots, a verdict for each of 39 daily tasks, a comparison with the previous run and a grouped fix list ready to hand out as tasks. Laid out like a QA run report with a result filter and a screenshot viewer.">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE: a QA run report, plain and factual, made to be commented on and turned into work.
   IDEA: the test protocol with the evidence pinned under each step, and the work it asks for on top.
   PICTURE: the result bar and the task table: 39 tasks from the review's status to today's verdict.
   COLOUR and TYPE: PathWorks Tech: white, ink, blue #1D4ED8; red, amber, green for results only. Inter.
   LAYOUT: finding and figures, top five, fix list, task verdicts, run 2, then step cards with screenshots. */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0f1420);--ink:light-dark(#0f172a,#e6eaf2);--mut:light-dark(#5b6476,#9aa4b8);--line:light-dark(#e3e7ee,#283044);--alt:light-dark(#f5f7fb,#161d2c);--blue:light-dark(#1D4ED8,#7aa2ff);--tint:light-dark(#e8efff,#1b2950);--pass:light-dark(#15803d,#4ade80);--part:light-dark(#b45309,#f5b14c);--fail:light-dark(#b91c1c,#f87171);--blk:light-dark(#475569,#94a3b8);--wip:light-dark(#6d28d9,#c4b5fd)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
.band{padding:clamp(24px,3.5vw,48px) max(5vw,16px);max-width:1440px;margin:0 auto}
h1{font-size:clamp(30px,4.2vw,44px);line-height:1.08;margin:0 0 12px;text-wrap:balance}
h2{font-size:26px;line-height:1.15;margin:0 0 8px}h3{font-size:18px;margin:24px 0 8px}h4{margin:0 0 4px;font-size:13px;color:var(--mut);font-weight:600}
p{max-width:75ch}.lead{color:var(--mut)}.mut{color:var(--mut)}.sm{font-size:13px}.blk{display:block}
a{color:var(--blue)}code{font:13px/1.4 ui-monospace,Menlo,monospace;overflow-wrap:anywhere}
.scroll{overflow-x:auto}
nav.toc{display:flex;flex-wrap:wrap;gap:8px 18px;padding:12px max(5vw,16px);border-block:1px solid var(--line);font-size:14px}
@media(min-width:900px){nav.toc{position:sticky;top:0;background:var(--bg);z-index:2}}
html{scroll-padding-top:72px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:20px 0 10px}
.kpis div{padding:14px 16px;border-inline-end:1px solid var(--line)}.kpis div:last-child{border:0}.kpis b{display:block;font-size:28px}.kpis span{font-size:13px;color:var(--mut)}
.bar{display:flex;height:14px;border-radius:7px;overflow:hidden;margin:8px 0}.seg{display:block;height:100%}
.b-pass{background:var(--pass);color:#fff}.b-partial{background:var(--part);color:#fff}.b-fail{background:var(--fail);color:#fff}.b-blocked{background:var(--blk);color:#fff}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:var(--mut)}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px}
ol.top li{margin-bottom:10px;max-width:90ch}
table{border-collapse:collapse;width:100%;font-size:14px;margin:6px 0 10px}
th{text-align:left;font-weight:600;color:var(--mut);border-bottom:1px solid var(--line);padding:8px 10px;white-space:nowrap}
td{border-bottom:1px solid var(--line);padding:9px 10px;vertical-align:top}
.sid{font-weight:700;color:var(--blue);white-space:nowrap;text-decoration:none}
.pill{font-size:12px;font-weight:600;padding:2px 8px;border-radius:10px;white-space:nowrap;border:1px solid var(--line)}
.s-yes{color:var(--pass);border-color:currentColor}.s-part{color:var(--part);border-color:currentColor}.s-wip{color:var(--wip);border-color:currentColor}.s-no{color:var(--fail);border-color:currentColor}
.p1{color:var(--fail);border-color:currentColor}.p2{color:var(--part);border-color:currentColor}.p3{color:var(--mut)}
.fix{border:1px solid var(--line);border-radius:10px;padding:14px 18px;margin:12px 0}
.fix header{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 12px}.fix h3{margin:0;font-size:18px}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:16px}.two p{margin:0}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.filters button{font:inherit;font-size:14px;min-height:40px;padding:6px 14px;border-radius:20px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.filters button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.step{border:1px solid var(--line);border-radius:10px;margin:14px 0;overflow:hidden}
.step>header{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 14px;background:var(--alt)}
.badge{font-size:12px;font-weight:700;padding:2px 8px;border-radius:10px}
.c{font-size:11px;font-weight:700;width:20px;height:20px;display:inline-grid;place-items:center;border-radius:4px;border:1px solid var(--line);color:var(--mut)}
.c-ok{background:var(--pass);color:#fff;border-color:transparent}.c-issue{background:var(--fail);color:#fff;border-color:transparent}
.tks a{font-size:12px;font-weight:600;background:var(--tint);padding:1px 7px;border-radius:9px;text-decoration:none}
.body{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:0 24px;padding:12px 14px}
dl{margin:0;display:grid;grid-template-columns:7em 1fr;gap:4px 10px;font-size:14px}dt{color:var(--mut)}dd{margin:0}.trg{font-style:italic}
.seen p{margin:0;font-size:15px}
.shots{display:flex;gap:10px;overflow-x:auto;padding:0 14px 14px;scroll-snap-type:x mandatory}
figure{margin:0;flex:none;width:260px;scroll-snap-align:start}figure button{all:unset;cursor:zoom-in;display:block;border:1px solid var(--line);border-radius:6px;overflow:hidden;height:170px}
figure img{width:100%;height:100%;object-fit:cover;object-position:top}figcaption{font-size:12px;color:var(--mut);margin-top:4px}
figure button:focus-visible{outline:3px solid var(--blue)}
dialog{max-width:96vw;max-height:94vh;padding:0;border:0;border-radius:10px;background:var(--bg);color:var(--ink)}dialog img{display:block;max-width:94vw;height:auto}
dialog::backdrop{background:#0009}.dlgbar{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 12px;position:sticky;top:0;background:var(--bg)}
.dlgbar button{font:inherit;min-height:40px;padding:0 14px;border-radius:8px;border:1px solid var(--line);background:var(--alt);color:var(--ink)}
@media(max-width:600px){.stack thead{display:none}.stack tr{display:grid;padding-block:10px}.stack td{display:flow-root;border:0;padding:3px 0;padding-inline-start:7em}.stack td::before{content:attr(data-l);float:inline-start;width:6.5em;margin-inline-start:-7em;color:var(--mut);font-size:12px}dl{grid-template-columns:1fr}}
</style><script>new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document,{childList:true,subtree:true})</script></head><body>
<header class="band">
<h1>Run 3: the daily-task screens work end to end; raw errors, hidden future grants and dead links hold back 32 of 39 tasks</h1>
<p class="lead">The local session ran the 80 trigger-first steps of the <a href="https://claude.ai/artifact/F7eRZvX8FYmytU6qyDBo4m">run 3 script</a> on parking/main ${esc(R.commit)} (P1 to P9), 10 Dec 2026. Every daily task now has a path in the tool; only usage data (D10) and line-manager approval (X2) are still missing. Most tasks are "partly": the action exists, but a fact, a link or a sentence on the employee side is wrong or missing.</p>
<div class="kpis"><div><b style="color:var(--pass)">${count('pass')}</b><span>steps pass</span></div><div><b style="color:var(--part)">${count('partial')}</b><span>partial</span></div><div><b style="color:var(--fail)">${count('fail')}</b><span>fail (2 expected gaps)</span></div><div><b style="color:var(--blk)">${count('blocked')}</b><span>blocked</span></div><div><b>${vCount('yes')} · ${vCount('part')} · ${vCount('no')}</b><span>tasks supported · partly · missing</span></div><div><b>${moved}</b><span>tasks that were missing or in build now work at least partly</span></div></div>
<div class="bar" role="img" aria-label="${count('pass')} pass, ${count('partial')} partial, ${count('fail')} fail, ${count('blocked')} blocked">${bar}</div>
<div class="legend"><span><i class="b-pass"></i>Pass</span><span><i class="b-partial"></i>Partial</span><span><i class="b-fail"></i>Fail</span><span><i class="b-blocked"></i>Blocked</span><span>Checks per step: F found in under 30 s · A all facts in one place · M action matches · E employee side shows it (green ok, red issue, grey n/a)</span></div>
</header>
<nav class="toc scroll"><a href="#top5">Top 5</a><a href="#fixes">Fix list</a><a href="#tasks">39 tasks</a><a href="#run2">vs run 2</a><a href="#caveats">Caveats</a><a href="#steps">Steps</a>${parts.map((p) => `<a href="#part-${p.id}">${p.id}</a>`).join('')}</nav>
<section class="band" id="top5"><h2>Five worst findings, as the tester ranked them</h2><ol class="top">${R.top5.map((t) => `<li>${esc(t).replace(/\b([A-Z]-\d\d)\b/g, '<a href="#$1">$1</a>')}</li>`).join('')}</ol></section>
<section class="band" id="fixes"><h2>Fix list: ${fixes.length} tasks ready to dispatch</h2>
<p class="lead">Grouped so each can go to one thread. Priority 1 blocks a daily task or shows something wrong to a person; 2 breaks the employee side or the money; 3 is polish. Every item points to the steps that show it.</p>
${fixCards}
<h3>Product decisions for Cyprien before or beside these</h3><div class="scroll"><table class="stack"><thead><tr><th>Question</th><th>Why it comes up</th></tr></thead><tbody>${decisions.map(([a, b]) => `<tr><td><b>${esc(a)}</b></td><td>${esc(b).replace(/\b([A-Z]-\d\d)\b/g, '<a href="#$1">$1</a>')}</td></tr>`).join('')}</tbody></table></div></section>
<section class="band" id="tasks"><h2>The 39 daily tasks: review on 9 Dec, verdict after run 3</h2>
<p class="lead">${moved} tasks that the review called missing or in build now run at least partly. Five tasks dropped from "supported" to "partly" (D2, M2, E1, E2, E8): run 3 judged them from a trigger and checked the employee side, which runs 1 and 2 did not.</p>
<div class="scroll"><table class="stack"><thead><tr><th>Task</th><th>What</th><th>Review</th><th>Run 3</th><th>Why</th><th>Steps</th></tr></thead><tbody>${taskRows}</tbody></table></div></section>
<section class="band" id="run2"><h2>Compared with run 2</h2>
<p class="lead">Run 3 is a new script (trigger-first, four new checks), so totals do not compare: run 2 had 57 pass of 86 on screen-by-screen steps. Where a run 3 step repeats a run 2 step, the tester compared them: 6 better, 6 the same, none worse.</p>
<div class="scroll"><table class="stack"><thead><tr><th>Run 3 step</th><th>Close to run 2</th><th>Run 3</th><th>vs run 2</th></tr></thead><tbody>${run2Rows}</tbody></table></div></section>
<section class="band" id="caveats"><h2>Caveats</h2><ul>
<li>Run from a worktree of parking/main on Cyprien's WSL, with the in-memory store and live Paths/Pareto data (mixed data).</li>
<li>Seconds and clicks come from scripted paths, given only where measured; a person would be slower.</li>
<li>An API call made by the tester in M-01 sent a second campaign reminder, so 31 people got two (it also shows the API has no once-a-day limit there).</li>
<li>Steps D-01 to L-13 share one state; Léa was granted after her move, so M-03 used Daniel Wilson for the appeal.</li></ul></section>
<section class="band" id="steps"><h2>Every step with what the run saw</h2>
<div class="filters" role="group" aria-label="Filter by result"><button type="button" data-f="all" aria-pressed="true">All ${N}</button>${['fail', 'blocked', 'partial', 'pass'].map((k) => `<button type="button" data-f="${k}" aria-pressed="false">${label[k]} ${count(k)}</button>`).join('')}</div></section>
${sections}
<dialog id="dlg"><div class="dlgbar"><span id="cap" class="sm"></span><button type="button" id="close">Close</button></div><img id="big" alt=""></dialog>
<footer class="band mut sm">Sources: results and screenshots on branch claude/usability-run-3 (docs/usability/run-3/), script and fix list on claude/project-thread-mgok2a (docs/usability/). Personas are demo seed data.</footer>
<script>{
const d=document.getElementById('dlg'),big=document.getElementById('big'),cap=document.getElementById('cap');
document.addEventListener('click',e=>{const z=e.target.closest('.zoom');if(z){big.src=z.dataset.src;big.alt=z.dataset.cap;cap.textContent=z.dataset.cap;d.showModal();}});
document.getElementById('close').addEventListener('click',()=>d.close());
d.addEventListener('click',e=>{if(e.target===d)d.close();});
const bs=[...document.querySelectorAll('.filters button')];
bs.forEach(b=>b.addEventListener('click',()=>{bs.forEach(x=>x.setAttribute('aria-pressed',x===b));const f=b.dataset.f;document.querySelectorAll('.step').forEach(s=>{s.hidden=f!=='all'&&s.dataset.r!==f;});}));
}</script>
</body></html>`;
writeFileSync(out + '/index.html', html);

// Fix list as markdown, for dispatching.
const md = ['# Fixes after usability run 3', '', `Run: ${R.commit}, ${count('pass')} pass, ${count('partial')} partial, ${count('fail')} fail, ${count('blocked')} blocked. Page: see report.`, ''];
for (const f of fixes) md.push(`## ${f.id} ${f.title} (priority ${f.prio}, size ${f.size})`, '', `Area: ${f.area}. Evidence: ${f.steps.join(', ')}.`, '', `Wrong: ${f.wrong}`, '', `Change: ${f.fix}`, '');
md.push('## Decisions for Cyprien', '', ...decisions.map(([a, b]) => `- **${a}**: ${b}`));
writeFileSync(out + '/fixes.md', md.join('\n'));
console.log('ok', N);
