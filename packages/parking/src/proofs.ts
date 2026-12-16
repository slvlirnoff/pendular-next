/**
 * Proof documents (T11): what an upload may be, what the desk pays for an invoice or a receipt,
 * and the sample documents the demo serves for the seeded proofs. No Node API: the parking API,
 * the fixture API (mock mode) and the desk all use it.
 */
import type { Chf, DocumentKind, Employee, Offer, Proof, ProofItem } from './types.js';
import { fmtChf } from './format.js';
import { itemCapOf } from './engine/routing.js';
import { addDays } from './engine/dates.js';

export type ProofMime = 'application/pdf' | 'image/jpeg' | 'image/png';
export const PROOF_MIMES: ProofMime[] = ['application/pdf', 'image/jpeg', 'image/png'];
/** 5 MB, as the contract says for POST /api/files. */
export const MAX_PROOF_BYTES = 5 * 1024 * 1024;
/** What the employee's file picker offers. */
export const PROOF_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/** The type the bytes really are (by their first bytes), or null when not a PDF, JPEG or PNG. */
export function sniffMime(bytes: Uint8Array): ProofMime | null {
  const b = bytes;
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  return null;
}

// --- base64, in the browser and in Node 22 (atob/btoa are global in both) -----------------------

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bytes of a base64 string, or null when it is not base64. Accepts a data: URL prefix. */
export function fromBase64(b64: string): Uint8Array | null {
  const raw = b64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(raw) || raw.length % 4 === 1) return null;
  try {
    const s = atob(raw);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Decoded size of a base64 string without decoding it. */
export const base64Size = (b64: string): number => {
  const raw = b64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  return Math.floor((raw.length * 3) / 4) - (raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0);
};

// --- what the desk pays --------------------------------------------------------------------------


export interface Payable {
  /** What the desk pays for this document. */
  chf: Chf;
  /** The figure before the cap: the amount, or its share. */
  beforeCapChf: Chf;
  capChf?: Chf;
  pct?: number;
  capped: boolean;
}

/** What the subsidy pays for the amount on an invoice or a receipt; null without an amount or a subsidy. */
export function payableFor(offer: Pick<Offer, 'type' | 'subsidy'>, proof: Pick<Proof, 'amountChf' | 'item'>): Payable | null {
  const s = offer.subsidy;
  if (!s || proof.amountChf === undefined || !Number.isFinite(proof.amountChf)) return null;
  if (s.fixedChf !== undefined) return { chf: s.fixedChf, beforeCapChf: s.fixedChf, capped: false };
  const share = s.pct !== undefined ? (proof.amountChf * s.pct) / 100 : proof.amountChf;
  const cap = itemCapOf(offer, proof.item);
  const before = Math.round(share * 100) / 100;
  const chf = cap !== undefined ? Math.min(before, cap) : before;
  return { chf, beforeCapChf: before, ...(cap !== undefined ? { capChf: cap } : {}), ...(s.pct !== undefined ? { pct: s.pct } : {}), capped: cap !== undefined && before > cap };
}

/**
 * A PT subsidy's spot check (Demo SA policy, Cyprien 13 Dec): the subsidy is the offer's share of the
 * yearly pass the route planner prices for the commute (up to the cap), never of the pass bought.
 * The receipt only has to show a pass that costs at least that fare; a cheaper pass means the
 * subsidy is withdrawn. `covers` is null while the receipt has no amount.
 */
export interface PtPassCheck {
  fareChf: Chf;
  subsidyChf: Chf;
  covers: boolean | null;
}
export function ptPassCheck(offer: Pick<Offer, 'type' | 'subsidy'>, receiptChf: number | null | undefined, fareChf: number | null | undefined): PtPassCheck | null {
  if (offer.type !== 'ptSubsidy' || !offer.subsidy || offer.subsidy.fixedChf !== undefined || !fareChf || fareChf <= 0) return null;
  const share = offer.subsidy.pct !== undefined ? (fareChf * offer.subsidy.pct) / 100 : fareChf;
  const subsidyChf = Math.round(Math.min(share, offer.subsidy.capChf ?? Number.POSITIVE_INFINITY) * 100) / 100;
  return { fareChf, subsidyChf, covers: receiptChf === null || receiptChf === undefined || !Number.isFinite(receiptChf) ? null : receiptChf >= fareChf };
}

/** The documents that carry an amount and a date for the desk to type. */
export const HAS_AMOUNT: DocumentKind[] = ['bikeInvoice', 'ptReceipt'];

// --- sample documents ----------------------------------------------------------------------------

/** The file id of the sample served for a seeded proof. */
export const sampleFileId = (proofId: string) => `S-${proofId}`;

/** Small deterministic hash, so a sample's figures stay the same for the same proof. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface SampleInput {
  proof: Pick<Proof, 'id' | 'kind' | 'fileName' | 'uploadedAt'> & Partial<Pick<Proof, 'coversPeriod'>>;
  employee: Pick<Employee, 'firstName' | 'lastName' | 'home'>;
  /** The request's period, for a PT pass. */
  period?: { from: string; to: string };
}

const chf = (n: number) => fmtChf(n, { decimals: 2 });
const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** The lines of the sample document for a seeded proof: what the desk reads when it opens it. */
export function sampleLines(x: SampleInput): PdfLine[] {
  const { proof: p, employee: e } = x;
  const h = hash(p.id);
  const name = `${e.firstName} ${e.lastName}`;
  const addr = [e.home.address, `${e.home.postcode} ${e.home.town}`];
  const day = p.uploadedAt.slice(0, 10);
  const stamp: PdfLine = { text: 'DEMO SAMPLE - generated for the Pendular demo, not a real document', size: 8, gap: 26 };
  switch (p.kind) {
    case 'bikeInvoice': {
      const ebike = h % 3 !== 0;
      const price = ebike ? 2890 + (h % 9) * 110 : 690 + (h % 7) * 60;
      const date = addDays(day.slice(0, 10), -(2 + (h % 5)));
      return [
        { text: 'Cycles du Lac Demo Sarl', size: 16, bold: true },
        { text: 'Rue de l\'Exemple 12, 1000 Lausanne', size: 9 },
        { text: `Facture / Invoice  No ${20260000 + (h % 9000)}`, size: 14, bold: true, gap: 30 },
        { text: `Date: ${dmy(date)}`, size: 11 },
        { text: `Client: ${name}`, size: 11, gap: 18 },
        ...addr.map((a) => ({ text: a, size: 11 })),
        { text: ebike ? 'Velo electrique / E-bike, 25 km/h, model "Commuter E5"' : 'Velo de ville / City bike, model "Urban 7"', size: 11, gap: 30 },
        { text: `Prix / Price TTC: ${chf(price)}`, size: 11 },
        { text: `dont TVA 8.1%: ${chf(Math.round((price * 8.1) / 108.1 * 100) / 100)}`, size: 9 },
        { text: `Total paye / Total paid: ${chf(price)}`, size: 13, bold: true, gap: 22 },
        stamp,
      ];
    }
    case 'ptReceipt': {
      const from = x.period?.from ?? `${Number(day.slice(0, 4)) + 1}-01-01`;
      const to = x.period?.to ?? `${from.slice(0, 4)}-12-31`;
      const price = [890, 1090, 1290, 1460, 2080][h % 5]!;
      return [
        { text: 'Demo Transports publics', size: 16, bold: true },
        { text: 'Quittance / Receipt', size: 14, bold: true, gap: 30 },
        { text: `Date: ${dmy(day)}`, size: 11 },
        { text: `Titulaire / Holder: ${name}`, size: 11, gap: 18 },
        { text: 'Abonnement annuel 2e classe / Annual pass 2nd class', size: 11, gap: 24 },
        { text: `Validite / Valid: ${dmy(from)} - ${dmy(to)}`, size: 11 },
        { text: `Montant paye / Amount paid: ${chf(price)}`, size: 13, bold: true, gap: 22 },
        stamp,
      ];
    }
    case 'disabilityCard':
      return [
        { text: 'Carte de stationnement pour personnes handicapees', size: 15, bold: true },
        { text: 'Parking card for people with disabilities (sample)', size: 11 },
        { text: `Titulaire / Holder: ${name}`, size: 12, gap: 34 },
        ...addr.map((a) => ({ text: a, size: 11 })),
        { text: `No VD-${String(10000 + (h % 89999))}`, size: 11, gap: 18 },
        { text: `Delivree le / Issued: ${dmy(addDays(day.slice(0, 10), -400 - (h % 300)))}`, size: 11 },
        { text: `Valable jusqu'au / Valid until: ${dmy(addDays(day.slice(0, 10), 900 + (h % 400)))}`, size: 11 },
        stamp,
      ];
    case 'medicalCertificate':
      return [
        { text: 'Certificat medical / Medical certificate (sample)', size: 15, bold: true },
        { text: `Patient·e / Patient: ${name}`, size: 12, gap: 30 },
        { text: `Etabli le / Issued: ${dmy(day)}`, size: 11 },
        { text: p.coversPeriod ? `Ne peut pas utiliser les TP ou le velo du ${dmy(p.coversPeriod.from)} au ${dmy(p.coversPeriod.to)}` : 'Ne peut pas utiliser les TP ou le velo pendant 6 semaines', size: 11, gap: 26 },
        { text: 'Cannot use public transport or a bike for the dates above', size: 11 },
        { text: 'Signe: Dr med.', size: 11, gap: 26 },
        stamp,
      ];
    case 'shiftSchedule':
      return [
        { text: 'Planning des equipes / Shift schedule', size: 15, bold: true },
        { text: `Collaborateur / Employee: ${name}`, size: 12, gap: 30 },
        { text: `Etabli le / Issued: ${dmy(day)}`, size: 11 },
        { text: 'Equipe du matin / Early shift: 06:00 - 14:30, lundi a vendredi', size: 11, gap: 26 },
        { text: 'Presence au vestiaire / In the changing room: 05:45', size: 11 },
        { text: 'Rotation: 3 semaines matin, 1 semaine apres-midi (14:00 - 22:30)', size: 11 },
        { text: 'Signe: responsable de production', size: 11, gap: 26 },
        stamp,
      ];
    default:
      return [{ text: p.fileName, size: 14, bold: true }, { text: `${name}, ${dmy(day)}`, size: 11, gap: 22 }, stamp];
  }
}

// --- a one page PDF with text, no dependency ------------------------------------------------------

export interface PdfLine {
  text: string;
  size: number;
  bold?: boolean;
  /** Space above the line, points; default 1.5 × size. */
  gap?: number;
}

/** Latin-1 text for a PDF string: accents kept (WinAnsi), other characters simplified. */
function pdfText(s: string): string {
  const plain = s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\xff]/g, '?');
  return plain.replace(/[\\()]/g, (c) => `\\${c}`);
}

/** A valid one page A4 PDF with the lines in Helvetica. */
export function textPdf(lines: PdfLine[]): Uint8Array {
  let y = 800;
  const ops = ['BT'];
  for (const l of lines) {
    y -= l.gap ?? l.size * 1.5;
    ops.push(`/${l.bold ? 'F2' : 'F1'} ${l.size} Tf 1 0 0 1 56 ${Math.round(y)} Tm (${pdfText(l.text)}) Tj`);
  }
  ops.push('ET', '0.6 G 1 w 40 40 515 762 re S');
  const content = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is Latin-1, one byte each, so the offsets above are byte offsets.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

/** The sample PDF for a seeded proof. */
export const samplePdf = (x: SampleInput): Uint8Array => textPdf(sampleLines(x));

/** "carte_handicap.jpg" → "carte_handicap.pdf": samples are PDFs whatever the seeded name said. */
export const samplePdfName = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, '') + '.pdf';

/** A seeded proof with its sample file attached (file id, url, PDF type and name). */
export function withSampleFile<P extends Proof>(p: P, fileUrl: (fileId: string) => string): P {
  if (p.fileId) return p;
  const fileId = sampleFileId(p.id);
  return { ...p, fileName: samplePdfName(p.fileName), fileId, fileUrl: fileUrl(fileId), mimeType: 'application/pdf' };
}

/** Applies a desk's ProofFactsBody to a proof: null clears a field, absent keeps it. */
export function applyProofFacts<P extends Proof>(p: P, b: { amountChf?: Chf | null; documentDate?: string | null; item?: ProofItem | null; coversPeriod?: { from: string; to: string } | null }): P {
  const out: P = { ...p };
  const set = <K extends 'amountChf' | 'documentDate' | 'item' | 'coversPeriod'>(k: K, v: P[K] | null | undefined) => {
    if (v === undefined) return;
    if (v === null) delete out[k];
    else out[k] = v;
  };
  set('amountChf', b.amountChf as P['amountChf'] | null | undefined);
  set('documentDate', b.documentDate as P['documentDate'] | null | undefined);
  set('item', b.item as P['item'] | null | undefined);
  set('coversPeriod', b.coversPeriod as P['coversPeriod'] | null | undefined);
  return out;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ITEMS: ProofItem[] = ['bike', 'ebike', 'cargoBike', 'ptPass', 'other'];
/** Why a ProofFactsBody is not acceptable, or null. */
export function proofFactsProblem(b: unknown): string | null {
  if (!b || typeof b !== 'object') return 'The body is an object';
  const x = b as Record<string, unknown>;
  if (x.amountChf !== undefined && x.amountChf !== null && (typeof x.amountChf !== 'number' || !Number.isFinite(x.amountChf) || x.amountChf < 0 || x.amountChf > 1_000_000)) return 'amountChf is a positive number of francs';
  if (x.documentDate !== undefined && x.documentDate !== null && (typeof x.documentDate !== 'string' || !ISO_DAY.test(x.documentDate) || Number.isNaN(Date.parse(x.documentDate)))) return 'documentDate is YYYY-MM-DD';
  if (x.item !== undefined && x.item !== null && !ITEMS.includes(x.item as ProofItem)) return `item is one of ${ITEMS.join(', ')}`;
  if (x.coversPeriod !== undefined && x.coversPeriod !== null) {
    const c = x.coversPeriod as Record<string, unknown>;
    if (typeof c !== 'object' || typeof c.from !== 'string' || typeof c.to !== 'string' || !ISO_DAY.test(c.from) || !ISO_DAY.test(c.to) || c.to < c.from) return 'coversPeriod is { from, to }, YYYY-MM-DD, to after from';
  }
  return null;
}
