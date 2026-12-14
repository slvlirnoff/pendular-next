/**
 * R2 (run 5 A-05): the audit export as a file a person reads: one row per line, in words (date
 * and time in Zurich time, by, action, concerns, outcome, reason, sensitive), in CSV or XLSX.
 * JSONL keeps every field and the hashes, for tools that check the chain.
 */
import type { AuditEvent, AuditEventView, AuditExport, AuditExportFormat } from '@pareto/parking/contract';
import { writeXlsx, type CellValue } from '@pareto/parking/report';
import { aboutWords, actionWords, actorWords, reasonWords } from '../components/AuditLines.js';
import type { useI18n } from '@pareto/parking-ui';

type T = ReturnType<typeof useI18n>['t'];

const ZURICH = new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

/** "09.12.2026 10:00", Zurich time. */
export function zurichDateTime(iso: string): string {
  const p = Object.fromEntries(ZURICH.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

/** A line as the screens see it: the names come with the export. */
function viewOf(l: AuditEvent, names: Record<string, string>): AuditEventView {
  const v: AuditEventView = { ...l };
  if (l.actor.kind !== 'system' && names[l.actor.id]) v.actorName = names[l.actor.id];
  const people: Record<string, string> = {};
  for (const id of [...l.subjects.map((s) => s.employeeId), l.onBehalfOf, l.viewAs, l.actor.kind === 'employee' ? l.actor.id : undefined]) if (id && names[id]) people[id] = names[id]!;
  if (Object.keys(people).length) v.names = people;
  return v;
}

export function auditRows(t: T, x: AuditExport): CellValue[][] {
  const names = x.names ?? {};
  return [...x.lines]
    .sort((a, b) => ((a.appAt ?? a.at) < (b.appAt ?? b.at) ? -1 : (a.appAt ?? a.at) > (b.appAt ?? b.at) ? 1 : 0))
    .map((l) => {
      const v = viewOf(l, names);
      return [
        zurichDateTime(l.appAt ?? l.at),
        actorWords(t, v),
        actionWords(t, v),
        aboutWords(t, v, names),
        l.outcome === 'ok' ? t('d.audit.out.ok') : t(`d.audit.out.${l.outcome}`),
        reasonWords(t, l) ?? '',
        (l.sensitive ?? []).map((s) => t(`d.audit.sens.${s}`)).join(', '),
        l.id,
      ];
    });
}

const HEAD = ['when', 'by', 'action', 'about', 'outcome', 'reason', 'sensitive', 'line'] as const;

const csvCell = (v: CellValue): string => {
  let s = v === null || v === undefined ? '' : String(v);
  // A cell a spreadsheet would read as a formula stays text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The file's bytes and type for a format. Semicolons in the CSV: Swiss Excel opens it in columns. */
export function auditFile(t: T, x: AuditExport, format: AuditExportFormat, meta: { company: string; from: string; to: string; reason: string; made: string }): { bytes: Uint8Array; type: string } {
  if (format === 'jsonl') {
    // One JSON line per audit line, then the seals and the line before each start: checkable outside Pendular.
    const text = [...x.lines.map((l) => JSON.stringify(l)), JSON.stringify({ seals: x.seals, from: x.from })].join('\n');
    return { bytes: new TextEncoder().encode(text), type: 'application/x-ndjson' };
  }
  const rows = auditRows(t, x);
  const head = HEAD.map((h) => t(`d.audit.xc.${h}`));
  if (format === 'csv') {
    const text = '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
    return { bytes: new TextEncoder().encode(text), type: 'text/csv;charset=utf-8' };
  }
  const bytes = writeXlsx(
    [
      { name: t('d.audit.title').slice(0, 31), columns: head.map((h, i) => ({ header: h, type: 'text' as const, ...(i === 2 ? { width: 36 } : i === 5 ? { width: 40 } : {}) })), rows },
      {
        kind: 'notes',
        name: t('d.audit.export').slice(0, 31),
        title: t('d.audit.xs.title', { company: meta.company }),
        lines: [
          [t('d.audit.xs.period'), `${meta.from.split('-').reverse().join('.')} – ${meta.to.split('-').reverse().join('.')}`],
          [t('d.audit.xs.lines'), rows.length],
          [t('d.audit.xs.reason'), meta.reason],
          [t('d.audit.xs.made'), zurichDateTime(meta.made)],
          [t('d.audit.xs.note')],
        ],
      },
    ],
    { title: t('d.audit.xs.title', { company: meta.company }) },
  );
  return { bytes, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
}
