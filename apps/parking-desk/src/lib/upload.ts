import type { UploadColumn } from '@pareto/parking/contract';

/** Guess the column of a CSV header ("Prénom" → firstName), as a start for the mapping. */
export function guessColumn(header: string): UploadColumn {
  const h = header.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
  const table: [RegExp, UploadColumn][] = [
    [/^(id|matricule|personalnummer|employeeid|hrid|pid)$/, 'id'],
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
    [/(hired|entree|eintritt|assunzione|start)/, 'hiredOn'],
    [/(shift|horaire|schicht|turno)/, 'shift'],
  ];
  return table.find(([re]) => re.test(h))?.[1] ?? 'ignore';
}
