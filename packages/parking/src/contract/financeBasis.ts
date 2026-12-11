/**
 * W2 (run 5): the "Basis" column of the finance ledger as a key and figures, so the desk writes it
 * in its language ("239 personnes, 50 % de l’abonnement, plafond CHF 600"). API and mock share it.
 */
import { fmtChf } from '../format.js';
import type { LedgerKind, TextRef } from '../types.js';

export interface FinanceBasisFacts {
  people: number;
  lines: number;
  /** Permits per car park, when they sit in more than one ("Lausanne HQ garage 230, Renens 40"). */
  perCarPark?: [string, number][];
  releaseCreditChf?: number;
  rebooked?: boolean;
  ptPct?: number;
  ptCapChf?: number;
}

/** The key `r.fin.b.<kind>` and its figures; undefined for a kind without words (rented spaces). */
export function financeBasisText(kind: LedgerKind, f: FinanceBasisFacts): TextRef | undefined {
  const k = (key: string, params: Record<string, string | number>): TextRef => ({ key: `r.fin.b.${key}`, params });
  switch (kind) {
    case 'permitFee':
      return f.perCarPark && f.perCarPark.length > 1 ? k('permitFeeWhere', { n: f.people, where: f.perCarPark.map(([cp, n]) => `${cp} ${n}`).join(', ') }) : k('permitFee', { n: f.people });
    case 'occasionalFee': return k('occasionalFee', { n: f.lines });
    case 'visitorCharge': return k('visitorCharge', { n: f.lines });
    case 'releaseCredit': return k(f.rebooked ? 'releaseCreditRebooked' : 'releaseCredit', { n: f.lines, chf: fmtChf(f.releaseCreditChf ?? 0) });
    case 'ptSubsidy':
      if (f.ptPct !== undefined && f.ptCapChf !== undefined) return k('ptSubsidyCap', { n: f.people, pct: f.ptPct, cap: fmtChf(f.ptCapChf) });
      if (f.ptPct !== undefined) return k('ptSubsidyPct', { n: f.people, pct: f.ptPct });
      return k('people', { n: f.people });
    case 'bikeSubsidy': return k('bikeSubsidy', { n: f.lines });
    case 'mobilityBudget': return k('people', { n: f.people });
    case 'closureCredit': return k('closureCredit', { n: f.people, closures: f.lines });
    case 'travelRefund': return k('travelRefund', { n: f.lines, people: f.people });
    default: return undefined;
  }
}
