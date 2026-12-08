#!/usr/bin/env python3
"""What a stage of the data update made, for the pipeline's page (deploy/pipeline).

  python3 pipeline-facts.py <stage> <directory being built>

Run by deploy/update-data.sh after each stage, in the data image, on the directory of the release
being built (raw/, build/, motis/, valhalla/). Prints one line of JSON:

  { "numbers": [{ "label", "value", "unit"? }],
    "files":   [{ "name", "bytes", "sha256"?, "modified", "from"? }],
    "tables":  [{ "title", "columns": [...], "rows": [[...]] }] }

The page shows these as they are: a new number here needs no change there. Nothing of this is
needed by the release: a stage whose facts cannot be read is shown without them.
"""
import csv
import hashlib
import io
import json
import os
import struct
import sys
import tarfile
import time
import zipfile

# Where each download comes from, as a reader would name it.
FROM = {
    "gtfs.zip": "opentransportdata.swiss, timetable of the coming year (GTFS)",
    "gtfs-2026.zip": "opentransportdata.swiss, timetable of the year ending (GTFS), its last days",
    "switzerland-raw.osm.pbf": "planet.osm.ch, Switzerland with its surroundings (OpenStreetMap)",
    "switzerland.osm.pbf": "the extracts merged, ways completed: what MOTIS and Valhalla read",
    "bike-and-car-parking.json": "opentransportdata.swiss, bike and car parking at stations",
}


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def a_file(path, name=None, sha=True, source=None):
    """One file as the page lists it; None when it is not there."""
    if not os.path.isfile(path):
        return None
    st = os.stat(path)
    name = name or os.path.basename(path)
    out = {"name": name, "bytes": st.st_size, "modified": iso(st.st_mtime)}
    if sha:
        out["sha256"] = sha256(path)
    source = source or FROM.get(name) or ("download.openstreetmap.fr, a French département beside Geneva" if name.startswith("extra-") else None)
    if source:
        out["from"] = source
    return out


def files(*found):
    return [f for f in found if f]


def tree_bytes(path):
    total = count = 0
    for d, _, names in os.walk(path):
        for n in names:
            try:
                total += os.path.getsize(os.path.join(d, n))
                count += 1
            except OSError:
                pass
    return total, count


def number(label, value, unit=None):
    return {"label": label, "value": value, **({"unit": unit} if unit else {})}


def rows_of(z, name):
    """Lines of a table of a GTFS archive, without its header; None when it has no such table."""
    try:
        with z.open(name) as f:
            n = sum(block.count(b"\n") for block in iter(lambda: f.read(1 << 20), b""))
    except KeyError:
        return None
    return max(n - 1, 0)


def gtfs(root):
    tables = ["agency.txt", "routes.txt", "trips.txt", "stops.txt", "stop_times.txt", "calendar.txt", "calendar_dates.txt", "transfers.txt"]
    rows, listed = [], []
    for name in ("gtfs.zip", "gtfs-2026.zip"):
        path = os.path.join(root, "raw", name)
        if not os.path.isfile(path):
            continue
        listed.append(a_file(path))
        with zipfile.ZipFile(path) as z:
            try:
                info = next(csv.DictReader(io.TextIOWrapper(z.open("feed_info.txt"), encoding="utf-8-sig")), {})
            except KeyError:
                info = {}
            day = lambda v: f"{v[:4]}-{v[4:6]}-{v[6:8]}" if v and len(v) == 8 else None
            rows.append([name, info.get("feed_version"), day(info.get("feed_start_date")), day(info.get("feed_end_date"))] + [rows_of(z, t) for t in tables])
    return {
        "files": listed,
        "tables": [{"title": "What the timetables hold", "columns": ["file", "version", "first day", "last day"] + [t[:-4].replace("_", " ") for t in tables], "rows": rows}],
    }


def osm(root):
    raw = os.path.join(root, "raw")
    names = sorted(n for n in os.listdir(raw) if n.endswith(".osm.pbf"))
    # The file everything is built from last.
    names.sort(key=lambda n: n == "switzerland.osm.pbf")
    return {"files": files(*(a_file(os.path.join(raw, n)) for n in names))}


def parking(root):
    out = {"files": files(a_file(os.path.join(root, "raw", "bike-and-car-parking.json")), a_file(os.path.join(root, "build", "parking.json"), source="what the sites read: car parks and bike parking by station"))}
    try:
        with open(os.path.join(root, "build", "parking.json"), encoding="utf-8") as f:
            sites = json.load(f).get("sites", [])
        out["numbers"] = [number("sites", len(sites))]
        kinds = {}
        for s in sites:
            k = s.get("kind") or s.get("type")
            if isinstance(k, str):
                kinds[k] = kinds.get(k, 0) + 1
        if 1 < len(kinds) <= 12:
            out["tables"] = [{"title": "Sites by kind", "columns": ["kind", "sites"], "rows": sorted(kinds.items(), key=lambda kv: -kv[1])}]
    except (OSError, ValueError):
        pass
    return out


def motis(root):
    data = os.path.join(root, "motis")
    total, count = tree_bytes(data)
    parts = []
    for n in sorted(os.listdir(data)):
        if n.startswith("config.yml"):
            continue
        p = os.path.join(data, n)
        if os.path.isdir(p):
            b, c = tree_bytes(p)
            parts.append([n + "/", b, c])
        else:
            parts.append([n, os.path.getsize(p), 1])
    parts.sort(key=lambda r: -r[1])
    # The ten biggest; the small ones as one line.
    if len(parts) > 11:
        rest = parts[10:]
        parts = parts[:10] + [["%d smaller ones" % len(rest), sum(r[1] for r in rest), sum(r[2] for r in rest)]]
    return {
        "numbers": [number("all of MOTIS's data", total, "bytes"), number("files", count)],
        # config.yml is left out: the release's own gets the shared-mobility contact later.
        "files": files(a_file(os.path.join(data, "tt.bin"), source="the timetable as MOTIS serves it")),
        "tables": [{"title": "What the import wrote (osr: the street graph; adr: the places typed; tiles: the map)", "columns": ["part", "bytes", "files"], "rows": parts}],
    }


def ids(root):
    out = {"files": files(a_file(os.path.join(root, "build", "trip-ids.tsv"), source="journey ids of the service alerts, for the real-time gateway"))}
    try:
        with open(os.path.join(root, "build", "trip-ids.tsv"), "rb") as f:
            out["numbers"] = [number("journeys", sum(block.count(b"\n") for block in iter(lambda: f.read(1 << 20), b"")))]
    except OSError:
        pass
    try:
        with open(os.path.join(root, "build", "release.json"), encoding="utf-8") as f:
            tt = json.load(f).get("timetables", {})
        out["tables"] = [{"title": "Timetables of the release", "columns": ["dataset", "version", "first day", "last day"], "rows": [[k, v.get("version"), v.get("firstDay"), v.get("lastDay")] for k, v in tt.items()]}]
    except (OSError, ValueError):
        pass
    return out


def valhalla(root):
    tar = os.path.join(root, "valhalla", "tiles.tar")
    out = {"files": files(a_file(tar, source="the road tiles, with the rush-hour speeds and the slopes"))}
    try:
        levels = {}
        with tarfile.open(tar) as t:
            for m in t:
                if m.isfile() and m.name.endswith(".gph"):
                    level = m.name.lstrip("./").split("/")[0]
                    n, b = levels.get(level, (0, 0))
                    levels[level] = (n + 1, b + m.size)
        out["numbers"] = [number("tiles", sum(n for n, _ in levels.values()))]
        names = {"0": "0: motorways and trunk roads", "1": "1: main roads", "2": "2: every street and path"}
        out["tables"] = [{"title": "Tiles by level", "columns": ["level", "tiles", "bytes"], "rows": [[names.get(k, k), n, b] for k, (n, b) in sorted(levels.items())]}]
    except (OSError, tarfile.TarError):
        pass
    return out


def drives(root):
    path = os.path.join(root, "build", "prisme-drives.json")
    out = {"files": files(a_file(path, source="the drive between every car park and the places around it"))}
    try:
        with open(path, encoding="utf-8") as f:
            out["numbers"] = [number("car parks", len(json.load(f)))]
    except (OSError, ValueError):
        pass
    return out


def walks(root):
    path = os.path.join(root, "build", "prisme-walks.bin")
    out = {"files": files(a_file(path, source="the walk between every hectare and the stops around it"))}
    try:
        with open(path, "rb") as f:
            head = f.read(8)
            if head[:4] == b"PWK1":
                h = json.loads(f.read(struct.unpack("<I", head[4:])[0]))
                out["numbers"] = [number("hectares", h.get("cells")), number("places with stops", h.get("places")), number("walks", h.get("pairs")), number("car parks", len(h.get("points") or {})), number("longest walk kept", h.get("maxMin"), "min")]
    except (OSError, ValueError, struct.error):
        pass
    return out


def release(root):
    """The release as it will be served: every file at its top, and the whole of it."""
    total, count = tree_bytes(root)
    listed = [a_file(os.path.join(root, n), sha=False) for n in sorted(os.listdir(root)) if n != "config.yml"]
    return {"numbers": [number("the release", total, "bytes"), number("files", count)], "files": files(*listed)}


STAGES = {"gtfs": gtfs, "osm": osm, "parking": parking, "motis": motis, "ids": ids, "valhalla": valhalla, "drives": drives, "walks": walks, "assemble": release}

if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in STAGES:
        sys.exit(__doc__)
    print(json.dumps(STAGES[sys.argv[1]](sys.argv[2]), ensure_ascii=False, separators=(",", ":")))
