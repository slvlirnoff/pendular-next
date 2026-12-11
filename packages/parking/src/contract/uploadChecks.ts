/**
 * B2 (Y16, setup tests S11, R11, R13): what a staff upload checks besides the per-line errors.
 * - One column maps to one field (two headers on "Hired on" lost the usual start time).
 * - Warnings that do not stop a line: the same e-mail, id or plate twice (in the file, or another
 *   person already has it), e-mails that are not plain addresses (accents, spaces, no domain).
 * - The upload's mapping fills the company's HR data mapping, so the rule builders see the fields.
 * Pure: the API and the mock share it.
 */
import type { HrFieldKey, HrFieldMapping } from '../types.js';
import type { UploadColumn, UploadWarning } from './dto.js';
import { plateKey } from './reception.js';

/** Upload columns that are the HR fields of the company configuration (CompanyConfig.hrFields). */
export const COLUMN_TO_HR: Partial<Record<UploadColumn, HrFieldKey[]>> = {
  department: ['department'],
  costCentre: ['costCentre'],
  contractPct: ['contractPct'],
  grade: ['grade'],
  hiredOn: ['hiredOn', 'seniorityYears'],
  shift: ['workPattern'],
  onCall: ['onCall'],
  shiftWork: ['shiftWork'],
  companyCar: ['companyCar'],
  reducedMobility: ['reducedMobility'],
};

/** Columns mapped from two headers or more ("Hired on" from "Usual start" and "Hired on"); 'ignore' may repeat. */
export function mappingProblems(mapping: Record<string, UploadColumn>): { column: UploadColumn; headers: string[] }[] {
  const by = new Map<UploadColumn, string[]>();
  for (const [h, c] of Object.entries(mapping)) if (c !== 'ignore') by.set(c, [...(by.get(c) ?? []), h]);
  return [...by].filter(([, hs]) => hs.length > 1).map(([column, headers]) => ({ column, headers }));
}

/** A plain e-mail address: ASCII, one @, a dot in the domain, no space. */
const PLAIN_EMAIL = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
export const plainEmail = (s: string): boolean => PLAIN_EMAIL.test(s);

const CANTONS = new Set(['AG', 'AI', 'AR', 'BE', 'BL', 'BS', 'FR', 'GE', 'GL', 'GR', 'JU', 'LU', 'NE', 'NW', 'OW', 'SG', 'SH', 'SO', 'SZ', 'TG', 'TI', 'UR', 'VD', 'VS', 'ZG', 'ZH']);
/**
 * Run 5 H-04: a Swiss car plate is a canton's two letters and 1 to 6 digits ("VD 482 117").
 * Anything else (7 digits, a foreign plate, a typo) is taken but warned, as an odd e-mail is.
 */
export function plainPlate(s: string): boolean {
  const m = /^([A-Z]{2})\s*([0-9 ]+)$/.exec(s.trim().toUpperCase());
  if (!m || !CANTONS.has(m[1]!)) return false;
  const digits = m[2]!.replace(/\s/g, '');
  return digits.length >= 1 && digits.length <= 6 && digits[0] !== '0';
}


export interface UploadRowFacts {
  /** Line in the file, the header being line 1. */
  line: number;
  id: string;
  email: string;
  plate: string;
}

/**
 * Warnings for the lines of an upload: duplicates inside the file and against people already in
 * the staff list (someone else with the same e-mail or plate), odd e-mails. One warning per line
 * and kind; the first line of a duplicate is named in the others.
 */
export function uploadWarnings(rows: UploadRowFacts[], existing: { id: string; email?: string; plates?: string[] }[]): UploadWarning[] {
  const out: UploadWarning[] = [];
  const firstId = new Map<string, number>();
  const firstEmail = new Map<string, { line: number; id: string }>();
  const firstPlate = new Map<string, { line: number; id: string }>();
  const emailOf = new Map<string, string>();
  const plateOf = new Map<string, string>();
  for (const e of existing) {
    if (e.email) emailOf.set(e.email.trim().toLowerCase(), e.id);
    for (const p of e.plates ?? []) if (plateKey(p)) plateOf.set(plateKey(p), e.id);
  }
  for (const r of rows) {
    if (r.id) {
      const was = firstId.get(r.id);
      if (was !== undefined) out.push({ line: r.line, kind: 'duplicateId', text: `Id ${r.id} is also on line ${was}: the later line wins`, params: { id: r.id, other: was } });
      else firstId.set(r.id, r.line);
    }
    const email = r.email.trim();
    if (email) {
      const k = email.toLowerCase();
      const was = firstEmail.get(k);
      const owner = emailOf.get(k);
      if (was && was.id !== r.id) out.push({ line: r.line, kind: 'duplicateEmail', text: `E-mail ${email} is also on line ${was.line} (${was.id})`, params: { email, other: was.line, otherId: was.id } });
      else if (!was && owner && owner !== r.id) out.push({ line: r.line, kind: 'emailTaken', text: `E-mail ${email} belongs to ${owner} already`, params: { email, otherId: owner } });
      if (!was) firstEmail.set(k, { line: r.line, id: r.id });
      if (!plainEmail(email)) out.push({ line: r.line, kind: 'oddEmail', text: `E-mail "${email}" is not a plain address (accents, spaces or no domain)`, params: { email } });
    }
    const plate = plateKey(r.plate);
    if (plate) {
      const was = firstPlate.get(plate);
      const owner = plateOf.get(plate);
      if (was && was.id !== r.id) out.push({ line: r.line, kind: 'duplicatePlate', text: `Plate ${r.plate} is also on line ${was.line} (${was.id})`, params: { plate: r.plate, other: was.line, otherId: was.id } });
      else if (!was && owner && owner !== r.id) out.push({ line: r.line, kind: 'plateTaken', text: `Plate ${r.plate} belongs to ${owner} already`, params: { plate: r.plate, otherId: owner } });
      if (!was) firstPlate.set(plate, { line: r.line, id: r.id });
      if (!plainPlate(r.plate)) out.push({ line: r.line, kind: 'oddPlate', text: `Plate "${r.plate}" is not a Swiss plate (canton and up to 6 digits)`, params: { plate: r.plate } });
    }
  }
  return out;
}

/**
 * The HR data mapping after an upload (R13): each HR field the file has a column for and the
 * mapping leaves unset becomes "upload, <header>". A field the desk set (another source, or
 * "none") is kept. Returns null when nothing changes.
 */
export function hrFieldsFromUpload(mapping: Record<string, UploadColumn>, hrFields: Partial<Record<HrFieldKey, HrFieldMapping>>): Partial<Record<HrFieldKey, HrFieldMapping>> | null {
  const next = { ...hrFields };
  let changed = false;
  for (const [header, col] of Object.entries(mapping)) {
    for (const key of COLUMN_TO_HR[col] ?? []) {
      if (next[key]) continue;
      next[key] = { source: 'upload', column: header };
      changed = true;
    }
  }
  return changed ? next : null;
}
