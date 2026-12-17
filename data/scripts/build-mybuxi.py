#!/usr/bin/env python3
"""
mybuxi Gotthardregion: its fare zones and its virtual stops ("Haltepunkte"), as mybuxi publishes
them on mybuxi.ch/gotthardregion (an uMap, "mybuxi Haltepunkte Gotthard", map 101053 on
umap.openstreetmap.de, and the zone plan "Unsere Haltepunkte", 01/2025).

    build-mybuxi.py OUT.json [GTFS.zip]

Writes data/mybuxi/gotthard.json, read by
  - data/scripts/build-flex.py: the shuttle of the GTFS-Flex feed then picks up and drops off at
    these stops (a location group) instead of anywhere in the polygon odv_31;
  - the mybuxi mock (apps/partners) and Plaza (apps/plaza-api), through @pareto/osdm/mybuxi:
    the stops a ride is booked from and to, and the zones its fare counts.
With GTFS.zip (the Swiss timetable), a stop at a station gets the station's number (UIC).

The fare: CHF 8 for one zone, CHF 5 for each further zone (tariff from 16.12.2023). mybuxi does not
say how zones are counted on a ride; here, every zone the road goes through counts, by the road
links between the zones (NEXT, read from the zone plan: the zones are apart, with the road between).
"Sommerzone": served only outside the winter closure (SUMMER).
"""
import io
import json
import math
import re
import sys
import unicodedata
import urllib.request
import zipfile
import csv

MAP = "https://umap.openstreetmap.de/de/map/101053/geojson/"
LAYER = "https://umap.openstreetmap.de/de/datalayer/101053/{id}/"
UA = "pareto-data-pipeline"

# The road links between the zones (zone plan "Unsere Haltepunkte"): a ride from one zone to
# another goes through the zones between.
NEXT = {
    "andermatt-hospental": ["goeschenen", "realp-zumdorf", "naetschen", "unteralp", "gotthardmaetteli"],
    "unteralp": ["vermigelboden"],
    "naetschen": ["oberalppass"],
    "goeschenen": ["wassen"],
    "wassen": ["meien", "gurtnellen"],
    "meien": ["sustenpass"],
    "realp-zumdorf": ["tiefenbach"],
    "tiefenbach": ["furkapass", "witenwassern"],
    "gotthardmaetteli": ["gotthardpass"],
}
# Zone plan: "* Sommerzone: Bedienung nur ausserhalb der Wintersperre". Vermigelboden is red on
# the map and starred on the plan, though its name on the map has no "(Sommerzone)".
SUMMER_EXTRA = {"vermigelboden"}
# Not for the public.
SKIP = re.compile(r"NUR F[ÜU]R|MITARBEITER", re.I)  # staff-only stops (ASA/ASS)
# Summer zones run in mybuxi's summer season: "Hochsaison 1. Juni – 18. Oktober" (2026). MM-DD.
SUMMER_SEASON = {"from": "06-01", "to": "10-18"}


def get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def slug(s: str) -> str:
    s = s.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("Ä", "Ae").replace("Ö", "Oe").replace("Ü", "Ue")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def zone_id(name: str) -> str:
    n = re.sub(r"\(Sommerzone\)", "", name).replace("Zone ", "").strip()
    return slug(n).replace("-", "-")


def in_ring(lon: float, lat: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def metres(a: tuple, b: tuple) -> float:
    return math.hypot((a[1] - b[1]) * 111_320, (a[0] - b[0]) * 111_320 * math.cos(math.radians(a[1])))


def edge_m(p: tuple, ring: list) -> float:
    """Distance from a point to a ring, metres (flat)."""
    best = float("inf")
    kx = 111_320 * math.cos(math.radians(p[1]))
    ky = 111_320
    px, py = p[0] * kx, p[1] * ky
    for i in range(len(ring) - 1):
        ax, ay = ring[i][0] * kx, ring[i][1] * ky
        bx, by = ring[i + 1][0] * kx, ring[i + 1][1] * ky
        dx, dy = bx - ax, by - ay
        t = 0 if dx == dy == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
        best = min(best, math.hypot(px - ax - t * dx, py - ay - t * dy))
    return best


def stations(gtfs: str) -> list[tuple[str, str, float, float]]:
    """Stations (location_type 1, or stops without a parent) of the Gotthard area: (uic, name, lon, lat)."""
    out = []
    seen = set()
    with zipfile.ZipFile(gtfs) as z:
        text = z.read("stops.txt").decode("utf-8-sig")
    for r in csv.DictReader(io.StringIO(text)):
        lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
        if not (8.38 <= lon <= 8.72 and 46.53 <= lat <= 46.78):
            continue
        # The station, by its number (DiDok); the bus stops are 85114xx and the like, the stations
        # of the railways 85050xx-85051xx (SBB, MGB).
        uic = r.get("didok") or ""
        if uic.isdigit() and len(uic) == 7 and uic.startswith("8505") and uic not in seen:
            seen.add(uic)
            out.append((uic, r["stop_name"], lon, lat))
    return out


def main() -> None:
    out = sys.argv[1]
    gtfs = sys.argv[2] if len(sys.argv) > 2 else None
    meta = get(MAP)
    layers = {l["properties"]["name"]: l["id"] for l in meta["properties"]["datalayers"]}
    zones_fc = get(LAYER.format(id=layers["Zonen"]))
    stops_fc = get(LAYER.format(id=layers["Haltepunkte"]))

    zones = []
    for f in zones_fc["features"]:
        name = f["properties"]["name"]
        zid = zone_id(name)
        ring = f["geometry"]["coordinates"][0]
        ring = [[round(x, 6), round(y, 6)] for x, y, *_ in ring]
        summer = "Sommerzone" in name or zid in SUMMER_EXTRA
        clean = re.sub(r"\s*\(Sommerzone\)", "", name).replace("Zone ", "").strip()
        zones.append({"id": zid, "name": clean, "summer": summer, "polygon": {"type": "Polygon", "coordinates": [ring]}})
    ids = {z["id"] for z in zones}
    links = {z: set() for z in ids}
    for a, bs in NEXT.items():
        for b in bs:
            assert a in ids and b in ids, (a, b)
            links[a].add(b)
            links[b].add(a)
    for z in zones:
        z["next"] = sorted(links[z["id"]])
    zones.sort(key=lambda z: (z["summer"], z["name"]))

    st = stations(gtfs) if gtfs else []
    stops = []
    seen = set()
    for f in stops_fc["features"]:
        p = f["properties"]
        name = re.sub(r"\s+", " ", (p.get("Name") or p.get("name") or "").strip()).replace(" - ", ", ", 1)
        if not name or SKIP.search(name):
            continue
        lon, lat = f["geometry"]["coordinates"][:2]
        inside = [z for z in zones if in_ring(lon, lat, z["polygon"]["coordinates"][0])]
        # A few stops sit on the zone's edge, just outside it: the nearest zone.
        zone = inside[0] if inside else min(zones, key=lambda z: edge_m((lon, lat), z["polygon"]["coordinates"][0]))
        sid = slug(name)
        while sid in seen:
            sid += "-2"
        seen.add(sid)
        stop = {"id": sid, "name": name, "lat": round(lat, 6), "lon": round(lon, 6), "zone": zone["id"]}
        # A stop at a station: the station's number, when the station is within 150 m.
        if re.search(r"Bahnhof(?!strasse)", name) and st:
            uic, sname, slon, slat = min(st, key=lambda s: metres((lon, lat), (s[2], s[3])))
            if metres((lon, lat), (slon, slat)) <= 150:
                stop["uic"] = uic
                stop["station"] = sname
        stops.append(stop)
    stops.sort(key=lambda s: (s["zone"], s["name"]))

    doc = {
        "source": "mybuxi.ch/gotthardregion: uMap 'mybuxi Haltepunkte Gotthard' (umap.openstreetmap.de map 101053, layers Zonen and Haltepunkte) and the zone plan 'Unsere Haltepunkte' (01/2025)",
        "fetched": __import__("datetime").date.today().isoformat(),
        "tariff": {
            "source": "https://mybuxi.ch/gotthardregion/ (Tarife ab 16.12.2023)",
            "single": {"first": 800, "further": 500},
            "week": {"first": 6000, "further": 3500},
            "month": {"first": 9000, "further": 6000},
            "tenRides": {"price": 5500, "fieldsPerZone": 1},
            "freeUnder": 12,
            "halfUnder": 16,
            "counting": "every zone the road goes through (assumption: mybuxi does not say)",
        },
        "summerSeason": SUMMER_SEASON,
        "zones": zones,
        "stops": stops,
    }
    with open(out, "w", encoding="utf-8") as o:
        json.dump(doc, o, ensure_ascii=False, indent=1)
        o.write("\n")
    print(f"{len(zones)} zones ({sum(z['summer'] for z in zones)} summer), {len(stops)} stops, {sum('uic' in s for s in stops)} at stations")


if __name__ == "__main__":
    main()
