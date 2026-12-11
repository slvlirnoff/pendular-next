/**
 * G5: the climate workbook (`GET /api/exports/climate.xlsx`): Scope 3 category 7 (commuting) and
 * category 6 (business travel) in one file, pool vehicles beside them as Scope 1 and 2, one factor
 * table (mobitool v3.1) and the method. Pure: the API and the mock build the same file.
 */
import type { ClimateView } from '../contract/climateTypes.js';
import type { TripFootprint } from '../contract/fleetReport.js';
import { REPORT_MODE_NAMES } from '../contract/fleetReport.js';
import type { ReportData } from './data.js';
import { cat6NoteLines, cat6Sheets, travelFactorRows } from './fleetWorkbook.js';
import { scope3FactorRows, scope3NoteLines, scope3Sheets } from './workbooks.js';
import { type Sheet, writeXlsx } from './xlsx.js';

const CLAIM_NAMES: Record<string, string> = { ptTicket: 'PT ticket', kmAllowance: 'Km allowance (own car)', parking: 'Parking', other: 'Other' };

export function climateWorkbook(d: ReportData, v: ClimateView, foot: TripFootprint[], meta: { generatedAt: string }): Uint8Array {
  const siteName = (id: string) => d.sites.find((s) => s.siteId === id)?.name ?? id;
  const total = v.commuting.tCo2e + v.travel.tCo2e + v.fleet.tCo2e;
  const shareOf = (t: number) => (total ? Math.round((t / total) * 10000) / 10000 : 0);
  const totalDirect = v.commuting.tCo2eDirect + v.travel.tCo2eDirect + v.fleet.tCo2eDirect;
  const sheets: Sheet[] = [
    {
      name: 'Summary',
      columns: [
        { header: 'Category', type: 'text', width: 40 },
        { header: 'Person-km', type: 'int' },
        { header: 't CO2e life cycle', type: 'num2' },
        { header: 't CO2e direct', type: 'num2' },
        { header: 'Share (life cycle)', type: 'pct' },
      ],
      rows: [
        ['Scope 3 cat. 7, employee commuting', v.commuting.pkm, v.commuting.tCo2e, v.commuting.tCo2eDirect, shareOf(v.commuting.tCo2e)],
        ['Scope 3 cat. 6, business travel', v.travel.pkm, v.travel.tCo2e, v.travel.tCo2eDirect, shareOf(v.travel.tCo2e)],
        ['Scope 1-2, pool vehicles', v.fleet.pkm, v.fleet.tCo2e, v.fleet.tCo2eDirect, shareOf(v.fleet.tCo2e)],
      ],
      footer: [['Total', v.commuting.pkm + v.travel.pkm + v.fleet.pkm, Math.round(total * 100) / 100, Math.round(totalDirect * 100) / 100, 1]],
    },
    ...scope3Sheets(d, { lifecycle: 'Cat 7 (life cycle)', direct: 'Cat 7 direct only', byMode: 'Cat 7 by mode', bySite: 'Cat 7 by site' }),
    ...cat6Sheets(foot, siteName, { cat6: 'Cat 6 business travel', fleet: 'Scope 1-2 pool vehicles', trips: 'Cat 6 trips' }),
    {
      name: 'Travel splits',
      columns: [
        { header: 'Source', type: 'text', width: 22 },
        { header: 'What', type: 'text', width: 30 },
        { header: 'Count', type: 'int' },
        { header: 'Km', type: 'int' },
        { header: 'CHF', type: 'chf' },
      ],
      rows: [
        ...v.travelSplits.observedPerPool.map((p) => ['Observed (pool bookings)', `${p.label}: ${p.kinds.join(', ')}`, p.bookings, p.km, null]),
        ...v.travelSplits.expensed.map((x) => ['Expensed (claims)', CLAIM_NAMES[x.kind] ?? x.kind, x.claims, x.km || null, x.chf]),
        ...v.travelSplits.searched.map((x) => ['Searched (trip search)', REPORT_MODE_NAMES[x.mode], x.trips, null, null]),
      ],
    },
    {
      name: 'Travel policy',
      columns: [
        { header: 'Item', type: 'text', width: 46 },
        { header: 'Count', type: 'int' },
      ],
      rows: [
        ['Trips', v.policy.trips],
        ['Within the policy', v.policy.within],
        ['Outside the policy, approved', v.policy.approvedOutside],
        ['Outside the policy, refused', v.policy.refusedOutside],
        ['Outside the policy, waiting', v.policy.pendingOutside],
        ['Car where PT was the pick (reason or approval)', v.policy.carOverPt],
        ['Held by video', v.policy.video],
        ['Claims sent', v.policy.claims.sent],
        ['Claims approved on sending (within the reference)', v.policy.claims.auto],
        ['Claims checked by the desk', v.policy.claims.checked],
        ['Claims refused', v.policy.claims.refused],
      ],
    },
    {
      name: 'Factors',
      columns: [
        { header: 'Key', type: 'text', width: 30 },
        { header: 'Row', type: 'text', width: 40 },
        { header: 'Per', type: 'text', width: 13 },
        { header: 'g CO2e life cycle', type: 'num2' },
        { header: 'g CO2e direct', type: 'num2' },
      ],
      rows: [...scope3FactorRows(d), ...travelFactorRows()],
    },
    {
      kind: 'notes',
      name: 'Notes',
      title: `Climate report ${d.year}: GHG Protocol Scope 3 categories 6 and 7`,
      lines: [
        ['Headline', `${total.toFixed(1)} t CO2e life cycle (${totalDirect.toFixed(1)} t direct): commuting ${v.commuting.tCo2e.toFixed(1)} t, business travel ${v.travel.tCo2e.toFixed(1)} t, pool vehicles ${v.fleet.tCo2e.toFixed(1)} t. ${v.perPersonKg} kg a person (all three over the life cycle).`],
        ...scope3NoteLines(d, meta.generatedAt).filter(([k]) => k !== 'Excluded' && k !== 'Headline figure' && k !== 'Direct only'),
        ['Commuting excluded', 'Visitors, contractors not in the HR file, telework home energy.'],
        ...cat6NoteLines(foot),
        ['Travel period', v.travelFrom && v.travelTo ? `Trip data from ${v.travelFrom} to ${v.travelTo}.` : 'No business trips in the year.'],
      ],
    },
  ];
  return writeXlsx(sheets, { title: `Climate report ${d.year}`, created: meta.generatedAt });
}
