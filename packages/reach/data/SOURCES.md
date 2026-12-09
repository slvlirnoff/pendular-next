# Data of the reach engine

Both files follow the hectares of the engine's density file
(`packages/engine/data/density/density-1km.json`), in its order: build them again when it changes.

## `ages.json`: residents by age

Built by `data/scripts/build-ages.py` from the hectare file of STATPOP 2025, the one the density
file is built from (`packages/engine/data/density/SOURCES.md`).

## `commuters.json`: who works in a municipality, by municipality of home

Built by `data/scripts/build-commuters.py` (`python3 -I`, no library needed) from two files of the
Federal Statistical Office (BFS), expected in `data/raw/commuters/` (git-ignored):

| What | Dataset | State | File used |
|---|---|---|---|
| Employed persons by commune of residence and of work | "Erwerbstätige nach Wohn- und Arbeitsgemeinde, 2014, 2018 und 2020" (register linkage AHV, STATPOP, STATENT) | year 2020, communes as on 18.10.2020 | `commuters.csv`: https://dam-api.bfs.admin.ch/hub/api/dam/assets/27885394/master |
| Municipal boundaries | "Generalisierte Gemeindegrenzen: Geodaten" | 18.10.2020 | `g1g20_10182020.shp` and `.dbf` from the folder `ggg_2020-LV95/shp/` of https://dam-api.bfs.admin.ch/hub/api/dam/assets/14776419/master (zip) |

- 2020 is the latest year published by commune (checked in December 2026); later years exist by
  district only ("Pendlermatrix auf Bezirksebene", from the structural survey).
- The perspective of the commune of work is read: for each commune of work, the communes of
  residence of at least 5 of its workers. The rest (6.6 % of the 4.28 million employed) is
  grouped per canton under "other communes" and cannot be placed. People living abroad are not in
  the registers: no cross-border commuters.
- A hectare belongs to the commune whose outline holds its centre (367,930 hectares); 475 just
  outside every outline take the commune of the nearest hectare within 500 m; 14 have none.
- Communes merged since 2020 are counted as they were then, in figures and in names.

Terms of use of both: `OPEN-BY`, "Open use - Must provide the source". Attribution to use:
"Source: Federal Statistical Office (BFS), employed persons by commune of residence and work 2020;
generalised municipal boundaries 2020".
