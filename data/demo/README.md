# Pendular demo data

Every file here has one shape, defined in `packages/parking/src/fixtures.ts` (domain types in
`packages/parking/src/types.ts`). `data/demo/synth.ts` writes synthetic files; the environment
thread (W1) replaces them with recorded files of the same shape, one pull request per file group.
Each file carries a header: `source` (`"synthetic"` or `"recorded"`), `generatedAt`, `generator`,
optional `notes`. Fields added later are optional.

| File | Type | What |
|---|---|---|
| `company.json` | `CompanyFile` | Demo SA: company and settings, 2 sites, car parks, pools, the 11 offers (a yearly permit per site, a motorbike day ticket), exclusivity group, tier policies (one per site, plus the daily one), desk users, demo "today" |
| `employees.json` | `EmployeesFile` | 1,200 staff, geocoded, plus `personas` (persona id to employee id) |
| `employment.json` | `EmploymentFile` | HR first and last working days (T13): three leavers and three joiners, merged into `Employee.employment` by the loaders (`withEmployment`) |
| `fleet.json` | `FleetFile` | F0: 16 pool vehicles (8 cars, 2 vans, 6 bikes) over the two sites and 13 places (customers, suppliers, events, the other site); made by `fleet.ts`. F1 adds blocks, bookings, damage, trips, claims, passes and licences |
| `business-trips/<fromId>--<placeId>.json` | `BusinessTripFile` | F0 format, F3 records: Paths answers out and back for a trip for work, with car and bike and NOVA fares per connection |
| `profiles.json` | `ProfilesFile` | What employees declare (K5): vehicles and carpool profiles, merged into `Employee.vehicles` / `Employee.carpool` by the loaders (`withProfiles`) |
| `commutes.json` | `CommutesFile` | One `CommuteRecord` per employee and site |
| `hectares-<siteId>.json` | `HectaresFile` | Prism layers for one site, columnar |
| `prism-<siteId>.json.gz` | `PrismFile` | Prism's whole field of one site (gzip, wire format), recorded by `record.ts hectares`; draws the climate report's site access pages. Missing = the older access tables |
| `trips/<persona>-<date>.json` | `TripFile` | A Paths `TripsAnswer`, home to site, arriving by the window start |
| `pareto/<persona>.json` | `ParetoFile` | Pareto's `CompareResult` for the persona |
| `seed.json` | `SeedFile` | Light starting state (requests, grants, the 2027 yearly round of each site, bookings, releases, survey, carpool crews) until the parking API seeds its own |

## employees.json (for W1's staff list)

```jsonc
{
  "source": "synthetic",            // "recorded" once W1 writes it
  "generatedAt": "2026-12-09T12:00:00+01:00",
  "generator": "data/demo/synth.ts v1",
  "companyId": "demo-sa",
  "personas": { "badPt": "E-0001", "couldSwitch": "E-0002", "reducedMobility": "E-0003",
                "earlyShift": "E-0004", "carpool": "E-0005", "cyclist": "E-0007" },
  "employees": [{
    "id": "E-0001",                 // pseudonymous HR id, E-0001..E-1200
    "firstName": "Ines", "lastName": "Bovet",
    "email": "ines.bovet@demo-sa.ch",
    "language": "fr",               // fr | de | it | en
    "siteId": "lausanne-hq",        // lausanne-hq | renens
    "department": "R&D", "costCentre": "CC-410",
    "contractPct": 80,
    "workPattern": { "weekdays": ["mon","tue","wed","thu","fri"], "start": "08:00", "end": "17:00", "shiftId": "early" /* optional */ },
    "home": {
      "address": "Route de Bercher 12", "postcode": "1040", "town": "Villars-le-Terroir",
      "location": { "lat": 46.6377, "lon": 6.6378 },   // absent when geocoding failed
      "quality": "exact",          // exact | street | locality | failed
      "geocoder": "swisstopo"       // swisstopo | motis | pelias | desk | synthetic
    },
    "hr": { "grade": "G7", "seniorityYears": 6, "hiredOn": "2020-03-01", "onCall": false, "shiftWork": false, "companyCar": false },
    "declared": { "dependants": 2, "plates": ["VD 482 117"] },   // reducedMobility?, carpoolPartnerIds?, businessCarUse?
    "persona": "badPt"              // only on the six personas
  }]
}
```

Departments: Finance, HR, IT, R&D, Sales, Operations, Logistics, Legal, Marketing. Sites:
`lausanne-hq` (Avenue de la Gare 10, Lausanne) and `renens` (Rue du Simplon 5, Renens); about
950 and 250 people. Shift ids: `early` (06:00), `late` (14:00), `night` (04:30), Logistics at
Renens mostly. A few addresses with quality `locality` or `failed` feed the desk's fix queue.
No real people: names are invented, addresses may be real building addresses.

## Making the files

`pnpm demo:synth` writes every file (about 4 MB) from `synth.ts`, deterministically; it never
overwrites a file whose header says `"source": "recorded"`. A test checks the synthetic files on
disk match the generator, so edit `synth.ts`, not the JSON. The synthetic commute figures are a
model of straight-line distance and plausible speeds, not routing; the personas' figures are set by
hand to match the mockups. `seed.json`'s 2027 round is a naive tier pass so the screens have a
result; the allocation engine (W2) computes the real one.

## Mock mode and the API

- Both sites with `?mock=1` answer every contract route in the browser from these files
  (`packages/parking/src/contract/fixtureApi.ts`), with no server. `?mock=0` turns it off.
- `pnpm dev:parking` starts the parking API (:8789), which answers the same routes from the same
  files until W3 brings the real store, plus the desk (:5177) and employee (:5178) sites.

## What the seed keeps true

`packages/parking/test` and `apps/parking-api/test/consistency.test.ts` check these, so a change
to `synth.ts` or `apps/parking-api/src/seed.ts` that breaks one fails the tests:

- Car park totals are the sums of their pools; no pool holds more permits than spaces on any day.
- Nobody holds or asks for two main commute benefits (permit, carpool, PT subsidy, budget) over the
  same days; a bike subsidy at most once every 3 years.
- The 2027 round has run but is not published: its requests are `submitted` (Marco `needsCheck`)
  with no placement; only requests the offer accepts are in it, so the round list and page agree.
- Sites (10 Dec): one yearly permit offer and one yearly round per site (`round-yearly-2027-lhq`,
  `round-yearly-2027-renens`, 78 requests for 61 spaces; the 2026 rounds the same); every round
  names its site; nobody asks for, holds or books a car park of another site (`sites.test.ts`).
- Motorbikes: riders at HQ book day tickets in the motorbike pool (a request a week in December,
  granted at once, never over its 10 spaces, never on a day they hold a space).
- Dataset rebuild (10 Dec, `apps/parking-api/test/demo-rebuild.test.ts`):
  - **Carpool crews:** besides Sofia's forming crew, four crews run at HQ (CREW-0002 to CREW-0005).
    Their drivers held a 2026 permit that is now their carpool permit (`lhq-garage-carpool`, CHF 55).
    One crew rides all year. The 7-seat car started in March and a fourth passenger joined in June.
    In one crew a passenger left on 20 Nov. One driver is alone since 25 Nov, in the grace period
    until 25 Dec. A passenger who joined after 1 January gave up what they held the day before.
    Running crews renewed for 2027 in November (`R-CREW-000N-2027`). Crew members are not in the
    2027 permit round (except the driver in the grace period) and do not ask for days.
  - **Daily rounds:** every working day from 1 to 9 Dec has a published daily round per car park,
    `round-daily-<date>` (HQ garage) and `round-daily-<date>-renens-lot`. The engine ran each round
    at 15:00 the working day before. Requests are `R-daily-<date>[-renens-lot]-<employee>` and
    bookings `B-<round>-<employee>`. HQ asks more than it has room for, so each HQ round keeps a
    short waitlist. Released days, and yearly and carpool spaces nobody holds that day, go to the
    round. Solo drivers only get carpool spaces the crews leave free. The only day bookings with
    no round are the Renens shift slots and Nina's day, booked first come after the round.
    Tomorrow has an open round at both sites.
  - **Renens 2026 permits fit their pools:** the lot takes as many as its standard spaces (36);
    EV drivers would take the charging spaces. P+Rail takes 20. The 4 left over wait on the 2026
    waitlist, with no subsidy instead. They book days.
- Appeals follow a published decision (Camille appeals her 2026 waitlist place); a refused appeal
  leaves the person on the waitlist.
- No request or booking on a weekend, car parks on the employee's site, one space a day per person,
  no granted occasional day after the demo's today (those wait for their 15:00 round).
- The address to fix belongs to someone whose address really failed to geocode.
- Daniel (E-0019) has used 7 of his 8 December days; tomorrow is in the round, two more days wait
  for the desk as Quota.
- Space types and carpool (K5, `packages/parking/test/demo-k5.test.ts`): every declared plate is a
  vehicle; one 7-seat car; EV wishes only with an EV or plug-in hybrid; pool feature counts fit
  their pools and car park totals stay 360 / 70 / 20 / 20; accessible pools are restricted to
  reduced mobility; every opted-in passenger matches an opted-in driver; nobody in Sofia's crew
  asks for a 2027 permit.

## Space types and carpool (K5)

What employees declare (vehicles, carpool opt-in) is a model of its own, apart from the HR staff
list: `synth.ts` writes `profiles.json` with `profiles.ts` on the staff and car routes on disk, and
`loadFixtures` and the browser mock merge it into each `Employee` (`withProfiles` in
`packages/parking/src/fixtures.ts`). `synth.ts` also adds pool features, needs and wishes, and the crew.

- **Vehicles:** one per declared plate: 75 EV, 48 plug-in hybrid, the rest cars; 11 motorbikes
  (riders with no car, and a few drivers who also ride). Personas drive cars. Margaux Rey (E-0271,
  Eysins) has the one 7-seat car and offers 4 seats.
- **Pools:** `purpose` and `features` on every pool; categories and totals unchanged until K1
  moves the round to purposes. HQ garage: 240 yearly (all covered, 6 wide), 12 EV (11 kW, -2/001
  to -2/012), 8 accessible (-1/001 to -1/008, 2 with a charger, restricted to reduced mobility,
  unused ones kept and bookable daily by people with the need first), 10 motorbike, 4 EV among
  the occasional and 2 among the visitor spaces (22 kW). Renens lot: 4 EV and 2 wide among the
  yearly, 2 accessible; P+Rail: 2 EV. No rule field says "drives an EV" yet, so `dailyFirst` is
  set for accessible spaces only.
- **Carpool profiles:** 25 people opted in at HQ, on two corridors: north (Gros-de-Vaud, 12 people:
  Poliez, Bottens, Thierrens, Vuarrens, Echallens, Cugy, Le Mont) and west (La Côte, 13: Eysins,
  Gland, Gimel, Rolle, Morges, Denges, St-Prex). 8 drive, 8 only ride, 9 say either; each rider matches at least one driver with
  insights `pickUp()` (on the way and nearer the site, detour within 10 min or 15 %, arrival and
  departure within 15 min). Windows come from the work pattern; pick-up is home. Of the persona and
  mockup names (E-0001 to E-0020) only Sofia and Léo opt in, and nobody opted in shares a first
  name with them.
- **Sofia's crew (`seed.crews`, CREW-0001):** Sofia drives (VD 771 204, 5 seats, offers 3) on her
  carpool request (R-01028, `crewId`), still waiting in the inbox. She invited Léo by work email on
  5 Dec and Maxime Blanc (E-0404, Bottens, on her way: no detour) from her matches on 7 Dec; neither
  has answered, so the crew is `forming`. The first to confirm gets the crew granted (K2). Maxime rides instead of asking for a 2027 permit,
  so the draft round has one request less (Léa 96th on its draft waitlist since the 10 Dec seed).
  The request keeps T3's `carpool.partners` (Léo unconfirmed) until K2 removes that model.
- **2027 requests:** `needs.reducedMobility` for declared reduced mobility, `wishes.ev` for 4 in 5
  EV or plug-in hybrid drivers (44 requests), `wishes.carParkPrefs: ['lhq-garage']`.

### Usability script lines that change (run 3)

- A7-01 (Sofia, Requests): after K2, the card lists Léo and Maxime B., both not answered; Remind
  goes to both.
- A7-02 / A7-03: Léo still reads and confirms the invitation; after K2 his confirmation grants
  Sofia's carpool permit at once (driver pays the carpool rate, no split) and Maxime stays invited.
  Optional extra step: as Maxime Blanc (`?as=E-0404`), confirm too and join the granted crew.
- A1-05: "Sofia's pending carpool" in the pre-publish check waits on Léo and Maxime.
- New, for K3: Sofia, Commute: her profile is on, 3 seats offered; her matches include Léo and
  Maxime as "first name + initial, area, detour" (Bottens, no detour). Margaux Rey (E-0271):
  7-seat car, 4 seats offered on the west corridor.
- New, for K3: Mélanie Duc (E-0013) drives an EV; her 2027 request wishes for a charger.
- New, for K4: HQ garage setup shows the features above; the round's assignment lists the EV wishes
  (44 for 12 + 2 EV spaces) and the desk's crews list shows CREW-0001.


## Leavers and joiners (T13)

HR dates are not in the recorded staff list: `synth.ts` writes `employment.json` with
`employment.ts`, picked on the seed (hashes of ids, never E-0001 to E-0020), and applies each last
day to the seed with the engine's `leaverEffects` (the same function the API and the mock run;
the 2027 draft round runs without the closed request).

| Who | Dates | In the seed |
|---|---|---|
| Léa Thévenaz (E-0157, Corcelles-le-Jorat) | leaves Fri 18 Dec 2026 | 2026 permit at the HQ garage ends 18 Dec (fee 18/31 in December); her 2027 request is closed ("Closed: your last working day is…"); no 2026 waitlist, so her space goes to the daily rounds from 21 Dec (K1) |
| Margaux Despland (E-0152, Puidoux) | leaves Fri 29 Jan 2027 | on the 2027 draft waitlist; her request is cut to 1–29 Jan; the pre-publish check lists her under "people leaving during the period" |
| Loïc Favre (E-0047, Lausanne) | leaves Thu 17 Dec 2026 | 2026 PT subsidy ends 17 Dec: December payroll pays 17/31 of a month (basis "…, 17/31 days") |
| Julie Perret (E-0655, Echarlens, 37 km) | starts Mon 4 Jan 2027 | nothing yet; a permit request now is late: starts 4 Jan, end of the 2027 waitlist (number 130) |
| Léa Rossier (E-0612, Bussigny, good PT) | starts Mon 11 Jan 2027 | nothing yet; the PT subsidy runs from 11 Jan; days before 11 Jan cannot be booked (409 notEmployed) |
| Nadia Morel (E-0745, Moudon) | starts Mon 18 Jan 2027 | nothing yet; invited to the survey until 17 Feb 2027 |

### Usability script steps (run 3)

- T13-01 (desk, A6 Staff): chips "Joining" (3) and "Leaving" (3); each row shows "Starts 4 Jan" /
  "Leaves 18 Dec". Léa Thévenaz's panel: permit "ended 18 Dec", 2027 request closed.
- T13-02 (desk, A3 2027 round): Publish… The check lists Margaux Despland under people leaving
  during the period (last day 29 Jan). Publish.
- T13-03 (desk, A6 Staff): open a 2027 permit holder (not a story person), Last working day =
  26 Feb 2027, "See what changes" (permit ends, space at the HQ garage free from 27 Feb), then
  "Set the last day": the first on the 2027 waitlist gets the space from 27 Feb (link to the request).
- T13-04 (employee, `?as=` the promoted person): Requests shows "A space comes free: it is yours
  from Sat 27 Feb 2027", no name of the leaver.
- T13-05 (employee, `?as=E-0655` Julie Perret): Home says her first day; Offers, yearly permit:
  the request is late, number 130 on the waitlist, from 4 Jan. Survey: welcome survey, open until 3 Feb.
- T13-06 (desk, A6 Upload): paste the staff list without one person, tick "whole staff list", last
  day 15 Jan, Check: "Nobody joins, 1 leaves" with what they hold; Send applies it.
- T13-07 (desk, A8 Finance, December): Loïc Favre's PT subsidy line reads "…, 17/31 days".

### Follow-ups after K1 and K2 merge

- Done (10 Dec): one yearly round per site, with `siteId`. Still to do: name tiers by `poolPurposes`
  instead of pool ids (K1 asked for it).
- Fold the `reducedMobility` and `ev` pools into `features` of the yearly pool ("240 of which 8
  accessible and 12 EV") once K1's assignment pass reads features; totals stay the same.
- `lhq-garage-ev` has `unusedGoesTo: { ev: 'daily' }`, so EV spaces nobody holds join the daily
  round (with K1, 62 to 74 daily spaces at HQ on 10 Dec): confirmed by Cyprien (9 Dec), who wants
  the same for unused carpool spaces and anything not asked for by the daily round time (K1).

### B8 (run 4 Y12, AG7): demo data checks

- **Nothing dated after today** (Wed 9 Dec 2026): `createdAt`, decisions, appeals, messages and
  claim decisions are on or before today. Only what is planned can be later (bookings, releases'
  days, trips, blocks); a release made for a later day is dated the working day before today.
- **Visitors** (`bookings` with `visitor`): an invented name and company, a made-up plate in the
  Vaud format (none on some), and an arrival time on most (`Booking.arrival`, "HH:MM").
  Placeholders show `VD 000 000`, never a plate a real person could hold.
- **Languages:** tool texts (offers, tiers, policies, decision sentences, claim titles via
  `ExpenseClaim.title`) have fr/en/de/it. What a person typed stays in their language (Camille's
  appeal and the desk's call notes are in French; trip purposes in the traveller's language).
- **Address stories (AG7, not personas):** Valérie Girard (E-0408, Rue de la Broye 3, 1530 Payerne)
  has a pin in Yverdon from the HR file's geocoder (`seed.homes`, `farFromTownKm` 17) and a
  correction she sent on 8 Dec waiting for the desk (AC-B8-PIN, `needsDesk: ['pinMoved']`).
  Anna Meier (E-0059, Préverenges, post box only) has an open ask from the desk (AA-B8-POSTBOX, due 14 Dec). Manon Monod
  (E-0312) had "Rue du Lacc 103" in the HR file; the desk corrected it on 3 Dec (AC-B8-TYPO, approved).
  `seed.homes` replaces homes from the recorded employees.json in the API and the mock.
