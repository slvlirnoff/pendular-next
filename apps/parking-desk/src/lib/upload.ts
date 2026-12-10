import type { HrFieldKey, HrFieldMapping } from '@pareto/parking';
import type { UploadColumn } from '@pareto/parking/contract';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const HR_TO_COLUMN: Partial<Record<HrFieldKey, UploadColumn>> = { department: 'department', costCentre: 'costCentre', contractPct: 'contractPct', grade: 'grade', hiredOn: 'hiredOn', seniorityYears: 'hiredOn', workPattern: 'shift', onCall: 'onCall', shiftWork: 'shiftWork', companyCar: 'companyCar', reducedMobility: 'reducedMobility' };

/** The column a header is, from the company's HR mapping (T16, same rule as the API); null when it names none. */
export function columnFromHr(header: string, hrFields: Partial<Record<HrFieldKey, HrFieldMapping>>): UploadColumn | null {
  for (const [k, m] of Object.entries(hrFields) as [HrFieldKey, HrFieldMapping][]) {
    const col = HR_TO_COLUMN[k];
    if (col && m && m.source !== 'none' && m.column && norm(m.column) === norm(header)) return col;
  }
  return null;
}

/** Guess the column of a CSV header ("Prénom" → firstName), as a start for the mapping. */
export function guessColumn(header: string): UploadColumn {
  const h = header.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
  const table: [RegExp, UploadColumn][] = [
    [/^(id|matricule|personalnummer|employeeid|hrid|pid)$/, 'id'],
    [/^(language|langue|sprache|lingua)$/, 'language'],
    [/^(workdays|jours|joursdetravail|arbeitstage|giorni)$/, 'workdays'],
    [/^(start|debut|arrivee|beginn|inizio)$/, 'start'],
    [/^(end|fin|depart|ende|fine)$/, 'end'],
    // B2 (R11): the usual working hours, before "start" can read as a hiring date.
    [/(usual|habituel|ublich|ueblich|abituale|time|heure|zeit|ora)(start|arrival|debut|arrivee|beginn|inizio)|(start|arrival|debut|arrivee|beginn|inizio)(time|heure|zeit|ora)|arbeitsbeginn/, 'start'],
    [/(usual|habituel|ublich|ueblich|abituale|time|heure|zeit|ora)(end|departure|fin|depart|ende|fine)|(end|departure|fin|depart|ende|fine)(time|heure|zeit|ora)|arbeitsende/, 'end'],
    [/(plate|plaque|immatriculation|kennzeichen|nummernschild|targa)/, 'plate'],
    [/(oncall|piquet|pikett|reperibil)/, 'onCall'],
    [/(shiftwork|travailenequipe|schichtarbeit|turnista)/, 'shiftWork'],
    [/(companycar|voituredeservice|firmenwagen|geschaftswagen|autoaziendale)/, 'companyCar'],
    [/(reducedmobility|mobilitereduite|mobilitatridotta|gehbehindert)/, 'reducedMobility'],
    [/(first|prenom|vorname|^nome$)/, 'firstName'],
    [/(last|nomdefamille|^nom$|nachname|cognome|surname)/, 'lastName'],
    [/(mail)/, 'email'],
    [/(site|standort|sede|location)/, 'site'],
    [/(dep|abteilung|reparto|service)/, 'department'],
    [/(cost|centre|kosten|ccentre|centrodicosto)/, 'costCentre'],
    [/(npa|postcode|zip|plz|cap$)/, 'postcode'],
    [/(town|city|ville|localite|ort$|citta|comune)/, 'town'],
    [/(address|adresse|strasse|rue|street|indirizzo)/, 'address'],
    [/(contract|taux|pensum|occupazione|pct|percent)/, 'contractPct'],
    [/(grade|classe|stufe|level)/, 'grade'],
    [/(leav|sortie|austritt|uscita|lastday|enddate)/, 'leavesOn'],
    [/(hired|entree|eintritt|assunzione|start)/, 'hiredOn'],
    [/(shift|horaire|schicht|turno)/, 'shift'],
  ];
  return table.find(([re]) => re.test(h))?.[1] ?? 'ignore';
}

/**
 * B2 (Y16): one field per column. Headers guessed onto a field an earlier header already has go to
 * "ignore" (two on "Hired on" lost the usual start time).
 */
export function guessMapping(headers: string[], guess: (h: string) => UploadColumn): Record<string, UploadColumn> {
  const used = new Set<UploadColumn>();
  const out: Record<string, UploadColumn> = {};
  for (const h of headers) {
    const c = guess(h);
    out[h] = c !== 'ignore' && used.has(c) ? 'ignore' : c;
    used.add(out[h]!);
  }
  return out;
}

/** Columns the API needs mapped before it reads any line. */
export const NEEDED_COLUMNS: UploadColumn[] = ['id', 'site', 'address', 'town'];

export interface UploadLine {
  /** Line in the file, the header being line 1 (as the API counts). */
  line: number;
  id: string;
  name: string;
  outcome: 'added' | 'updated' | 'error';
  message?: string;
}

/** Splits a CSV the way the API does: `;` or `,` (whichever the header has more of), quotes allowed. */
export function splitCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/**
 * One result per data line of an upload: the API's error for that line, else added or updated
 * (an id the staff list already has is an update).
 */
export function uploadLines(csv: string, mapping: Record<string, UploadColumn>, errors: { line: number; message: string }[], known: (id: string) => boolean, taken?: { line: number; outcome: 'added' | 'updated' }[]): UploadLine[] {
  const table = splitCsv(csv);
  const head = table[0] ?? [];
  const col = (row: string[], c: UploadColumn) => {
    const i = head.findIndex((h) => mapping[h] === c);
    return i < 0 ? '' : (row[i] ?? '').trim();
  };
  if (errors.some((e) => e.line <= 1)) return [];
  return table.slice(1).map((row, i) => {
    const line = i + 2;
    const id = col(row, 'id');
    const name = [col(row, 'firstName'), col(row, 'lastName')].filter(Boolean).join(' ');
    const err = errors.find((e) => e.line === line);
    if (err) return { line, id, name, outcome: 'error', message: err.message };
    // U1: the API's own outcome per line; the staff list after an upload already has the new people.
    const api = taken?.find((x) => x.line === line);
    return { line, id, name, outcome: api ? api.outcome : known(id) ? 'updated' : 'added' };
  });
}
