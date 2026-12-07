#!/usr/bin/env python3
"""Cuts a GTFS feed down to a stretch of days.

    trim-gtfs.py <in.zip> <out.zip> <first day YYYY-MM-DD> [<last day YYYY-MM-DD>]

Keeps the services that run on at least one day of the stretch, restricted to it, with their
trips, stop times and frequencies. Stops, routes, agencies and transfers between stops stay as
they are. For the days of the stretch the result is the same timetable, but for a few in-seat
transfers that MOTIS cannot import (see tangled_in_seat).

Why: the Swiss feed of a timetable year holds the whole year (2.6 million trips at the end of
2026). When only its last days are wanted next to the following year, importing all of it into
MOTIS takes memory and time for nothing.

Standard library only. Files are streamed: the stop times (several GB) never sit in memory.
"""
import csv
import io
import sys
import zipfile
from datetime import date, timedelta

DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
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


def tangled_in_seat(transfers) -> set[int]:
    """The in-seat transfers (type 4, "stay seated" from one trip into the next) better left out.

    Such transfers chain trips together, and MOTIS writes out every chain. Late in a timetable
    year some groups of trips are tangled: each trip continues into several others, which do
    the same, and the chains run into the hundreds of thousands. The import then never ends
    (MOTIS 2.11, feed of December 2026: 5 groups of bus trips out of 51 000). Those groups lose
    their in-seat transfers: one changes there as at any stop. The others keep theirs.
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

        trip_fields, trips = rows(z, "trips.txt")
        trip_ids: set[str] = set()

        def kept_trips():
            for row in trips:
                if row["service_id"] in services:
                    trip_ids.add(row["trip_id"])
                    yield row

        counts = {}
        counts["trips.txt"] = write(out, "trips.txt", trip_fields, kept_trips())
        counts["calendar.txt"] = write(out, "calendar.txt", cal_fields, (r for r in calendar if r["service_id"] in services))
        counts["calendar_dates.txt"] = write(out, "calendar_dates.txt", exc_fields, (r for r in exceptions if r["service_id"] in services))

        # Files whose rows start with a trip id: copied line by line, without parsing them.
        wanted = {t.encode("utf-8") for t in trip_ids}
        for name in ("stop_times.txt", "frequencies.txt"):
            if name not in names:
                continue
            n = 0
            with z.open(name) as f, out.open(name, "w", force_zip64=True) as w:
                header = f.readline()
                if not header.lstrip(b"\xef\xbb\xbf").startswith((b"trip_id", b'"trip_id"')):
                    sys.exit(f"{name}: the first column is not trip_id")
                w.write(header)
                for line in f:
                    if first_field(line) in wanted:
                        w.write(line)
                        n += 1
            counts[name] = n

        # Transfers between two given trips go with their trips; those between stops stay.
        tangled = 0
        if "transfers.txt" in names:
            fields, transfers = rows(z, "transfers.txt")
            gone = lambda t: bool(t) and t not in trip_ids  # noqa: E731
            kept = [r for r in transfers if not gone(r.get("from_trip_id")) and not gone(r.get("to_trip_id"))]
            drop = tangled_in_seat(kept)
            tangled = len(drop)
            counts["transfers.txt"] = write(out, "transfers.txt", fields, (r for i, r in enumerate(kept) if i not in drop))

        for name in names:
            if name in counts or name.endswith("/"):
                continue
            with z.open(name) as f, out.open(name, "w") as w:
                while chunk := f.read(1 << 20):
                    w.write(chunk)

    until = "" if last == date.max else f" to {last}"
    print(f"{dest}: {first}{until}, {len(services)} services, " + ", ".join(f"{n} rows in {name}" for name, n in counts.items()))
    if tangled:
        print(f"{tangled} in-seat transfers left out: their trips chain into more than {MAX_CHAINS} variants")
    if not trip_ids:
        sys.exit("no trip runs in that stretch: is the feed the right one?")


if __name__ == "__main__":
    main()
