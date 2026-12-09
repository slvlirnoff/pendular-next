# Pendular demo data

Every file here has one shape, defined in `packages/parking/src/fixtures.ts` (domain types in
`packages/parking/src/types.ts`). `data/demo/synth.ts` writes synthetic files; the environment
thread (W1) replaces them with recorded files of the same shape, one pull request per file group.
Each file carries a header: `source` (`"synthetic"` or `"recorded"`), `generatedAt`, `generator`,
optional `notes`. Fields added later are optional.

| File | Type | What |
|---|---|---|
| `company.json` | `CompanyFile` | Demo SA: company and settings, 2 sites, car parks, pools, the 9 offers, exclusivity group, tier policy, desk users, demo "today" |
| `employees.json` | `EmployeesFile` | 1,200 staff, geocoded, plus `personas` (persona id to employee id) |
| `commutes.json` | `CommutesFile` | One `CommuteRecord` per employee and site |
| `hectares-<siteId>.json` | `HectaresFile` | Prism layers for one site, columnar |
| `trips/<persona>-<date>.json` | `TripFile` | A Paths `TripsAnswer`, home to site, arriving by the window start |
| `pareto/<persona>.json` | `ParetoFile` | Pareto's `CompareResult` for the persona |
| `seed.json` | `SeedFile` | Light starting state (requests, grants, the 2027 round, bookings, releases, survey) until the parking API seeds its own |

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
- Appeals follow a published decision (Camille appeals her 2026 waitlist place); a refused appeal
  leaves the person on the waitlist.
- No request or booking on a weekend, car parks on the employee's site, one space a day per person,
  no granted occasional day after the demo's today (those wait for their 15:00 round).
- The address to fix belongs to someone whose address really failed to geocode.
- Daniel (E-0019) has used 7 of his 8 December days; tomorrow is in the round, two more days wait
  for the desk as Quota.
