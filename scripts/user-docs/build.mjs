#!/usr/bin/env node
// User guides, one per role: Markdown sources -> one HTML page each + an index, and a PDF per guide.
//   node scripts/user-docs/build.mjs --src <dir with *.md> --img <dir with screens> --out <dir> [--pdf]
// Screens: scripts/product-screens/shoot.mjs --list scripts/user-docs/screens.json --out <img dir>
// (JPEG, one per entry). The page links images as img/<name>.jpeg; a missing image prints a warning.
// Markdown subset: front matter (title, role, lead), ## and ### headings, paragraphs, - and 1. lists,
// | tables |, ![caption](img/name.ext), **bold**, `code`.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createRequire } from 'node:module';

// Pendular favicon (docs/brand/favicons/pendular.svg).
const ICON = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='11' fill='%231d4ed8'/%3E%3Cg transform='translate(24 24) scale(.8) translate(-24 -24)' fill='none' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M13 7h22' stroke='%23a9c1f5'/%3E%3Cpath d='M24 7L13.9 28.7' stroke='%23a9c1f5' stroke-dasharray='0.1 5.5'/%3E%3Ccircle cx='12' cy='32.8' r='4.5' stroke='%23a9c1f5'/%3E%3Cpath d='M24 7l10.1 21.7' stroke='%23ffffff'/%3E%3Ccircle cx='36' cy='32.8' r='5' fill='%23ffffff'/%3E%3Ccircle cx='24' cy='7' r='3.2' fill='%23ffffff'/%3E%3C/g%3E%3C/svg%3E">`;

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const src = arg('--src'), imgDir = arg('--img'), out = arg('--out');
if (!src || !out) throw new Error('--src and --out are required');
mkdirSync(join(out, 'img'), { recursive: true });

const ORDER = ['employee', 'mobility-manager', 'setup', 'hr', 'finance', 'fleet', 'reception', 'reports', 'auditor'];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function parse(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  const meta = {};
  if (m) for (const l of m[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const body = m ? text.slice(m[0].length) : text;
  const html = []; const toc = []; const images = [];
  const blocks = body.split(/\n\s*\n/);
  for (const raw of blocks) {
    const b = raw.trim(); if (!b) continue;
    let mm;
    if ((mm = b.match(/^(#{2,3}) (.+)$/))) {
      const lvl = mm[1].length, id = slug(mm[2]);
      if (lvl === 2) toc.push({ id, title: mm[2] });
      html.push(`<h${lvl} id="${id}">${inline(mm[2])}</h${lvl}>`);
    } else if ((mm = b.match(/^!\[(.*?)\]\((.+?)\)$/))) {
      const name = basename(mm[2]).replace(/\.[a-z]+$/, '');
      images.push(name);
      html.push(`<figure><img src="img/${name}.jpeg" alt="${esc(mm[1])}"><figcaption>${inline(mm[1])}</figcaption></figure>`);
    } else if (b.startsWith('|')) {
      const rows = b.split('\n').filter((r) => !/^\|\s*-/.test(r)).map((r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
      html.push('<table><thead><tr>' + rows[0].map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.slice(1).map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
    } else if (/^(- |\d+\. )/.test(b)) {
      // A list, possibly with a lead-in line before it.
      const lines = b.split('\n');
      let items = [], ordered = /^\d+\. /.test(lines[0]);
      for (const l of lines) {
        if (/^(- |\d+\. )/.test(l)) items.push(l.replace(/^(- |\d+\. )/, ''));
        else items[items.length - 1] += ' ' + l.trim();
      }
      const tag = ordered ? 'ol' : 'ul';
      html.push(`<${tag}>` + items.map((i) => `<li>${inline(i)}</li>`).join('') + `</${tag}>`);
    } else {
      html.push(`<p>${inline(b.replace(/\n/g, ' '))}</p>`);
    }
  }
  return { meta, html: html.join('\n'), toc, images };
}

const CSS = `
:root{--ink:#111827;--muted:#4b5563;--line:#e5e7eb;--accent:#0f766e}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#fff}
main{max-width:880px;margin:0 auto;padding:40px 24px 80px}
header.doc{border-bottom:1px solid var(--line);margin-bottom:24px;padding-bottom:16px}
header.doc .kicker{font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
h1{font-size:32px;margin:6px 0 8px}h2{font-size:22px;margin:36px 0 10px;padding-top:8px;border-top:1px solid var(--line)}h3{font-size:17px;margin:22px 0 6px}
p,li{color:#1f2937}.lead{font-size:18px;color:var(--muted);margin:0}
nav.toc{background:#f9fafb;border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin:20px 0}
nav.toc b{font-size:13px;color:var(--muted)}nav.toc ol{margin:6px 0 0;padding-left:20px;columns:2}nav.toc a{color:var(--accent);text-decoration:none}
figure{margin:18px 0 22px}figure img{display:block;max-width:100%;border:1px solid var(--line);border-radius:8px}
figure img.phone{max-width:320px}figcaption{font-size:13px;color:var(--muted);margin-top:6px}
table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0}th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{background:#f9fafb}
code{background:#f3f4f6;padding:1px 4px;border-radius:4px;font-size:14px}
footer{margin-top:40px;font-size:13px;color:var(--muted);border-top:1px solid var(--line);padding-top:12px}
.guides{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:0;list-style:none}.guides li{border:1px solid var(--line);border-radius:8px;padding:12px 14px}
.guides a{font-weight:600;color:var(--accent);text-decoration:none}.guides span{display:block;color:var(--muted);font-size:14px}
@media print{main{padding:0;max-width:none}nav.toc{break-inside:avoid}h2{break-after:avoid}figure,table,tr{break-inside:avoid}a{color:inherit}}
`;
const FOOT = 'Pendular user guide. Screens from the demo company Demo SA: names, plates and figures are fictional.';

const files = readdirSync(src).filter((f) => f.endsWith('.md'));
const guides = [];
for (const f of files) {
  const id = f.replace(/\.md$/, '');
  const g = parse(readFileSync(join(src, f), 'utf8'));
  guides.push({ id, ...g });
  for (const name of g.images) {
    const p = imgDir && join(imgDir, `${name}.jpeg`);
    if (p && existsSync(p)) copyFileSync(p, join(out, 'img', `${name}.jpeg`));
    else if (!existsSync(join(out, 'img', `${name}.jpeg`))) console.warn(`${id}: missing image ${name}`);
  }
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(g.meta.title ?? id)} · Pendular</title>${ICON}<style>${CSS}</style></head><body><main>
<header class="doc"><div class="kicker">Pendular · user guide · ${esc(g.meta.role ?? '')}</div><h1>${esc(g.meta.title ?? id)}</h1><p class="lead">${inline(g.meta.lead ?? '')}</p></header>
<nav class="toc"><b>Contents</b><ol>${g.toc.map((t) => `<li><a href="#${t.id}">${esc(t.title)}</a></li>`).join('')}</ol></nav>
${g.html}
<footer><a href="index.html">All guides</a> · ${FOOT}</footer>
</main><script>for(const i of document.images)i.addEventListener('load',()=>{if(i.naturalWidth<i.naturalHeight)i.classList.add('phone')});</script></body></html>`;
  writeFileSync(join(out, `${id}.html`), page);
}
guides.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
writeFileSync(join(out, 'index.html'), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pendular user guides</title>${ICON}<style>${CSS}</style></head><body><main>
<header class="doc"><div class="kicker">Pendular</div><h1>User guides</h1><p class="lead">One guide per role. Each is also a PDF.</p></header>
<ul class="guides">${guides.map((g) => `<li><a href="${g.id}.html">${esc(g.meta.title)}</a> · <a href="pendular-${g.id}-guide.pdf">PDF</a><span>${inline(g.meta.lead ?? '')}</span></li>`).join('')}</ul>
<footer>${FOOT}</footer></main></body></html>`);
console.log('pages', guides.map((g) => g.id).join(' '));

if (process.argv.includes('--pdf')) {
  let pw;
  try { pw = await import('playwright'); } catch { pw = createRequire(import.meta.url)('playwright'); }
  const browser = await pw.chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  for (const g of guides) {
    await page.goto('file://' + join(out, `${g.id}.html`));
    await page.evaluate(async () => { await Promise.all([...document.images].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))); });
    await page.emulateMedia({ media: 'print' });
    await page.pdf({
      path: join(out, `pendular-${g.id}-guide.pdf`), format: 'A4', printBackground: true, scale: 0.8,
      margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' }, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="font:9px Inter,sans-serif;color:#6b7280;width:100%;text-align:center">Pendular · ${esc(g.meta.title)} · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
    });
    console.log('pdf', g.id);
  }
  await browser.close();
}
