import { writeFileSync } from 'node:fs';
import { meta, parts, gaps, tasks, scenarios } from './steps.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const groupsOf = (p) => p.groups ?? [{ title: null, steps: p.steps }];
const all = parts.flatMap((p) => groupsOf(p).flatMap((g) => g.steps.map((s) => ({ ...s, sc: s.sc ?? g.sc }))));
const linkify = (s) => esc(s).replace(/(http:\/\/localhost:[^\s,)]+)/g, '<code>$1</code>');

// Every task of the review must be tested by at least one step.
const stepsOf = (t) => all.filter((s) => s.tasks.includes(t)).map((s) => s.id);
const missing = tasks.filter(([id]) => !stepsOf(id).length).map(([id]) => id);
if (missing.length) throw new Error(`Tasks with no step: ${missing.join(', ')}`);
const ids = all.map((s) => s.id);
if (new Set(ids).size !== ids.length) throw new Error('Duplicate step id');

const LBL = { yes: 'Supported', part: 'Partly', wip: 'Being built', no: 'Missing' };
const taskChips = (s) => s.tasks.map((t) => `<a class="tk" href="#task-${t}">${t}</a>`).join(' ') + (s.sc ? ` <span class="sc">${s.sc}</span>` : '');

const row = (s) => `<tr id="${s.id}"><td class="sid">${s.id}<div>${taskChips(s)}</div></td><td>${linkify(s.who)}</td><td>${s.trigger ? `<span class="trg">${esc(s.trigger)}</span>` : ''}${linkify(s.act)}${s.csv ? `<pre>${esc(s.csv)}</pre>` : ''}</td><td>${esc(s.exp)}</td><td>${s.chk.length ? `<ul>${s.chk.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '<span class="mut">General checks</span>'}</td></tr>`;
const table = (steps) => `<div class="scroll"><table class="stack"><thead><tr><th>Step · tasks</th><th>Who and where</th><th>Trigger and action</th><th>Expected</th><th>Specific checks</th></tr></thead><tbody>${steps.map(row).join('')}</tbody></table></div>`;
const sections = parts.map((p) => `<section class="band" id="part-${p.id}"><h2>${esc(p.title)}</h2>${p.intro ? `<p class="lead">${esc(p.intro)}</p>` : ''}${groupsOf(p).map((g) => `${g.title ? `<h3 id="${g.sc ?? ''}">${esc(g.title)}</h3>` : ''}${table(g.steps.map((s) => ({ ...s, sc: s.sc ?? g.sc })))}`).join('')}</section>`).join('');

const coverage = `<div class="scroll"><table class="stack cov"><thead><tr><th>Task</th><th>Who</th><th>What</th><th>Review, 9 Dec</th><th>Should have changed it</th><th>Steps</th></tr></thead><tbody>${tasks.map(([id, who, what, st, by]) => `<tr id="task-${id}"><td class="sid">${id}</td><td>${esc(who)}</td><td>${esc(what)}</td><td><span class="pill s-${st}">${LBL[st]}</span></td><td class="mut">${esc(by)}</td><td>${stepsOf(id).map((x) => `<a href="#${x}">${x}</a>`).join(' ')}</td></tr>`).join('')}</tbody></table></div>`;
const scIndex = scenarios.map(([id, t]) => { const st = all.filter((s) => s.sc === id).map((s) => s.id); return `<li><a href="#${st[0]}"><b>${id}</b> ${esc(t)}</a> <span class="mut">${st.join(', ')}</span></li>`; }).join('');

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.title)}</title>
<meta name="claude:search" content="A usability test script for a parking management demo that starts from real triggers (a phone call, an e-mail, a payroll date) and checks each of 39 daily tasks of desk, managers, HR, admin, employees and reception, with expected results, timing and a coverage table.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE: a test protocol, calm and exact, for an agent and for Cyprien commenting.
   IDEA: a QA run sheet that starts from what the person receives (a call, an e-mail, a date).
   PICTURE: the coverage table: 39 tasks, their status in the review, the steps that test them.
   COLOUR and TYPE: PathWorks Tech: white, ink, one blue #1D4ED8 for ids and links; status pills; Inter.
   LAYOUT: what is judged, coverage, scenarios, then parts as full-width tables, gaps, hand-over. */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0f1420);--ink:light-dark(#0f172a,#e6eaf2);--mut:light-dark(#5b6476,#9aa4b8);--line:light-dark(#e3e7ee,#283044);--alt:light-dark(#f5f7fb,#161d2c);--blue:light-dark(#1D4ED8,#7aa2ff);--tint:light-dark(#e8efff,#1b2950);--ok:light-dark(#15803d,#4ade80);--part:light-dark(#b45309,#f5b14c);--no:light-dark(#b91c1c,#f87171);--wip:light-dark(#6d28d9,#c4b5fd)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
.band{padding:clamp(24px,3.5vw,48px) max(5vw,16px);max-width:1440px;margin:0 auto}
h1{font-size:clamp(30px,4.2vw,44px);line-height:1.08;margin:0 0 12px;text-wrap:balance;letter-spacing:-.01em}
h2{font-size:26px;line-height:1.15;margin:0 0 8px}h3{font-size:18px;margin:28px 0 8px}
p{max-width:72ch}.lead{color:var(--mut)}.mut{color:var(--mut)}
a{color:var(--blue)}code{font:13px/1.4 ui-monospace,Menlo,monospace;overflow-wrap:anywhere;color:var(--blue)}
pre{background:var(--alt);padding:10px;border-radius:6px;font-size:12px;overflow-x:auto;white-space:pre}
.trg{display:block;font-style:italic;margin-bottom:6px;padding-left:10px;border-left:3px solid var(--blue)}
.scroll{overflow-x:auto}
nav.toc{display:flex;flex-wrap:wrap;gap:8px 18px;padding:12px max(5vw,16px);border-block:1px solid var(--line);font-size:14px}
@media(min-width:900px){nav.toc{position:sticky;top:0;background:var(--bg);z-index:2}}
html{scroll-padding-top:72px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:20px 0}
.kpis div{padding:14px 16px;border-inline-end:1px solid var(--line)}.kpis div:last-child{border:0}.kpis b{display:block;font-size:26px;color:var(--blue)}.kpis span{font-size:13px;color:var(--mut)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:20px}
.card{border:1px solid var(--line);border-radius:10px;padding:18px 20px}.card h3{margin-top:0}
table{border-collapse:collapse;width:100%;font-size:14px;margin:6px 0 10px}
th{text-align:left;font-weight:600;color:var(--mut);border-bottom:1px solid var(--line);padding:8px 10px;white-space:nowrap}
td{border-bottom:1px solid var(--line);padding:10px;vertical-align:top}
td ul{margin:0;padding-left:16px}td li{margin-bottom:4px}
.sid{font-weight:700;color:var(--blue);white-space:nowrap}
.tk{display:inline-block;font-size:11px;font-weight:600;padding:1px 6px;border-radius:9px;background:var(--tint);text-decoration:none;margin-top:4px}
.sc{display:inline-block;font-size:11px;color:var(--mut);margin-top:4px}
.pill{font-size:12px;font-weight:600;padding:2px 8px;border-radius:10px;white-space:nowrap;border:1px solid}
.s-yes{color:var(--ok)}.s-part{color:var(--part)}.s-wip{color:var(--wip)}.s-no{color:var(--no)}
tbody tr:target{background:var(--tint)}
ul.sc3{columns:2 320px;padding-left:18px}ul.sc3 li{break-inside:avoid;margin-bottom:6px}
.gaps td:first-child{font-weight:600;width:22%}
@media(max-width:600px){table{font-size:13px}.stack thead{display:none}.stack tr{display:grid;padding-block:10px}.stack td{display:flow-root;border:0;padding:3px 0;padding-inline-start:8em;text-align:start}.stack td::before{content:attr(data-l);float:inline-start;width:7.5em;margin-inline-start:-8em;white-space:normal;color:var(--mut)}.stack td:empty{display:none}}
</style><script>new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document,{childList:true,subtree:true})</script></head><body>
<header class="band">
<h1>Pendular usability run 3: ${all.length} steps that start from a call, an e-mail or a date</h1>
<p class="lead">Runs 1 and 2 walked the screens feature by feature. Run 3 hands the tester what the real person receives and checks each of the 39 daily tasks of the <a href="${meta.review}">daily tasks review</a> against ${esc(meta.basis)}. It also covers onboarding, slots, carpool, closures, leavers and joiners. Written 10 Dec 2026 from the code; no app code was changed.</p>
<div class="kpis"><div><b>${all.length}</b><span>steps</span></div><div><b>${tasks.length}</b><span>daily tasks, each tested</span></div><div><b>${scenarios.length}</b><span>trigger scenarios</span></div><div><b>${parts.length}</b><span>parts</span></div><div><b>3</b><span>resets</span></div></div>
</header>
<nav class="toc scroll"><a href="#how">How to judge</a><a href="#coverage">39 tasks</a><a href="#scen">Scenarios</a>${parts.map((p) => `<a href="#part-${p.id}">${p.id}</a>`).join('')}<a href="#gaps">Expected gaps</a><a href="#report">Report format</a><a href="#handover">Hand-over</a></nav>
<section class="band" id="how"><h2>How to judge</h2>
<div class="grid2">
<div class="card"><h3>Four checks per step</h3>
<p><b>F · Found in under 30 s:</b> from the neutral start screen (desk Inbox, employee Home), with no URL, the right person or item is on screen within 30 seconds. Write the seconds.<br><b>A · All facts in one place:</b> everything needed to answer or decide is on that screen, without another tool or tab.<br><b>M · Action matches the step:</b> the button does what this decision needs and says so before you press it.<br><b>E · Employee side shows it:</b> the person sees the result in their app (card, news, e-mail in the outbox). <code>na</code> when nothing should change for them.</p>
<p>Score each <code>ok</code>, <code>issue</code> or <code>na</code>; the step <code>pass</code>, <code>partial</code>, <code>fail</code> or <code>blocked</code>. Also write <code>seconds</code> (to find) and <code>clicks</code> (to finish).</p></div>
<div class="card"><h3>Triggers and screenshots</h3>
<p>Steps with a quoted trigger start from it: read it, start the stopwatch on the neutral screen, and find your way. Use the URL in the step only after 30 s, and score F <code>issue</code>.</p>
<p>Shots in <code>docs/usability/run-3/shots/</code>: <code>&lt;step&gt;_1_arrive.png</code>, <code>_2_before.png</code> (just before any send or save), <code>_3_after.png</code>, extras <code>_4_slug.png</code>. Desk 1440×900, employee 390×844, full page.</p></div>
<div class="card"><h3>Order and state</h3>
<p>S, D, X, E, M, L in order on one state (each builds on the last: D-10 releases Ines's days that E-12 reads). H resets and moves the clock to 17 Dec. O wipes the company and resets. Q last. A blocked step: take <code>_1</code>, note why, go on.</p></div>
<div class="card"><h3>Personas</h3>
<p>Desk: Claire Dubois (desk-mobility), Martin Steiner (desk-hr), Paola Rossi (desk-finance), Nadia Keller (desk-reception). Employees: Ines Bovet E-0001 (holds 105, VD 482 117, released today), Léa Favre E-0002, Marco Bianchi E-0003, Camille Rochat E-0004 (no permit, early shift), Sofia Martins E-0005 (carpool driver), Léo Barbey E-0006, Nina Keller E-0007, Anne Sauthier E-0010 (PT subsidy, medical story), Hugo Rey E-0014, Daniel Morel E-0019.</p></div>
</div></section>
<section class="band" id="coverage"><h2>The 39 daily tasks and the steps that test them</h2>
<p class="lead">Status is the review's reading on 9 Dec, before P1 to P9. The run gives each task a new verdict (step Q-04).</p>${coverage}</section>
<section class="band" id="scen"><h2>Trigger scenarios R3-01 to R3-13</h2><ul class="sc3">${scIndex}</ul></section>
${sections}
<section class="band" id="gaps"><h2>Expected gaps</h2>
<p class="lead">Known before the run. Score the step, but these are not new findings.</p>
<div class="scroll"><table class="stack gaps"><thead><tr><th>Gap</th><th>What</th><th>Status</th></tr></thead><tbody>
${gaps.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}
</tbody></table></div></section>
<section class="band" id="report"><h2>Report format</h2>
<p>One entry per step, in order; notes say what was seen, not what to build. <code>taskVerdicts</code> has one entry per task (Q-04). <code>vsRun2</code> only where run 2 tested the same thing (else <code>new</code>).</p>
<pre>{
  "run": "run-3", "commit": "&lt;parking/main sha&gt;", "dataSource": "recorded", "startedAt": "2026-12-10T…+01:00",
  "steps": [
    { "id": "D-01", "tasks": ["D1"], "scenario": "R3-01", "result": "pass", "F": "ok", "A": "na", "M": "na", "E": "na",
      "seconds": 12, "clicks": 3, "note": "Typed 'rochat' in the header search; e-mail and plate also found her; R-01026 did not.",
      "shots": ["D-01_1_arrive.png", "D-01_3_after.png"], "vsRun2": "new" }
  ],
  "taskVerdicts": { "D1": { "verdict": "yes", "steps": ["D-01", "D-02"], "note": "…" } },
  "top5": ["…"]
}</pre></section>
<section class="band" id="handover"><h2>Hand-over to the local session</h2>
<p>Run on Cyprien's WSL, <code>/home/cyprien/code/pendular-next</code>, after P9 is merged into <code>parking/main</code>. Script source: <code>docs/usability/</code> on branch <code>claude/project-thread-mgok2a</code> (<code>scenario.md</code> is the same script as text). Commit results on a new branch <code>claude/usability-run-3</code> from <code>parking/main</code>: <code>docs/usability/run-3/shots/*.png</code> and <code>docs/usability/run-3/results.json</code>. Push, give the branch name.</p></section>
<footer class="band mut" style="font-size:13px">Sources: <code>slvlirnoff/pendular-next</code> <code>parking/main</code> (routes <code>packages/parking/src/contract/routes.ts</code>, seed <code>data/demo/seed.json</code>, <code>employment.json</code>, <code>company.json</code>); daily tasks review and screen mockups; run 2 results on ${esc(meta.run2)}. Personas and ids are the demo's seed data.</footer>
</body></html>`;
writeFileSync(process.argv[2] + '/index.html', html);

// Markdown copy for the executing session.
const md = [`# ${meta.title} (${all.length} steps)`, '', `Basis: ${meta.basis}. Review: ${meta.review}`, '',
  'Checks on every step: F found in under 30 s from the neutral screen (desk Inbox, employee Home) with no URL; A all facts in one place; M action matches the step; E employee side shows it. Score ok/issue/na; step pass/partial/fail/blocked; write seconds and clicks.',
  'Trigger steps: read the trigger, start the stopwatch, find your way; the URL only after 30 s (F = issue).',
  'Screenshots in docs/usability/run-3/shots/: <step>_1_arrive.png, <step>_2_before.png (just before any send/save), <step>_3_after.png, extras <step>_4_slug.png. Desk 1440x900, employee 390x844, full page.',
  'Order: S, D, X, E, M, L on one state; H resets and moves the clock; O wipes and resets; Q last. Times shown Europe/Zurich.', '',
  '## Task coverage', '', ...tasks.map(([id, who, what, st, by]) => `- ${id} (${who}) ${what}: review ${LBL[st]}${by ? `, changed by ${by}` : ''}. Steps ${stepsOf(id).join(', ')}`), ''];
for (const p of parts) {
  md.push(`## ${p.title}`, p.intro ?? '', '');
  for (const g of groupsOf(p)) {
    if (g.title) md.push(`### ${g.title}`, '');
    for (const s of g.steps) {
      md.push(`- **${s.id}** [${s.tasks.join(', ') || 'setup'}${(s.sc ?? g.sc) ? ` · ${s.sc ?? g.sc}` : ''}] · ${s.who}`);
      if (s.trigger) md.push(`  - Trigger: ${s.trigger}`);
      md.push(`  - Do: ${s.act}`, `  - Expect: ${s.exp}`, ...s.chk.map((c) => `  - Check: ${c}`));
      if (s.csv) md.push('  - CSV:', '```', s.csv, '```');
    }
    md.push('');
  }
}
md.push('## Expected gaps', '', ...gaps.map(([a, b, c]) => `- **${a}**: ${b} (${c})`), '', '## results.json', '',
  '{ "run":"run-3","commit","dataSource","startedAt","steps":[{"id","tasks":[],"scenario","result","F","A","M","E","seconds","clicks","note","shots":[],"vsRun2":"better|same|worse|new"}],"taskVerdicts":{"D1":{"verdict":"yes|part|no","steps":[],"note"}},"top5":[] }', '',
  'Commit docs/usability/run-3/{shots,results.json} on a new branch claude/usability-run-3 from parking/main, push, give the branch name.');
writeFileSync(process.argv[2] + '/scenario.md', md.join('\n'));
console.log(`${all.length} steps, ${tasks.length} tasks covered`);
