/**
 * S2: the text of a PDF, for actors whose browser has no PDF viewer (headless Chromium shows a blank
 * frame). Enough for the demo's documents (Type1 fonts, WinAnsi, Tj/TJ text, plain or Flate streams);
 * a PDF it cannot read gives '' and the actor is told so.
 */
import { inflateSync } from 'node:zlib';

const latin1 = (b) => Buffer.from(b).toString('latin1');

function unescape(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_, c) => {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return { n: '\n', r: '', t: ' ', b: '', f: '', '(': '(', ')': ')', '\\': '\\' }[c] ?? '';
  });
}

/** The text-showing operators of one content stream, a line per positioning. */
function streamText(src) {
  const out = [];
  let line = '';
  const flush = () => {
    if (line.trim()) out.push(line.trim());
    line = '';
  };
  // Strings (...) with nesting and escapes, arrays [...] for TJ, and the operators that move the line.
  const re = /\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)\s*(?:Tj|'|")|\[((?:\\.|[^\]])*)\]\s*TJ|\b(?:Td|TD|Tm|ET)\b|\bT\*/g;
  for (const m of src.matchAll(re)) {
    const tok = m[0];
    if (/^(?:Td|TD|Tm|T\*|ET)$/.test(tok)) {
      flush();
      continue;
    }
    if (tok.startsWith('[')) {
      for (const p of m[1].matchAll(/\((?:\\.|[^\\()])*\)|(-?\d+(?:\.\d+)?)/g)) {
        if (p[1] !== undefined) {
          if (Number(p[1]) < -200) line += ' ';
        } else line += unescape(p[0].slice(1, -1));
      }
      continue;
    }
    if (/['"]$/.test(tok)) flush();
    line += unescape(tok.slice(1, tok.lastIndexOf(')')));
  }
  flush();
  return out;
}

export function pdfText(bytes) {
  const buf = Buffer.from(bytes);
  if (latin1(buf.subarray(0, 5)) !== '%PDF-') return '';
  const s = latin1(buf);
  const lines = [];
  for (const m of s.matchAll(/<<((?:(?!>>\s*stream)[\s\S])*)>>\s*stream\r?\n/g)) {
    const dict = m[1];
    if (/\/Subtype\s*\/Image|\/Type\s*\/XObject|\/Length1|\/FontFile/.test(dict)) continue;
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    if (end < 0) continue;
    let body = buf.subarray(start, end);
    if (/\/FlateDecode/.test(dict)) {
      try {
        body = inflateSync(body);
      } catch {
        continue;
      }
    } else if (/\/Filter/.test(dict)) continue;
    const text = latin1(body);
    if (/\bBT\b/.test(text)) lines.push(...streamText(text));
  }
  return lines.join('\n');
}
