/** R2 (run 5 A-02, A-05): every logged action reads as words, in each language; the export file in words. */
import { describe, expect, it } from 'vitest';
import { AUDIT_READS, AUDIT_WRITES, type AuditEvent, type AuditExport } from '@pareto/parking/contract';
import { translator } from '@pareto/parking-ui';
import { DICTS } from '../src/i18n.js';
import { actionWords } from '../src/components/AuditLines.js';
import { auditFile, auditRows, zurichDateTime } from '../src/lib/auditFile.js';

const readAction = (k: string) => `read${k.split(' ')[1]!.replace(/^\/api/, '').replace(/\/:[a-zA-Z]+/g, '').replace(/\//g, '.')}`;
const ACTIONS = [
  ...Object.values(AUDIT_WRITES).map((x) => [x![0], x![1]] as const),
  ...Object.entries(AUDIT_READS)
    .filter(([, c]) => c && !c.export && (c.names || c.sensitive?.length))
    .map(([k]) => [readAction(k), 'access'] as const),
  ...['system.afterWrite', 'system.settleGrants', 'system.dataJobs', 'audit.purge', 'file.open', 'security.refused', 'alert.raised'].map((a) => [a, 'system'] as const),
];

describe('R2: audit lines in words', () => {
  for (const lang of ['en', 'fr', 'de', 'it'] as const) {
    it(`${lang}: no raw names, no "x · x", no category alone for a known action`, () => {
      const t = translator(lang, DICTS);
      const cats = ['decision', 'money', 'change', 'config', 'access', 'export', 'auth', 'security', 'system'].map((c) => t(`d.audit.cat.${c}`));
      const page = t('d.audit.a.read', { what: t('d.audit.w.page') }).toLowerCase();
      const bad = ACTIONS.map(([action, category]) => [action, actionWords(t, { action, category: category as AuditEvent['category'] })] as const)
        .filter(([action, w]) => w.includes('d.audit.') || w.includes(action) || /(\S+) · \1/i.test(w) || cats.includes(w) || w.toLowerCase() === page)
        .map(([a, w]) => `${a} → ${w}`);
      expect(bad).toEqual([]);
    });
  }

  it('reads the examples of the run as asked', () => {
    const t = translator('en', DICTS);
    expect(actionWords(t, { action: 'request.create', category: 'change' })).toBe('Request sent');
    expect(actionWords(t, { action: 'request.decide', category: 'decision' })).toBe('Request decided');
    expect(actionWords(t, { action: 'file.open', category: 'access' })).toBe('Proof opened');
    expect(actionWords(t, { action: 'read.desk.people', category: 'access' })).toBe('Person page read');
    expect(actionWords(t, { action: 'booking.cancel', category: 'change' })).toBe('Booking cancelled');
    expect(actionWords(t, { action: 'round.override.add', category: 'decision' })).toBe('Round override added');
    expect(actionWords(t, { action: 'system.settleGrants', category: 'system' })).toBe('Attributions brought up to date');
  });
});

describe('R2 (A-05): the export in words', () => {
  const line = { id: 'AUD-C-0000001', stream: 'changes', seq: 1, at: '2026-12-09T09:00:00.000Z', appAt: '2026-12-09T09:00:00.000Z', company: 'demo-sa', actor: { kind: 'desk', id: 'desk-mobility', role: 'mobilityManager' }, action: 'request.decide', category: 'decision', outcome: 'ok', source: { app: 'desk' }, subjects: [{ kind: 'person', id: 'E-0003', employeeId: 'E-0003' }], why: { reason: '=cmd' }, sensitive: ['health'], hash: 'h', prev: 'p' } as unknown as AuditEvent;
  const x: AuditExport = { fileName: 'audit-demo-sa-2026-12-01-2026-12-09.csv', lines: [line], seals: [], from: [], names: { 'desk-mobility': 'Claire Dubois', 'E-0003': 'Marco Bianchi' } };

  it('one row per line: Zurich time, names, words, the reason kept as text', () => {
    const t = translator('en', DICTS);
    expect(zurichDateTime('2026-12-09T09:00:00Z')).toBe('09.12.2026 10:00');
    expect(auditRows(t, x)).toEqual([['09.12.2026 10:00', 'Claire Dubois', 'Request decided', 'Marco Bianchi', 'Done', '=cmd', 'health', 'AUD-C-0000001']]);
    const csv = new TextDecoder().decode(auditFile(t, x, 'csv', { company: 'Demo SA', from: '2026-12-01', to: '2026-12-09', reason: 'ISO sample', made: '2026-12-09T09:00:00Z' }).bytes);
    expect(csv).toContain("Claire Dubois;Request decided;Marco Bianchi;Done;'=cmd;health");
    const xlsx = auditFile(t, x, 'xlsx', { company: 'Demo SA', from: '2026-12-01', to: '2026-12-09', reason: 'ISO sample', made: '2026-12-09T09:00:00Z' });
    expect(xlsx.bytes[0]).toBe(0x50); // "PK": a zip
  });
});

describe('outside review G3: refusals in words', () => {
  it('never shows the API code of a refused call', async () => {
    const { reasonWords } = await import('../src/components/AuditLines.js');
    for (const lang of ['en', 'fr', 'de', 'it'] as const) {
      const t = translator(lang, DICTS);
      for (const code of ['readOnly', 'notForRole', 'deskOnly', 'deskView', 'mobilityManager', 'notYourCarPark', 'notYours', 'ownFile', 'noUser', 'unknownUser', 'notAnEmployee', 'whoAreYou']) {
        const w = reasonWords(t, { action: 'security.refused', why: { reason: code } })!;
        expect(w, `${lang} ${code}`).not.toContain(code);
        expect(w).not.toContain('d.audit.');
      }
      expect(reasonWords(t, { action: 'security.refused', why: { reason: 'somethingNew' } })).not.toContain('d.audit.');
    }
    // Other lines keep the reason the person typed.
    expect(reasonWords(translator('en', DICTS), { action: 'request.decide', why: { reason: 'Checked by phone' } })).toBe('Checked by phone');
  });
});
