import { readFileSync, writeFileSync } from 'node:fs';
import { parts } from '../usab/steps.mjs';

const [resultsPath, out] = process.argv.slice(2);
const R = JSON.parse(readFileSync(resultsPath, 'utf8'));
const byId = Object.fromEntries(R.steps.map((s) => [s.id, s]));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const groupsOf = (p) => p.groups ?? [{ title: null, steps: p.steps }];
const count = (k) => R.steps.filter((s) => s.result === k).length;
const N = R.steps.length;
const RES = ['fail', 'blocked', 'partial', 'pass'];
const label = { pass: 'Pass', partial: 'Partial', fail: 'Fail', blocked: 'Blocked' };
const chk = { D: 'Data', F: 'Findable', I: 'Intuitive', B: 'Button' };
const shotLabel = (f) => f.replace(/\.png$/, '').split('_').slice(1).join(' · ').replace(/-/g, ' ');

const card = (s) => {
  const r = byId[s.id] ?? { result: 'blocked', note: 'Not run', shots: [] };
  return `<article class="step r-${r.result}" id="${s.id}" data-r="${r.result}">
<header><a class="sid" href="#${s.id}">${s.id}</a><span class="badge b-${r.result}">${label[r.result]}</span>${Object.keys(chk).map((k) => `<span class="c c-${r[k] ?? 'na'}" title="${chk[k]}: ${esc(r[k] ?? 'na')}">${k}</span>`).join('')}</header>
<div class="body"><dl>
<dt>Who</dt><dd>${esc(s.who)}</dd><dt>Action</dt><dd>${esc(s.act)}</dd><dt>Expected</dt><dd>${esc(s.exp)}</dd>
${s.chk.length ? `<dt>Checks</dt><dd><ul>${s.chk.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></dd>` : ''}
</dl><div class="seen"><h4>What the run saw</h4><p>${esc(r.note)}</p>${r.T ? `<p class="t">Time: ${esc(r.T)}</p>` : ''}</div></div>
${r.shots.length ? `<div class="shots">${r.shots.map((f) => { const w = f.replace(/\.png$/, '.webp'); return `<figure><button type="button" class="zoom" data-src="shots/${w}" data-cap="${esc(f)}"><img loading="lazy" src="shots/${w}" alt="${esc(s.id + ' ' + shotLabel(f))}"></button><figcaption>${esc(shotLabel(f))}</figcaption></figure>`; }).join('')}</div>` : '<p class="noshot">No screenshot for this step.</p>'}
</article>`;
};

const sections = parts.map((p) => `<section class="band part" id="part-${p.id}"><h2>${esc(p.title)}</h2>${groupsOf(p).map((g) => `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}${g.steps.map(card).join('')}`).join('')}</section>`).join('');

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pendular usability run 1</title>
<meta name="claude:search" content="Results of a browser usability run of a parking management demo: each of 90 test steps with its expected result, checks, what the tester saw, scores and screenshots, for review and comments. Laid out like a QA run report with a result filter and a screenshot viewer.">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE: a QA run report, plain and factual, made to be commented on.
   IDEA: the test protocol with the evidence pinned under each step.
   PICTURE: the result bar (pass, partial, fail, blocked) and the screenshot strips.
   COLOUR and TYPE: PathWorks Tech: white, ink, blue #1D4ED8; red, amber, green for results only. Inter.
   LAYOUT: summary and top five first, filter, then one card per step with its screenshots. */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0f1420);--ink:light-dark(#0f172a,#e6eaf2);--mut:light-dark(#5b6476,#9aa4b8);--line:light-dark(#e3e7ee,#283044);--alt:light-dark(#f5f7fb,#161d2c);--blue:light-dark(#1D4ED8,#7aa2ff);--pass:light-dark(#15803d,#4ade80);--part:light-dark(#b45309,#f5b14c);--fail:light-dark(#b91c1c,#f87171);--blk:light-dark(#475569,#94a3b8)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
.band{padding:clamp(22px,3.5vw,44px) max(5vw,16px);max-width:1440px;margin:0 auto}
h1{font-size:clamp(30px,4.2vw,44px);line-height:1.05;margin:0 0 12px;text-wrap:balance}
h2{font-size:26px;margin:0 0 4px}h3{font-size:18px;margin:30px 0 10px}h4{margin:0 0 4px;font-size:14px}
p{max-width:75ch}.mut{color:var(--mut)}code{font:13px ui-monospace,Menlo,monospace;color:var(--blue)}
.bar{display:flex;height:44px;border-radius:8px;overflow:hidden;margin:18px 0 8px}
.bar div{display:flex;align-items:center;padding:0 10px;color:#fff;font-weight:600;font-size:14px;white-space:nowrap}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:14px}
.top{counter-reset:t;padding:0;list-style:none;display:grid;gap:10px;max-width:none}
.top li{counter-increment:t;border:1px solid var(--line);border-radius:10px;padding:12px 14px 12px 48px;position:relative}
.top li::before{content:counter(t);position:absolute;left:14px;top:10px;font-weight:700;font-size:20px;color:var(--fail)}
.filters{display:flex;flex-wrap:wrap;gap:8px;padding:10px max(5vw,16px);border-block:1px solid var(--line);background:var(--bg)}
@media(min-width:900px){.filters{position:sticky;top:0;z-index:3}}
.filters button{font:inherit;font-size:14px;min-height:40px;padding:0 14px;border-radius:20px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.filters button[aria-pressed=true]{background:var(--blue);border-color:var(--blue);color:#fff}
.filters a{align-self:center;font-size:14px;color:var(--blue)}
button:focus-visible,a:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.step{border:1px solid var(--line);border-left:4px solid var(--blk);border-radius:10px;margin:0 0 16px;padding:14px 16px;scroll-margin-top:70px}
.r-pass{border-left-color:var(--pass)}.r-partial{border-left-color:var(--part)}.r-fail{border-left-color:var(--fail)}
.step header{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px}
.sid{font-weight:700;font-size:18px;color:var(--blue);text-decoration:none;margin-right:6px}
.badge{font-size:13px;font-weight:600;padding:2px 10px;border-radius:12px;color:#fff}
.b-pass{background:var(--pass)}.b-partial{background:var(--part)}.b-fail{background:var(--fail)}.b-blocked{background:var(--blk)}
.c{font-size:12px;font-weight:700;width:24px;height:24px;display:inline-grid;place-items:center;border-radius:6px;border:1px solid var(--line);color:var(--mut)}
.c-ok{color:var(--pass);border-color:currentColor}.c-issue{color:#fff;background:var(--fail);border-color:var(--fail)}
.body{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:18px}
@media(max-width:820px){.body{grid-template-columns:minmax(0,1fr)}}
dl{margin:0;display:grid;grid-template-columns:76px minmax(0,1fr);gap:4px 10px;font-size:14px}
dt{color:var(--mut)}dd{margin:0}dd ul{margin:0;padding-left:16px}
.seen{background:var(--alt);border-radius:8px;padding:10px 12px;font-size:14px}.seen p{margin:0 0 6px}.t{color:var(--mut)}
.shots{display:flex;gap:10px;overflow-x:auto;padding:12px 0 4px;scroll-snap-type:x proximity}
figure{margin:0;flex:none;scroll-snap-align:start}
figure button{display:block;padding:0;border:1px solid var(--line);border-radius:6px;background:var(--alt);cursor:zoom-in;height:220px;overflow:hidden}
figure img{display:block;height:220px;width:auto;max-width:none}
figcaption{font-size:13px;color:var(--mut);margin-top:4px;max-width:260px}
.noshot{font-size:13px;color:var(--mut);margin:8px 0 0}
dialog{max-width:96vw;max-height:94vh;padding:0;border:0;border-radius:8px;background:var(--bg)}
dialog::backdrop{background:rgb(0 0 0 / .7)}
dialog img{display:block;max-width:96vw;max-height:86vh;width:auto;height:auto}
dialog .dh{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:6px 10px;font-size:14px}
dialog .dh button{font:inherit;min-height:40px;padding:0 12px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.hide{display:none}
</style></head><body>
<header class="band">
<h1>Usability run 1: ${count('fail')} of ${N} steps failed, ${count('partial')} only partly worked</h1>
<p class="mut">Script: <a href="https://claude.ai/artifact/3BhL2NyPqmZgMH9SbL8J2S">Pendular usability scenarios</a>. Run by ${esc(R.tester)}, ${esc(R.startedAt.slice(11, 16))} to ${esc(R.finishedAt.slice(11, 16))} on 9 Dec, commit ${esc(R.commit)}, data ${esc(R.dataSource)}. Each card shows the step, what the run saw, its scores on Data, Findable, Intuitive and Button, and the screenshots: click one to enlarge. Comment on any step or screenshot.</p>
<div class="bar" role="img" aria-label="${RES.map((k) => `${count(k)} ${k}`).join(', ')}">${RES.map((k) => `<div style="width:${(count(k) / N) * 100}%;background:var(--${{ pass: 'pass', partial: 'part', fail: 'fail', blocked: 'blk' }[k]})">${count(k)}</div>`).join('')}</div>
<div class="legend">${RES.map((k) => `<span><b>${count(k)}</b> ${label[k].toLowerCase()}</span>`).join('')}<span class="mut">${R.steps.reduce((a, s) => a + s.shots.length, 0)} screenshots</span></div>
</header>
<section class="band" style="padding-top:0"><h2>The five worst findings</h2><ol class="top">${R.top5.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
<h3>How the run deviated from the script</h3><ul>${R.resets.map((x) => `<li>Reset ${esc(x)}</li>`).join('')}<li>A1 was redone with E-0032 Mélanie: Sara (E-0009) shows “Eligible” but is refused at 0.7 km; her screenshots are kept as extras.</li><li>A5 and A6 ran with the demo clock at 10 Dec.</li></ul></section>
<nav class="filters" aria-label="Filter steps"><button type="button" data-f="all" aria-pressed="true">All ${N}</button>${RES.map((k) => `<button type="button" data-f="${k}" aria-pressed="false">${label[k]} ${count(k)}</button>`).join('')}<a href="#part-S">Setup</a><a href="#part-A">A</a><a href="#part-B">B</a><a href="#part-C">C</a></nav>
${sections}
<dialog id="dlg"><div class="dh"><span id="cap"></span><button type="button" id="close">Close</button></div><img id="big" alt=""></dialog>
<script>{
const dlg=document.getElementById('dlg'),big=document.getElementById('big'),cap=document.getElementById('cap');
document.addEventListener('click',e=>{const b=e.target.closest('.zoom');if(b){big.src=b.dataset.src;big.alt=b.dataset.cap;cap.textContent=b.dataset.cap;dlg.showModal();}});
document.getElementById('close').addEventListener('click',()=>dlg.close());
dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
const fb=[...document.querySelectorAll('.filters button')];
fb.forEach(b=>b.addEventListener('click',()=>{fb.forEach(x=>x.setAttribute('aria-pressed',String(x===b)));const f=b.dataset.f;
document.querySelectorAll('.step').forEach(s=>s.classList.toggle('hide',f!=='all'&&s.dataset.r!==f));
document.querySelectorAll('.part h3').forEach(h=>{let n=h.nextElementSibling,any=false;while(n&&n.classList.contains('step')){if(!n.classList.contains('hide'))any=true;n=n.nextElementSibling;}h.classList.toggle('hide',!any);});}));
}</script>
</body></html>`;
writeFileSync(out, html);
