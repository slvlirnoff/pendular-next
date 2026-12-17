import QRCode from 'qrcode';
import { DOC, type DocLang } from './docText.js';

/** Ticket documents the OSDM mocks issue: a QR code (PNG) and a one-page PDF, both marked DEMO. */

export interface TicketDoc {
  operator: string;
  title: string;
  lines: string[];
  qr: string;
  /** Accent colour of the operator band, r g b 0..1. */
  color?: [number, number, number];
  lang?: DocLang;
}

export async function qrPng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, { errorCorrectionLevel: 'M', margin: 2, scale: 6, color: { dark: '#14171aff', light: '#ffffffff' } });
}

/** A small hand-written PDF 1.4: text in Helvetica (WinAnsi) and the QR code drawn as squares. */
export function ticketPdf(t: TicketDoc): Buffer {
  const qr = QRCode.create(t.qr, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const cell = Math.min(6, 220 / size);
  const x0 = 60;
  /** Top of the QR code. */
  const y0 = 640;
  const [r, g, b] = t.color ?? [0.114, 0.306, 0.847];
  let ops = '';
  ops += `${r} ${g} ${b} rg 0 782 595 60 re f\n`;
  ops += `BT /F2 22 Tf 1 1 1 rg 60 805 Td (${pdfText(t.operator)}) Tj ET\n`;
  ops += `BT /F2 12 Tf 1 1 1 rg 430 808 Td (${pdfText(DOC[t.lang ?? 'en'].demoTicket)}) Tj ET\n`;
  ops += `BT /F2 18 Tf 0.08 0.09 0.1 rg 60 740 Td (${pdfText(t.title)}) Tj ET\n`;
  // The text column is about 46 characters wide at 12 pt: longer lines wrap at a space.
  wrap(t.lines, 46).forEach((l, i) => { ops += `BT /F1 12 Tf 0.29 0.33 0.39 rg 300 ${712 - i * 18} Td (${pdfText(l)}) Tj ET\n`; });
  ops += '0.08 0.09 0.1 rg\n';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (qr.modules.get(y, x)) ops += `${(x0 + x * cell).toFixed(2)} ${(y0 - (y + 1) * cell).toFixed(2)} ${cell.toFixed(2)} ${cell.toFixed(2)} re\n`;
  }
  ops += 'f\n';
  ops += `BT /F1 9 Tf 0.39 0.42 0.47 rg 60 ${y0 - size * cell - 16} Td (${pdfText(t.qr.length > 90 ? `${t.qr.slice(0, 90)}...` : t.qr)}) Tj ET\n`;
  ops += `0.66 0.3 0.17 rg BT /F2 11 Tf 60 60 Td (${pdfText(DOC[t.lang ?? 'en'].demoOnly)}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}endstream`,
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Escape for a PDF string in WinAnsi: Latin-1 letters pass, others become '?'. */
function wrap(lines: string[], width: number): string[] {
  return lines.flatMap((l) => {
    const out: string[] = [];
    let cur = '';
    for (const w of l.split(' ')) {
      if (cur && (cur + ' ' + w).length > width) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
    }
    out.push(cur);
    return out;
  });
}

function pdfText(s: string): string {
  let o = '';
  // Outside WinAnsi: arrows and dashes, the typographic apostrophe, the narrow spaces Intl puts in French dates.
  for (const ch of s.replace(/[→–—]/g, (m) => (m === '→' ? '->' : '-')).replace(/’/g, "'").replace(/[\u202f\u2009]/g, ' ')) {
    const c = ch.charCodeAt(0);
    if (ch === '(' || ch === ')' || ch === '\\') o += `\\${ch}`;
    else if (c < 32) o += ' ';
    else if (c < 128) o += ch;
    else if (c < 256) o += `\\${c.toString(8).padStart(3, '0')}`;
    else o += '?';
  }
  return o;
}
