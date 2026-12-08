#!/usr/bin/env python3
"""Writes release.json: what a data release was built from, for /api/health/data to show.

  python3 write-release.py <raw dir> <release.json>

Run by deploy/update-data.sh in the data container, after the downloads. Reads feed_info.txt of
each timetable (its version and days) and takes the rest from the environment:
RELEASE_STAMP (the release's name), RELEASE_MOTIS (MOTIS version), RELEASE_PRISME and
RELEASE_SHARED (non-empty: the release has Prisme's data, the shared-mobility feed).
"""
import csv
import io
import json
import os
import sys
import time
import zipfile


def feed_info(path):
    """feed_version and the days of a GTFS archive; None when the file is not there or says nothing."""
    try:
        with zipfile.ZipFile(path) as z:
            rows = list(csv.DictReader(io.TextIOWrapper(z.open("feed_info.txt"), encoding="utf-8-sig")))
    except (OSError, KeyError, zipfile.BadZipFile):
        return None
    if not rows:
        return None
    r = rows[0]
    day = lambda v: f"{v[:4]}-{v[4:6]}-{v[6:8]}" if v and len(v) == 8 else None
    return {"version": r.get("feed_version") or None, "firstDay": day(r.get("feed_start_date")), "lastDay": day(r.get("feed_end_date")), "publisher": r.get("feed_publisher_name") or None}


def fetched(path):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(os.path.getmtime(path))) if os.path.exists(path) else None


def main(raw, out):
    env = os.environ
    timetables = {}
    for name, file in (("ch", "gtfs.zip"), ("ch26", "gtfs-2026.zip")):
        info = feed_info(os.path.join(raw, file))
        if info:
            timetables[name] = {**info, "fetchedAt": fetched(os.path.join(raw, file))}
    release = {
        "stamp": env.get("RELEASE_STAMP") or None,
        "builtAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "motis": env.get("RELEASE_MOTIS") or None,
        "prisme": bool(env.get("RELEASE_PRISME")),
        "sharedMobility": bool(env.get("RELEASE_SHARED")),
        "timetables": timetables,
        "streetsFetchedAt": fetched(os.path.join(raw, "switzerland.osm.pbf")),
        "parkingFetchedAt": next((t for t in (fetched(os.path.join(raw, f)) for f in sorted(os.listdir(raw)) if "parking" in f.lower()) if t), None) if os.path.isdir(raw) else None,
    }
    with open(out, "w", encoding="utf-8") as f:
        json.dump(release, f, indent=1)
        f.write("\n")
    read = ", ".join("%s %s" % (k, v["version"]) for k, v in timetables.items())
    print("release.json: " + (read or "no timetable read"))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
