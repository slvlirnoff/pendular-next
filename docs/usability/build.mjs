import { writeFileSync } from 'node:fs';
import { meta, parts, gaps } from './steps.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const groupsOf = (p) => p.groups ?? [{ title: null, steps: p.steps }];
const all = parts.flatMap((p) => groupsOf(p).flatMap((g) => g.steps));
const linkify = (s) => esc(s).replace(/(http:\/\/localhost:[^\s,)]+)/g, '<code>$1</code>');

const row = (s) => `<tr id="${s.id}"><td class="sid">${s.id}</td><td>${linkify(s.who)}</td><td>${linkify(s.act)}${s.csv ? `<pre>${esc(s.csv)}</pre>` : ''}</td><td>${esc(s.exp)}</td><td>${s.chk.length ? `<ul>${s.chk.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '<span class="mut">General checks</span>'}</td><td class="shot"><code>${s.id}_1_arrive</code><code>${s.id}_2_before</code><code>${s.id}_3_after</code></td></tr>`;

const table = (steps) => `<div class="scroll"><table class="stack"><thead><tr><th>Step</th><th>Persona and URL</th><th>Action</th><th>Expected</th><th>Critical checks</th><th>Screenshots</th></tr></thead><tbody>${steps.map(row).join('')}</tbody></table></div>`;

const sections = parts.map((p) => `<section class="band" id="part-${p.id}"><h2>${esc(p.title)}</h2>${p.intro ? `<p class="lead">${esc(p.intro)}</p>` : ''}${groupsOf(p).map((g) => `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}${g.intro ? `<p>${esc(g.intro)}</p>` : ''}${table(g.steps)}`).join('')}</section>`).join('');

const flow = [
  ['Ask', 'A1–A11 employee forms'],
  ['Wait', 'round 15:00, yearly round, desk check'],
  ['Decide', 'A2 grant, refuse, waitlist, ask'],
  ['Read', 'Requests, Home, calendar'],
  ['Appeal', 'A1-07, seeded Camille'],
  ['Review', 'A1-08, A3, B2'],
];

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.title)}</title>
<meta name="claude:search" content="A step-by-step usability test script for a parking management demo: every employee request type end to end and every desk action, with expected results, critical checks and a screenshot naming scheme. Laid out like a test protocol with numbered step tables and a list of known gaps.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE: a test protocol, calm and exact, for an agent and for Cyprien commenting.
   IDEA: a QA run sheet: numbered steps, each with its expected result and its checks.
   PICTURE: the request lifecycle as a strip, the parts that cover each stage under it.
   COLOUR and TYPE: PathWorks Tech: white, ink, one blue #1D4ED8 for ids and links; Inter.
   LAYOUT: lifecycle and rules first, then parts as full-width tables, then gaps and the report format. */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0f1420);--ink:light-dark(#0f172a,#e6eaf2);--mut:light-dark(#5b6476,#9aa4b8);--line:light-dark(#e3e7ee,#283044);--alt:light-dark(#f5f7fb,#161d2c);--blue:light-dark(#1D4ED8,#7aa2ff);--tint:light-dark(#e8efff,#1b2950);--warn:light-dark(#b45309,#f5b14c)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
.band{padding:clamp(24px,3.5vw,48px) max(5vw,16px);max-width:1440px;margin:0 auto}
h1{font-size:clamp(32px,4.4vw,46px);line-height:1.05;margin:0 0 12px;text-wrap:balance;letter-spacing:-.01em}
h2{font-size:26px;line-height:1.15;margin:0 0 8px}h3{font-size:18px;margin:28px 0 8px}
p{max-width:70ch}.lead{color:var(--mut)}.mut{color:var(--mut)}
a{color:var(--blue)}code{font:13px/1.4 ui-monospace,Menlo,monospace;overflow-wrap:anywhere;color:var(--blue)}
pre{background:var(--alt);padding:8px;border-radius:6px;font-size:12px;overflow-x:auto;white-space:pre}
.scroll{overflow-x:auto}
nav.toc{display:flex;flex-wrap:wrap;gap:8px 18px;padding:12px max(5vw,16px);border-block:1px solid var(--line);font-size:14px}
@media(min-width:900px){nav.toc{position:sticky;top:0;background:var(--bg);z-index:2}}
html{scroll-padding-top:72px}
.flow{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:0;margin:24px 0 8px;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.flow div{padding:16px 14px;border-inline-end:1px solid var(--line);position:relative}
.flow div:last-child{border:0}.flow b{display:block;font-size:20px;color:var(--blue)}.flow span{font-size:13px;color:var(--mut)}
.flow div:nth-child(5),.flow div:nth-child(6){background:var(--tint)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:20px}
.card{border:1px solid var(--line);border-radius:10px;padding:18px 20px}
.card h3{margin-top:0}
table{border-collapse:collapse;width:100%;font-size:14px;margin:6px 0 10px}
th{text-align:left;font-weight:600;color:var(--mut);border-bottom:1px solid var(--line);padding:8px 10px;white-space:nowrap}
td{border-bottom:1px solid var(--line);padding:10px;vertical-align:top}
td ul{margin:0;padding-left:16px}td li{margin-bottom:4px}
.sid{font-weight:700;color:var(--blue);white-space:nowrap}
.shot code{display:block;font-size:11px;color:var(--mut);white-space:nowrap}
tbody tr:target{background:var(--tint)}
.gaps td:first-child{font-weight:600;width:22%}
.gaps td:last-child{width:28%}
@media(max-width:600px){.flow{grid-template-columns:repeat(2,minmax(0,1fr))}.flow div{border-bottom:1px solid var(--line)}
table{font-size:13px}.stack thead{display:none}.stack tr{display:grid;padding-block:10px}.stack td{display:flow-root;border:0;padding:3px 0;padding-inline-start:8em;text-align:start}.stack td::before{content:attr(data-l);float:inline-start;width:7.5em;margin-inline-start:-8em;white-space:normal;color:var(--mut)}.stack td:empty{display:none}.shot code{white-space:normal}}
</style><script>new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document,{childList:true,subtree:true})</script></head><body>
<header class="band">
<h1>Pendular usability scenarios, run 2: ${all.length} steps through every request and every desk action</h1>
<p class="lead">Test script for the local session on Cyprien’s WSL to run in a browser against ${esc(meta.basis)}. It walks each request type from the employee’s form to the desk’s decision and the appeal, then every desk screen. Step ids match run 1 where the step is the same, so results can be compared with the <a href="${meta.run1}">run 1 results</a>; each step says what the fixes should now make true. Written 9 Dec 2026 from the code and the PRs; no code was changed.</p>
<div class="flow">${flow.map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('')}</div>
<p class="mut" style="font-size:13px">Request lifecycle covered by part A; the shaded stages are where Cyprien found the desk unclear.</p>
</header>
<nav class="toc scroll"><a href="#how">How to run</a><a href="#part-S">Setup</a><a href="#part-A">A · requests end to end</a><a href="#part-B">B · desk actions</a><a href="#part-C">C · across apps</a><a href="#gaps">Still open</a><a href="#report">Report format</a></nav>
<section class="band" id="how"><h2>How to run and what to judge</h2>
<div class="grid2">
<div class="card"><h3>The four critical checks, on every step</h3>
<p><b>D · Data:</b> is everything needed for this task on the screen, without opening another tool?<br><b>F · Findable:</b> is the action where a first-time user looks for it?<br><b>I · Intuitive:</b> do the words, order and outcome make sense to that persona?<br><b>B · Button matches the step:</b> does the main button do what this step needs, and say what it will do?</p>
<p>Score each D, F, I, B as <code>ok</code>, <code>issue</code> or <code>na</code>, and the step as <code>pass</code>, <code>partial</code>, <code>fail</code> or <code>blocked</code>. The checks listed on a step are the specific doubts; always score the four anyway.</p></div>
<div class="card"><h3>Screenshots, for every step</h3>
<p>Save at 1440×900 for the desk and 390×844 for the employee app, full page, PNG, in <code>~/pendular-usability/run-2/shots/</code>:</p>
<p><code>&lt;step&gt;_1_arrive.png</code> the screen as it opens<br><code>&lt;step&gt;_2_before.png</code> just before any click that sends or saves (form filled, confirmation visible)<br><code>&lt;step&gt;_3_after.png</code> the result, message or error<br>extra frames: <code>&lt;step&gt;_4_…</code>, <code>_5_…</code> with a short slug, e.g. <code>A7-02_4_leo-offers.png</code></p>
<p>A read-only step still takes <code>_1</code>; skip <code>_2</code> when nothing is sent. Never reuse a name: a re-run gets <code>run-3</code>.</p></div>
<div class="card"><h3>Order and state</h3>
<p>Run S, then A in order (A steps build on each other: A4 moves the clock, A6 reuses it). Reset the demo before B and before C. If a step is blocked, note why, take <code>_1</code>, and go on to the next step that does not depend on it.</p></div>
<div class="card"><h3>Hand back</h3>
<p>Write <code>results.json</code> beside the shots folder (format at the end), and a short list of the five worst findings. The shots and results are then put on a report page next to each step, expected result and checks, where Cyprien comments.</p></div>
</div></section>
${sections}
<section class="band" id="gaps"><h2>Still open after these PRs</h2>
<p class="lead">Work the fix PRs did not cover or left for wave C. The run should not score these as new findings; note only if they block a step.</p>
<div class="scroll"><table class="stack gaps"><thead><tr><th>Open item</th><th>Where it stands</th><th>Planned in</th></tr></thead><tbody>
${gaps.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}
</tbody></table></div></section>
<section class="band" id="report"><h2>Report format</h2>
<p>One entry per step, in step order. Notes say what was seen, not what should be built. <code>vsRun1</code> is <code>better</code>, <code>same</code>, <code>worse</code> or <code>new</code>. Commit to <code>docs/usability/run-2/{shots,results.json}</code> on its own branch.</p>
<pre>{
  "run": "run-2", "commit": "&lt;parking/main sha&gt;", "dataSource": "recorded", "startedAt": "2026-12-09T15:10:00+01:00",
  "steps": [
    { "id": "A7-02", "result": "fail", "D": "issue", "F": "issue", "I": "na", "B": "na",
      "note": "Léo sees no invitation on Home, Offers or Requests. Looked first in Requests.",
      "shots": ["A7-02_1_arrive.png", "A7-02_4_leo-offers.png", "A7-02_5_leo-requests.png"],
      "vsRun1": "better" }
  ],
  "top5": ["…"]
}</pre></section>
<footer class="band mut" style="font-size:13px">Sources: <code>slvlirnoff/pendular-next</code> branch <code>parking/main</code>; contract <code>packages/parking/src/contract/README.md</code>; seed <code>data/demo/seed.json</code>. Personas and request ids are the demo’s seed data.</footer>
</body></html>`;
writeFileSync(process.argv[2] + '/index.html', html);

// Markdown copy for the executing session.
const md = [`# ${meta.title} (${all.length} steps)`, '', `Basis: ${meta.basis}. Run 1 results: ${meta.run1}`, '', 'Checks on every step: D data shown, F findable, I intuitive, B button matches the step. Score ok/issue/na; step pass/partial/fail/blocked.', 'Screenshots in ~/pendular-usability/run-2/shots/: <step>_1_arrive.png, <step>_2_before.png (just before any send/save), <step>_3_after.png, extras <step>_4_slug.png. Desk 1440x900, employee 390x844, full page.', 'Order: S, then A in order; reset before B and before C. Times: stored UTC, shown Europe/Zurich (UTC+1).', ''];
for (const p of parts) {
  md.push(`## ${p.title}`, p.intro ?? '', '');
  for (const g of groupsOf(p)) {
    if (g.title) md.push(`### ${g.title}`, g.intro ?? '', '');
    for (const s of g.steps) {
      md.push(`- **${s.id}** · ${s.who}`, `  - Do: ${s.act}`, `  - Expect: ${s.exp}`, ...s.chk.map((c) => `  - Check: ${c}`));
      if (s.csv) md.push('  - CSV:', '```', s.csv, '```');
    }
    md.push('');
  }
}
md.push('## Still open after these PRs', '', ...gaps.map(([a, b, c]) => `- **${a}**: ${b} (${c})`), '', '## results.json', '', '{ "run":"run-2","commit","dataSource","startedAt","steps":[{"id","result","D","F","I","B","note","shots":[],"vsRun1":"better|same|worse|new"}],"top5":[] }', '', 'Commit to docs/usability/run-2/{shots,results.json} on your own branch (e.g. claude/usability-run-2).');
writeFileSync(process.argv[2] + '/scenario.md', md.join('\n'));
console.log(all.length);
