/**
 * Plain text of a PDF for the actors' text-only browser (headless Chromium shows PDFs blank).
 * Small on purpose: text operators (Tj, TJ, ', ") in content streams, Flate streams inflated,
 * literal and hex strings, a new line on each text move. Fits the tool's own PDFs (Helvetica,
 * WinAnsi) and most simple scans' text layers; a PDF with no text layer gives an empty string.
 */
import { inflateSync } from 'node:zlib';

export function pdfText(bytes) {
  const buf = Buffer.from(bytes);
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  const src = buf.toString('latin1');
  const streams = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    const end = src.indexOf('endstream', start);
    if (end < 0) break;
    let data = buf.subarray(start, end);
    if (/FlateDecode/.test(m[1])) {
      try {
        data = inflateSync(data);
      } catch {
        continue;
      }
    } else if (/Filter/.test(m[1])) continue;
    streams.push(data.toString('latin1'));
    re.lastIndex = end;
  }
  const lines = [];
  let line = '';
  const flush = () => {
    if (line.trim()) lines.push(line.replace(/\s+/g, ' ').trim());
    line = '';
  };
  for (const s of streams) {
    if (!/\b(Tj|TJ|BT)\b/.test(s)) continue;
    const tok = /\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|\[|\]|[A-Za-z'"*]+|-?[\d.]+/g;
    let arr = null;
    let last = [];
    for (const t of s.match(tok) ?? []) {
      if (t === '[') arr = [];
      else if (t === ']') { last = arr ?? []; arr = null; }
      else if (t[0] === '(' || (t[0] === '<' && t !== '<<')) (arr ?? (last = [])).push(str(t));
      else if (arr && /^-?[\d.]+$/.test(t)) { if (Number(t) < -200) arr.push(' '); }
      else if (t === 'Tj' || t === 'TJ') { line += last.join(''); last = []; }
      else if (t === "'" || t === '"') { flush(); line += last.join(''); last = []; }
      else if (['Td', 'TD', 'Tm', 'T*', 'ET'].includes(t)) flush();
    }
    flush();
  }
  return lines.join('\n');
}

function str(t) {
  if (t[0] === '<') {
    const hex = t.slice(1, -1).replace(/\s/g, '');
    return Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex').toString('latin1');
  }
  return t
    .slice(1, -1)
    .replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e) => ({ n: '\n', r: '', t: ' ', b: '', f: '', '(': '(', ')': ')', '\\': '\\' })[e] ?? String.fromCharCode(parseInt(e, 8)));
}
