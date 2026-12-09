#!/usr/bin/env python3
"""Cuts a GTFS feed down to a stretch of days.

    trim-gtfs.py <in.zip> <out.zip> <first day YYYY-MM-DD> [<last day YYYY-MM-DD>]

Keeps the services that run on at least one day of the stretch, restricted to it, with their
trips, stop times and frequencies. Stops, routes, agencies and transfers between stops stay as
they are. For the days of the stretch the result is the same timetable for the traveller, with
two repairs:

  - A trip that is an exact copy of another one running on the same days (same line, direction,
    destination, stops and times) is left out, and its transfers move onto the trip that stays
    (see copies).
  - Should in-seat transfers still chain trips into more variants than MOTIS can import, those
    transfers are left out (see tangled_in_seat). With the copies gone this no longer happens
    on the feed of December 2026; it stays as a safeguard.

Why: the Swiss feed of a timetable year holds the whole year (2.6 million trips at the end of
2026). When only its last days are wanted next to the following year, importing all of it into
MOTIS takes memory and time for nothing.

Standard library only. Files are streamed: the stop times (several GB) never sit in memory.
"""
import csv
import hashlib
import io
import sys
import zipfile
from datetime import date, timedelta

DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
# What makes two trips the same to a traveller, besides their stops and times. The trip number
# (trip_short_name) and the vehicle's roster (block_id) are not part of it.
SAME_TRIP = ["route_id", "direction_id", "trip_headsign", "shape_id", "wheelchair_accessible", "bikes_allowed"]
# A group of trips chained by in-seat transfers into more variants than this loses those transfers.
MAX_CHAINS = 1000


def day(s: str) -> date:
    s = s.replace("-", "")
    return date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def ymd(d: date) -> str:
    return d.strftime("%Y%m%d")


def rows(z: zipfile.ZipFile, name: str):
    """The rows of a file as dicts; nothing when the feed has no such file."""
    if name not in z.namelist():
        return [], iter(())
    f = io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline="")
    r = csv.DictReader(f)
    return r.fieldnames or [], r


def write(out: zipfile.ZipFile, name: str, fields, kept) -> int:
    n = 0
    with out.open(name, "w", force_zip64=True) as raw:
        f = io.TextIOWrapper(raw, encoding="utf-8", newline="")
        w = csv.DictWriter(f, fieldnames=fields, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
        w.writeheader()
        for row in kept:
            w.writerow(row)
            n += 1
        f.flush()
        f.detach()
    return n


def first_field(line: bytes) -> bytes:
    """The first field of a CSV line, quoted or not, without parsing the rest."""
    if line[:1] == b'"':
        return line[1 : line.index(b'"', 1)]
    return line[: line.index(b",")]


def copies(trips: dict, times: dict, runs: dict, timed: set) -> dict[str, str]:
    """The trips that are exact copies of another one, each with the trip that stands for it.

    Two trips of the same line, direction and destination, with the same stops at the same
    times, are one departure to a traveller. A feed should not hold both on the same day, but
    does when a new version of a timetable starts before the old one was ended: on 12.12.2026
    every Saturday trip of the town buses of Singen (Hohentwiel) is there twice, 352 trips. A
    board then lists each bus twice. Worse, every copy "continues in seat" into every copy of
    the next trip, so that a roster of twenty trips becomes a million chains, which the MOTIS
    import never gets through.

    A copy is left out when another one runs on all of its days (in the stretch). The one that
    runs on more days stays; among equals, the first in the file. Copies that each run on a day
    the other does not are both kept: telling them apart would take new services.

      trips  trip id → (what SAME_TRIP says of it, service id), in the order of the file
      times  trip id (bytes) → fingerprint of its stop times
      timed  trips repeated by frequencies.txt: two of them may differ there only
    """
    groups: dict[tuple, list[str]] = {}
    for t, (same, _) in trips.items():
        fingerprint = times.get(t.encode("utf-8"))
        if fingerprint is not None and t not in timed:
            groups.setdefault((same, fingerprint), []).append(t)
    days = lambda t: runs.get(trips[t][1], set())  # noqa: E731
    stands_for: dict[str, str] = {}
    for group in groups.values():
        if len(group) < 2:
            continue
        kept: list[str] = []
        for t in sorted(group, key=lambda t: -len(days(t))):  # stable: file order among equals
            host = next((k for k in kept if days(t) <= days(k)), None)
            if host is None:
                kept.append(t)
            else:
                stands_for[t] = host
    return stands_for


class trip_rows:
    """The header and the lines of a file whose rows start with a trip id."""

    def __init__(self, z: zipfile.ZipFile, name: str):
        self.f = z.open(name)
        self.name = name

    def __enter__(self):
        header = self.f.readline()
        if not header.lstrip(b"\xef\xbb\xbf").startswith((b"trip_id", b'"trip_id"')):
            sys.exit(f"{self.name}: the first column is not trip_id")
        return header, self.f

    def __exit__(self, *_):
        self.f.close()


def stop_time_fingerprints(z: zipfile.ZipFile, trips) -> dict[bytes, tuple[int, int]]:
    """Per trip, a fingerprint of its stop times: equal for two trips exactly when every row of
    one (stop, times, sequence, boarding rules) is a row of the other. The rows of a trip need
    not be together or in order in the file."""
    wanted = {t.encode("utf-8") for t in trips}
    found: dict[bytes, tuple[int, int]] = {}
    with trip_rows(z, "stop_times.txt") as (_, lines):
        for line in lines:
            t = first_field(line)
            if t in wanted:
                n, total = found.get(t, (0, 0))
                rest = line[len(t) + 2 :] if line[:1] == b'"' else line[len(t) :]
                row = int.from_bytes(hashlib.blake2b(rest.rstrip(), digest_size=16).digest(), "big")
                found[t] = (n + 1, (total + row) % (1 << 128))
    return found


def tangled_in_seat(transfers) -> set[int]:
    """The in-seat transfers (type 4, "stay seated" from one trip into the next) better left out.

    Such transfers chain trips together, and MOTIS writes out every chain. When each trip of a
    group continues into several others, which do the same, the chains run into the hundreds
    of thousands and the import never ends (MOTIS 2.11). In the feed of December 2026 that came
    from trips held twice (see copies); with those gone, no group is tangled. Should one be
    all the same, it loses its in-seat transfers: one changes there as at any stop.
    """
    seated = [(i, r["from_trip_id"], r["to_trip_id"]) for i, r in enumerate(transfers) if r.get("transfer_type") == "4" and r.get("from_trip_id") and r.get("to_trip_id")]
    group: dict[str, str] = {}

    def find(x: str) -> str:
        while group.setdefault(x, x) != x:
            group[x] = group[group[x]]
            x = group[x]
        return x

    after: dict[str, set[str]] = {}
    before: dict[str, int] = {}
    for _, a, b in seated:
        if b not in after.setdefault(a, set()):
            after[a].add(b)
            before[b] = before.get(b, 0) + 1
        group[find(a)] = find(b)
    # The chains from each trip on, last trips first.
    left = dict(before)
    ready = [t for t in group if left.get(t, 0) == 0]
    order = []
    while ready:
        t = ready.pop()
        order.append(t)
        for n in after.get(t, ()):
            left[n] -= 1
            if left[n] == 0:
                ready.append(n)
    chains: dict[str, int] = {}
    for t in reversed(order):
        chains[t] = sum(chains[n] for n in after[t]) if t in after else 1
    total: dict[str, int] = {}
    for t in group:
        if t not in chains:  # trips that continue into each other in a circle
            total[find(t)] = MAX_CHAINS + 1
        elif before.get(t, 0) == 0:
            total[find(t)] = total.get(find(t), 0) + chains[t]
    return {i for i, a, _ in seated if total.get(find(a), 0) > MAX_CHAINS}


def main() -> None:
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    src, dest, first = sys.argv[1], sys.argv[2], day(sys.argv[3])
    last = day(sys.argv[4]) if len(sys.argv) == 5 else date.max
    if last < first:
        sys.exit("the last day is before the first")

    with zipfile.ZipFile(src) as z, zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as out:
        names = z.namelist()

        # The services of the stretch: by the weekly pattern, then by the exceptions.
        cal_fields, cal = rows(z, "calendar.txt")
        calendar = []
        runs: dict[str, set[date]] = {}
        for row in cal:
            start, end = max(day(row["start_date"]), first), min(day(row["end_date"]), last)
            if start > end:
                continue
            days = set()
            d = start
            while d <= end:
                if row[DAYS[d.weekday()]] == "1":
                    days.add(d)
                d += timedelta(days=1)
            runs[row["service_id"]] = days
            calendar.append({**row, "start_date": ymd(start), "end_date": ymd(end)})
        exc_fields, exc = rows(z, "calendar_dates.txt")
        exceptions = []
        for row in exc:
            d = day(row["date"])
            if d < first or d > last:
                continue
            exceptions.append(row)
            days = runs.setdefault(row["service_id"], set())
            if row["exception_type"] == "1":
                days.add(d)
            else:
                days.discard(d)
        services = {s for s, days in runs.items() if days}

        # The trips of those services, and which of them are copies of another.
        trip_fields, trips = rows(z, "trips.txt")
        same_fields = [f for f in SAME_TRIP if f in trip_fields]
        in_stretch = {r["trip_id"]: (tuple(r[f] for f in same_fields), r["service_id"]) for r in trips if r["service_id"] in services}
        _, frequencies = rows(z, "frequencies.txt")
        timed = {r["trip_id"] for r in frequencies}
        stands_for = copies(in_stretch, stop_time_fingerprints(z, in_stretch), runs, timed) if "stop_times.txt" in names else {}
        trip_ids = {t for t in in_stretch if t not in stands_for}

        counts = {}
        _, trips = rows(z, "trips.txt")
        counts["trips.txt"] = write(out, "trips.txt", trip_fields, (r for r in trips if r["trip_id"] in trip_ids))
        counts["calendar.txt"] = write(out, "calendar.txt", cal_fields, (r for r in calendar if r["service_id"] in services))
        counts["calendar_dates.txt"] = write(out, "calendar_dates.txt", exc_fields, (r for r in exceptions if r["service_id"] in services))

        # Files whose rows start with a trip id: copied line by line, without parsing them.
        wanted = {t.encode("utf-8") for t in trip_ids}
        for name in ("stop_times.txt", "frequencies.txt"):
            if name not in names:
                continue
            n = 0
            with trip_rows(z, name) as (header, lines), out.open(name, "w", force_zip64=True) as w:
                w.write(header)
                for line in lines:
                    if first_field(line) in wanted:
                        w.write(line)
                        n += 1
            counts[name] = n

        # Transfers between two given trips go with their trips; those between stops stay.
        # Those of a copy move onto the trip that stands for it, unless that trip has the same.
        tangled = moved = 0
        if "transfers.txt" in names:
            fields, transfers = rows(z, "transfers.txt")
            gone = lambda t: bool(t) and t not in in_stretch  # noqa: E731
            kept = [r for r in transfers if not gone(r.get("from_trip_id")) and not gone(r.get("to_trip_id"))]
            what = lambda r: tuple(v for f, v in r.items() if f != "service_id")  # noqa: E731
            of_copy = lambda r: r.get("from_trip_id") in stands_for or r.get("to_trip_id") in stands_for  # noqa: E731
            seen = {what(r) for r in kept if not of_copy(r)}
            final = []
            for r in kept:
                if of_copy(r):
                    r = {**r, "from_trip_id": stands_for.get(r["from_trip_id"], r["from_trip_id"]), "to_trip_id": stands_for.get(r["to_trip_id"], r["to_trip_id"])}
                    if r["from_trip_id"] == r["to_trip_id"] or what(r) in seen:
                        continue
                    seen.add(what(r))
                    moved += 1
                final.append(r)
            drop = tangled_in_seat(final)
            tangled = len(drop)
            counts["transfers.txt"] = write(out, "transfers.txt", fields, (r for i, r in enumerate(final) if i not in drop))

        for name in names:
            if name in counts or name.endswith("/"):
                continue
            with z.open(name) as f, out.open(name, "w") as w:
                while chunk := f.read(1 << 20):
                    w.write(chunk)

    until = "" if last == date.max else f" to {last}"
    print(f"{dest}: {first}{until}, {len(services)} services, " + ", ".join(f"{n} rows in {name}" for name, n in counts.items()))
    if stands_for:
        print(f"{len(stands_for)} trips left out: exact copies of a trip that runs on the same days ({moved} of their transfers moved onto it)")
    if tangled:
        print(f"{tangled} in-seat transfers left out: their trips chain into more than {MAX_CHAINS} variants")
    if not trip_ids:
        sys.exit("no trip runs in that stretch: is the feed the right one?")


if __name__ == "__main__":
    main()
