// Fix list after usability run 3 (10 Dec 2026), grouped so each item can be dispatched as one task.
// id, title, size (S/M/L), area, steps (run 3 evidence), what is wrong, what to change.
export const fixes = [
  {
    id: 'U1', title: 'Reduced-mobility exception on desk-made requests', size: 'S', area: 'engine eligibility, desk act-for (P2)', prio: 1,
    steps: ['L-13'],
    wrong: 'A yearly permit asked by the desk for a joiner with reduced mobility and saved as "decide later" is refused at once by the system. The OR rule "outside the exclusion zone or reduced-mobility card" is read as failed, and the refusal sentence quotes the check as if it passed. Nothing reaches the reduced-mobility tier. Upload says "1 added" while the line says "Updated".',
    fix: 'Evaluate the OR rule the same way for desk-made and employee-made requests and take HR reducedMobility into account; "Save, decide later" never auto-decides; a refusal names the condition that failed. Upload line status agrees with the summary. Add a test with the L-13 joiner.',
  },
  {
    id: 'U2', title: 'Future grants on the person page and in grant actions', size: 'M', area: 'contract/person.ts, engine/grantActions.ts, employee Book calendar', prio: 1,
    steps: ['D-09', 'D-21', 'L-06', 'L-12', 'H-02', 'L-11'],
    wrong: 'Grants that start later (the temporary medical grant from 14 Dec, 2027 PT subsidy, 2027 permits) are not in "Holds now", so a condition cannot be marked met and terms cannot be changed. A suspension stops at the current grant end and cannot reach January. End early refuses a backdate with a raw 400. The last-day preview says "1 grant ends" without naming it. Ines\'s calendar shows "my space" on days her long leave suspends. A leaver (29 Jan) stays on the 2027 waitlist after publish.',
    fix: 'Person page lists "Coming" grants beside "Holds now", with the same actions. Suspend and end can run over a renewal (2026 then 2027 grant of the same person). Date fields state the allowed range before Check. The leave preview names each grant and request. Book calendar reads suspended days. Publish (or the pre-publish check) leaves out or flags people whose last day falls in the period.',
  },
  {
    id: 'U3', title: 'Dead and one-way paths', size: 'M', area: 'employee Home, desk shell, carpool, inbox', prio: 1,
    steps: ['E-01', 'E-02', 'D-04', 'L-08', 'L-12', 'E-07', 'D-14', 'D-15', 'D-05', 'D-06'],
    wrong: 'Home "I am moving" and "New car" link to #/commute#… and stay on Home. The header "Log a call or e-mail" cannot pick a person. A second carpool invitee loses the Decline card once another passenger confirmed but still shows as invited. The last working day is only reachable from the Employees table. The "Messages to the desk" inbox row is not a link and there is no Threads tile. A follow-up call cannot be closed or linked to its request. A decided request is not found by e-mail search. A logged e-mail\'s file is not shown on the person page, and a new request cannot reuse the logged contact and its file.',
    fix: 'Fix the Home links (route to the commute sections); make the header picker selectable by mouse and Enter; keep the invitation open for every invitee until they answer or the crew fills; add "Last working day" to Do for; make inbox thread rows links and add the Threads tile; Close on follow-ups with an optional request link; search returns decided requests; show contact files in history and let New request start from an existing contact.',
  },
  {
    id: 'U4', title: 'Raw errors, keys and dates in front of people', size: 'M', area: 'shared error mapping, i18n, date formatting', prio: 1,
    steps: ['L-07', 'H-02', 'O-02', 'S-03', 'D-06', 'D-07', 'D-11', 'D-14', 'E-04', 'M-07', 'Q-02', 'O-01'],
    wrong: 'API errors shown verbatim ("POST /api/me/requests/:id/remind-carpool: 429 tooSoon … 2026-12-10T14:05:00.000Z", "lastDay must be…", "Group group-1: name.fr is required"). Raw keys: bikeInvoice, lhq-garage, Configuration rule keys and values. Dates as 2026-12-11 and 31.12.2026 inside sentences, "Granted: Granted:". The condition message is written in the employee\'s language into the English desk view. Wrong offer label "Monthly permit" on a temporary medical request; request ids R-W0001. Onboarding months in French in EN/DE.',
    fix: 'One error-to-sentence map per error code in every language (with local times); a lint test that no screen renders an ISO date or a known key; offer label from the offer name; condition text stored per language; config page shows rules in words only.',
  },
  {
    id: 'U5', title: 'Tell the employee what the desk did', size: 'S', area: 'notify(), employee Home and Requests', prio: 2,
    steps: ['D-12', 'E-12', 'E-03', 'D-16', 'D-07', 'D-08', 'L-08', 'L-09', 'L-10', 'E-08', 'E-10'],
    wrong: 'Releases and visitors made by the desk read as if the employee did them; no news when the desk approves an address; Daniel\'s card says 14 Dec was granted when it was refused; the condition never says what happens if the document does not arrive; no feedback after confirming a carpool; Sofia gets no mail when Léo leaves; nudges and the daily digest are not in the outbox; the visitor card has no visitor name.',
    fix: 'News for every desk action on someone\'s behalf ("the desk released 10 and 11 Dec for you"); address decision news; per-day outcome on quota cards; condition sentence includes the consequence; confirm and leave messages for crew members; every mail the tool would send (nudges, digests with send time) in the outbox; visitor name on the card.',
  },
  {
    id: 'U6', title: 'Closures that follow through', size: 'M', area: 'engine/closures.ts, occupancy, payroll (P6 leftovers)', prio: 2,
    steps: ['L-01', 'L-02', 'M-08'],
    wrong: 'An applied closure does not lower occupancy and no cell is marked closed; the impact finds no 2027 holders (January closure, what-if on Renens); the CHF 4 closure credit never reaches Payments or payroll; the news names the same car park instead of the pool or space to use.',
    fix: 'Occupancy subtracts applied closures for every view; impact reads grants that start later; the credit becomes a ledger line (closureCredit) shown in Payments with dates; the news names the pool or car park they move to and the credit.',
  },
  {
    id: 'U7', title: 'Payroll month, corrections and statements', size: 'M', area: 'engine/payroll.ts, desk Payroll, statements', prio: 2,
    steps: ['H-01', 'H-02', 'H-03', 'H-04', 'E-09', 'L-04', 'L-06'],
    wrong: '"Export changes" holds every line (914) and its total does not match the screen; no layout choice. After closing December, January cannot be opened so the correction is invisible, while the person history already shows the new December amount and the End early preview does not say it becomes a correction. Statement lines have no dates or rate; half-day credits appear as "2 days +CHF 6"; the release sentence says CHF 2 for every day; the year table does not split subsidies from credits and its column reads "R.FIN.CC".',
    fix: 'Changes-only file with the screen\'s totals and a layout picker; the month picker reaches the next open month; history shows the frozen amount plus the coming correction; previews say "December is closed: this is paid as a correction in January"; statement lines list days and rate (full, half); year table columns by kind with plain headers.',
  },
  {
    id: 'U8', title: 'Campaign reminders and price changes', size: 'S', area: 'contract/campaign.ts, offer versions (T7), what-if', prio: 2,
    steps: ['M-01', 'M-04', 'E-05', 'L-03'],
    wrong: 'A reminder goes out after requests closed with no warning, and the API sends it twice on a second call. A new offer version only applies to new requests: existing holders stay on the old price from 1 Jan and nobody is told; the version date defaults to today. What-if has one permit price for all car parks. The temporary medical form has no dates. The offer editor shows fields, not rules in words.',
    fix: 'Remind is blocked (or warned: "they would land at the end of the waitlist") after the close date, with a once-a-day limit in the API; a version can apply to current holders from a date and tells them (news + outbox); the date has no default; what-if prices per car park; dates on the temporary-need form; offer page leads with a "who, what, who decides" sentence.',
  },
  {
    id: 'U9', title: 'Onboarding that cannot finish wrong', size: 'S', area: 'desk Onboarding (T16), contract/onboarding.ts', prio: 3,
    steps: ['O-01', 'O-02'],
    wrong: 'New offers are closed by default and the review only says "No open offer"; the exclusivity group cannot be saved (name.fr required, one name field); "Create the 2027 round" makes a round with dates in the past; PT subsidy saved with no amount; no desk users step and the empty company still lists Demo SA\'s desk users; the review says "nothing blocks" after these.',
    fix: 'Open offers by default in onboarding or block the review; group name per company language; round dates from today; required amounts on subsidies; a desk users step; the review lists every failed save and past date.',
  },
  {
    id: 'U10', title: 'Occupancy and quota numbers that add up', size: 'S', area: 'occupancy, person page counts, setup save', prio: 3,
    steps: ['D-21', 'M-05', 'D-02', 'D-14', 'D-16', 'H-05', 'S-02'],
    wrong: 'Full day lower than a half day; used above the pool (239 + 13 released > 240, occasional 65 of 50); reduced-mobility pool counts a suspended space as used; a pool save with a feature conflict does nothing visible; person page "9 of 8 days" and "2 of 8" vs payroll 1 day; a granted extra quota day is eaten by the over-quota day already allowed; a joiner has payroll history before the first day; "Due this week 1" with zero in each kind.',
    fix: 'One occupancy rule per slot (full day = busier half) with a consistency test; save shows the conflict; person-page counts from the same source as payroll; quota increase says how many days are left after it; synth gives joiners no history before their first day; Due tile counts match its parts.',
  },
  {
    id: 'U11', title: 'Person page answers a call in one read', size: 'S', area: 'contract/person.ts, desk Person, reception wording', prio: 3,
    steps: ['D-01', 'D-02', 'D-03', 'D-22', 'X-01', 'Q-03', 'L-11', 'L-13'],
    wrong: 'First name alone ranks other people first and Enter opens the wrong one; permit requests show no year; no results date or tier in words; "See their app" shows different cards from the app; space search does not say whose space it is or who has it today; reception says "No permit" for a holder who released today; no start or leaving date or reduced mobility in the header; the persona picker shows raw tags (badPt).',
    fix: 'Rank exact first and last name matches and persona-free; year on every yearly request; "results on 14 Dec" and the tier rule in words in the one-line answer; "See their app" renders the employee components; space result names the holder and today\'s user; reception "holds a permit, released today"; header chips for start, leaving, reduced mobility.',
  },
];

export const decisions = [
  ['Price rise for current holders', 'Should a new offer version change the price of permits already granted from a date (and tell them), or only new requests? Run 3 shows only the latter exists (M-04).'],
  ['Reminders after the deadline', 'Block campaign reminders once requests are closed, or allow them with the "end of the waitlist" warning (M-01)?'],
  ['Welcome e-mail for joiners', 'The app shows a Welcome card, but a joiner who has not started will not open it. Send an e-mail on upload or N days before the first day (H-05)?'],
  ['Viewer role', 'Add a read-only viewer role (CSR, management) or keep finance read-only for that (X3)?'],
  ['Line manager confirmation', 'Still missing (X2). Keep out of the demo, or a confirm-by-link step for business needs?'],
  ['Usage data', 'No-shows and under-used permits need gate or check-in data (D10). Out of scope for the demo?'],
];
