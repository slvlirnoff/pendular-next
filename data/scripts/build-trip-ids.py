#!/usr/bin/env python3
"""Writes the SBB journey id and the days of each trip of the timetables MOTIS loads, for apps/rt-feeds.

    build-trip-ids.py [<out.tsv> [<gtfs.zip> ...]]

Defaults: data/build/trip-ids.tsv, from every GTFS feed in data/motis/input.

The Swiss service alerts (GTFS-SA) name most of the trips they concern by their SBB journey id
("ch:1:sjyid:100001:101-001"), not by the trip_id of the GTFS timetable (".ojp-91-1-N.1.TA.70.j26").
The timetable has both, in trips.txt (original_trip_id). A journey id stands for several trips
(the variants of a journey on different days, the same journey in both timetable years): the
days each one runs tell which one an alert means on its date.

Two kinds of lines, tab-separated, the services first:

    S  <service>  <first day, YYYYMMDD>  <days, hex: bit i of byte i//8 = first day + i>
    T  <journey id>  <trip_id>  <service>

<service> is "<feed number>:<service_id>" (service ids repeat across feeds).

Standard library only; trips.txt and calendar_dates.txt are streamed.
"""
import csv
import io
import os
import sys
import zipfile
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.dirname(HERE)
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def day(s: str) -> date:
    return date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def rows(z: zipfile.ZipFile, name: str):
    if name not in z.namelist():
        return iter(())
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline=""))


def services(z: zipfile.ZipFile) -> dict[str, set[date]]:
    """The days each service runs: calendar.txt, then the exceptions of calendar_dates.txt."""
    days: dict[str, set[date]] = {}
    for r in rows(z, "calendar.txt"):
        d, end = day(r["start_date"]), day(r["end_date"])
        week = [r[w] == "1" for w in WEEKDAYS]
        on = days.setdefault(r["service_id"], set())
        while d <= end:
            if week[d.weekday()]:
                on.add(d)
            d += timedelta(days=1)
    for r in rows(z, "calendar_dates.txt"):
        on = days.setdefault(r["service_id"], set())
        if r["exception_type"] == "1":
            on.add(day(r["date"]))
        else:
            on.discard(day(r["date"]))
    return days


def mask(on: set[date]) -> tuple[str, str]:
    if not on:
        return "", ""
    first = min(on)
    bits = bytearray((max(on) - first).days // 8 + 1)
    for d in on:
        i = (d - first).days
        bits[i // 8] |= 1 << (i % 8)
    return first.strftime("%Y%m%d"), bits.hex()


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(DATA, "build", "trip-ids.tsv")
    feeds = sys.argv[2:] or sorted(
        os.path.join(DATA, "motis", "input", f)
        for f in os.listdir(os.path.join(DATA, "motis", "input"))
        # A link to a timetable that is not there (the previous year, once over) is skipped.
        if f.endswith(".zip") and os.path.exists(os.path.join(DATA, "motis", "input", f))
    )
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    trips_part = out + ".trips.part"
    n_services = n_trips = 0
    with open(out + ".part", "w", encoding="utf-8", newline="") as w, open(trips_part, "w", encoding="utf-8", newline="") as t:
        for no, feed in enumerate(feeds):
            with zipfile.ZipFile(feed) as z:
                r = rows(z, "trips.txt")
                if "original_trip_id" not in (r.fieldnames or []):
                    print(f"{feed}: no original_trip_id, skipped")
                    continue
                used = set()
                k = 0
                for row in r:
                    orig, trip = row["original_trip_id"], row["trip_id"]
                    if orig and orig != trip and "\t" not in orig + trip:
                        t.write(f"T\t{orig}\t{trip}\t{no}:{row['service_id']}\n")
                        used.add(row["service_id"])
                        k += 1
                for sid, on in services(z).items():
                    if sid in used:
                        first, hexdays = mask(on)
                        w.write(f"S\t{no}:{sid}\t{first}\t{hexdays}\n")
                        n_services += 1
                print(f"{feed}: {k} trips, {len(used)} services")
                n_trips += k
        t.close()
        with open(trips_part, encoding="utf-8") as t2:
            for line in t2:
                w.write(line)
    os.remove(trips_part)
    os.replace(out + ".part", out)
    print(f"{out}: {n_services} services, {n_trips} trips")


if __name__ == "__main__":
    main()
