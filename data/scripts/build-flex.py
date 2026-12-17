#!/usr/bin/env python3
"""
The national GTFS-Flex feed (opentransportdata.swiss, dataset "gtfsflex": demand-responsive
transport, published by the SKI business office) for MOTIS and for Paths.

    build-flex.py RAW.zip MOTIS_OUT.zip FLEX_OUT.json [MYBUXI.json]

1. MOTIS_OUT.zip: the feed as MOTIS loads it (motis/config.yml, dataset "flex"). The feed's
   stop_times.txt header has a stray space (", location_id"): a strict reader then finds no
   column "location_id" and drops the polygon zones. The header is rewritten; nothing else is.
2. FLEX_OUT.json: what Paths needs to know of each zone and that MOTIS does not pass on (see
   FlexFeed in packages/paths/src/flex.ts): its operator, its booking rules (notice, link,
   phone), its hours by service day, and its outline or its stops.

3. With MYBUXI.json (data/mybuxi/gotthard.json, data/scripts/build-mybuxi.py): the myBuxi
   Gotthard shuttle picks up and drops off at mybuxi's virtual stops, as mybuxi runs it, instead
   of anywhere in the feed's polygon odv_31. In the MOTIS feed the polygon gives way to two stop
   groups: "odv_31" (the stops of the year-round zones, on the feed's own days) and
   "odv_31_summer" (all the stops, summer zones included, on the same days within mybuxi's summer
   season only; the summer zones are not served during the winter closure). MOTIS then plans the
   walk to the stop and the shuttle from stop to stop. In FLEX_OUT.json the zone odv_31 keeps its
   id (the summer group is an alias of it), lists the stops with their fare zone, and has the fare
   zones as its outline (fareZones: names, links, summer).

Checked on the j27 file of 14.12.2026: 12 routes (route_type 715), 7 polygons in
locations.geojson, 12 location groups; every stop time has pickup_type and drop_off_type 2
(book first); windows run past midnight ("25:00:00").
"""
import csv
import io
import json
import sys
import zipfile


def rows(z: zipfile.ZipFile, name: str) -> list[dict[str, str]]:
    if name not in z.namelist():
        return []
    text = z.read(name).decode("utf-8-sig")
    r = csv.reader(io.StringIO(text))
    header = [h.strip() for h in next(r)]
    return [dict(zip(header, (v.strip() for v in row))) for row in r if row]


def fixed_feed(z: zipfile.ZipFile, out: str, replace: dict[str, bytes] | None = None) -> None:
    replace = replace or {}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as o:
        for name in z.namelist():
            if name in replace:
                o.writestr(name, replace[name])
                continue
            data = z.read(name)
            if name.endswith(".txt"):
                text = data.decode("utf-8-sig")
                head, sep, rest = text.partition("\n")
                head = ",".join(h.strip() for h in head.rstrip("\r").split(","))
                data = (head + ("\r" if text.partition("\n")[0].endswith("\r") else "") + sep + rest).encode("utf-8")
            o.writestr(name, data)
        for name, data in replace.items():
            if name not in z.namelist():
                o.writestr(name, data)


def minutes(hms: str) -> int:
    h, m, *_ = hms.split(":")
    return int(h) * 60 + int(m)


def num(v: str) -> int | None:
    return int(v) if v.strip().lstrip("-").isdigit() else None


def bbox(coords) -> list[float]:
    xs, ys = [], []

    def walk(c):
        if isinstance(c[0], (int, float)):
            xs.append(c[0])
            ys.append(c[1])
        else:
            for x in c:
                walk(x)

    walk(coords)
    return [round(min(xs), 5), round(min(ys), 5), round(max(xs), 5), round(max(ys), 5)]


MYBUXI_ROUTE = "myBuxi-Gotthard"
MYBUXI_ZONE = "odv_31"
MYBUXI_SUMMER = "odv_31_summer"


def csv_text(header: list[str], data: list[dict[str, str]]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\n")
    w.writerow(header)
    for r in data:
        w.writerow([r.get(h, "") for h in header])
    return buf.getvalue().encode("utf-8")


def header_of(z: zipfile.ZipFile, name: str) -> list[str]:
    if name not in z.namelist():
        return []
    return [h.strip() for h in next(csv.reader(io.StringIO(z.read(name).decode("utf-8-sig"))))]


def season_dates(start: str, end: str, season: dict) -> list[tuple[str, str]]:
    """The summer season's spans (YYYYMMDD) within start..end."""
    out = []
    for year in range(int(start[:4]), int(end[:4]) + 1):
        a = f"{year}{season['from'].replace('-', '')}"
        b = f"{year}{season['to'].replace('-', '')}"
        a, b = max(a, start), min(b, end)
        if a <= b:
            out.append((a, b))
    return out


def mybuxi_feed(z: zipfile.ZipFile, mybuxi: dict) -> tuple[dict[str, bytes], list[str]]:
    """The files of the MOTIS feed that change for the myBuxi Gotthard stops, and the summer service ids."""
    routes = {r["route_id"]: r for r in rows(z, "routes.txt")}
    trips = rows(z, "trips.txt")
    mine = {t["trip_id"]: t for t in trips if routes.get(t["route_id"], {}).get("route_short_name") == MYBUXI_ROUTE}
    st = rows(z, "stop_times.txt")
    summer_zones = {zn["id"] for zn in mybuxi["zones"] if zn["summer"]}
    stop_id = lambda s: f"mybuxi:{s['id']}"
    # Stops.
    stops_h = header_of(z, "stops.txt")
    stops = rows(z, "stops.txt") + [{"stop_id": stop_id(s), "stop_name": s["name"], "stop_lat": str(s["lat"]), "stop_lon": str(s["lon"])} for s in mybuxi["stops"]]
    # Groups.
    groups = rows(z, "location_groups.txt") + [
        {"location_group_id": MYBUXI_ZONE, "location_group_name": "myBuxi Gotthardregion"},
        {"location_group_id": MYBUXI_SUMMER, "location_group_name": "myBuxi Gotthardregion (summer)"},
    ]
    gstops = rows(z, "location_group_stops.txt")
    gstops += [{"location_group_id": MYBUXI_ZONE, "stop_id": stop_id(s)} for s in mybuxi["stops"] if s["zone"] not in summer_zones]
    gstops += [{"location_group_id": MYBUXI_SUMMER, "stop_id": stop_id(s)} for s in mybuxi["stops"]]
    # Summer services: the trips' own days, within the season.
    cal_h = header_of(z, "calendar.txt")
    cal = rows(z, "calendar.txt")
    cald_h = header_of(z, "calendar_dates.txt")
    cald = rows(z, "calendar_dates.txt")
    summer_ids = []
    trips_out = list(trips)
    st_out = []
    for r in st:
        if r["trip_id"] in mine and r.get("location_id") == MYBUXI_ZONE:
            st_out.append({**r, "location_id": "", "location_group_id": MYBUXI_ZONE})
        else:
            st_out.append(r)
    for tid, t in mine.items():
        sid = t["service_id"]
        base = next((c for c in cal if c["service_id"] == sid), None)
        spans = season_dates(base["start_date"], base["end_date"], mybuxi["summerSeason"]) if base else []
        for k, (a, b) in enumerate(spans):
            nsid = f"{sid}_summer{k}"
            if nsid not in summer_ids:
                summer_ids.append(nsid)
                cal.append({**base, "service_id": nsid, "start_date": a, "end_date": b})
                cald += [{**d, "service_id": nsid} for d in cald if d["service_id"] == sid and a <= d["date"] <= b]
            ntid = f"{tid}_summer{k}"
            trips_out.append({**t, "trip_id": ntid, "service_id": nsid, "trip_short_name": (t.get("trip_short_name") or "") + " (Sommer)"})
            st_out += [{**r, "trip_id": ntid, "location_id": "", "location_group_id": MYBUXI_SUMMER} for r in st if r["trip_id"] == tid]
    # The polygon goes: nothing uses it any more.
    loc = json.loads(z.read("locations.geojson").decode("utf-8-sig")) if "locations.geojson" in z.namelist() else None
    out = {
        "stops.txt": csv_text(stops_h, stops),
        "location_groups.txt": csv_text(["location_group_id", "location_group_name"], groups),
        "location_group_stops.txt": csv_text(["location_group_id", "stop_id"], gstops),
        "calendar.txt": csv_text(cal_h, cal),
        "calendar_dates.txt": csv_text(cald_h, cald),
        "trips.txt": csv_text(header_of(z, "trips.txt"), trips_out),
        "stop_times.txt": csv_text(header_of(z, "stop_times.txt"), st_out),
    }
    if loc:
        loc["features"] = [f for f in loc["features"] if f.get("id") != MYBUXI_ZONE]
        out["locations.geojson"] = json.dumps(loc, ensure_ascii=False).encode("utf-8")
    return out, summer_ids


def mybuxi_zone(zone: dict, mybuxi: dict) -> None:
    """The zone odv_31 of FLEX_OUT.json, as mybuxi runs it: its stops, its fare zones as its outline."""
    summer = {zn["id"] for zn in mybuxi["zones"] if zn["summer"]}
    zone["stops"] = [
        {"id": f"mybuxi:{s['id']}", "name": s["name"], "lat": s["lat"], "lon": s["lon"], "fareZone": s["zone"], **({"summer": True} if s["zone"] in summer else {}), **({"uic": s["uic"]} if s.get("uic") else {})}
        for s in mybuxi["stops"]
    ]
    zone["area"] = {"type": "MultiPolygon", "coordinates": [zn["polygon"]["coordinates"] for zn in mybuxi["zones"]]}
    zone["bbox"] = bbox(zone["area"]["coordinates"])
    zone["fareZones"] = [{"id": zn["id"], "name": zn["name"], "summer": zn["summer"], "next": zn["next"], "polygon": zn["polygon"]["coordinates"][0]} for zn in mybuxi["zones"]]
    zone["summerSeason"] = mybuxi["summerSeason"]
    zone["tariff"] = mybuxi["tariff"]
    zone["aliases"] = [MYBUXI_SUMMER]
    zone["source"] = mybuxi["source"]


def main(raw: str, motis_out: str, json_out: str, mybuxi_path: str | None = None) -> None:
    z = zipfile.ZipFile(raw)
    mybuxi = json.load(open(mybuxi_path, encoding="utf-8")) if mybuxi_path else None
    replace, _ = mybuxi_feed(z, mybuxi) if mybuxi else ({}, [])
    fixed_feed(z, motis_out, replace)

    info = (rows(z, "feed_info.txt") or [{}])[0]
    agencies = {a["agency_id"]: a for a in rows(z, "agency.txt")}
    routes = {r["route_id"]: r for r in rows(z, "routes.txt")}
    trips = {t["trip_id"]: t for t in rows(z, "trips.txt")}
    rules = {b["booking_rule_id"]: b for b in rows(z, "booking_rules.txt")}
    messages: dict[str, list[str]] = {}
    for m in rows(z, "booking_rules_additional_messages.txt"):
        if m.get("message"):
            messages.setdefault(m["booking_rule_id"], []).append(m["message"])
    stops = {s["stop_id"]: s for s in rows(z, "stops.txt")}
    groups = {g["location_group_id"]: g["location_group_name"] for g in rows(z, "location_groups.txt")}
    group_stops: dict[str, list[str]] = {}
    for g in rows(z, "location_group_stops.txt"):
        group_stops.setdefault(g["location_group_id"], []).append(g["stop_id"])
    areas = {}
    if "locations.geojson" in z.namelist():
        for f in json.loads(z.read("locations.geojson").decode("utf-8-sig"))["features"]:
            areas[f["id"]] = f

    services = {}
    for c in rows(z, "calendar.txt"):
        services[c["service_id"]] = {
            "days": "".join("1" if c[d] == "1" else "0" for d in ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")),
            "from": c["start_date"],
            "to": c["end_date"],
            "added": [],
            "removed": [],
        }
    for d in rows(z, "calendar_dates.txt"):
        s = services.setdefault(d["service_id"], {"days": "0000000", "from": d["date"], "to": d["date"], "added": [], "removed": []})
        (s["added"] if d["exception_type"] == "1" else s["removed"]).append(d["date"])

    zones: dict[str, dict] = {}
    for st in rows(z, "stop_times.txt"):
        zid = st.get("location_id") or st.get("location_group_id") or ""
        trip = trips.get(st["trip_id"])
        if not zid or not trip:
            continue
        route = routes[trip["route_id"]]
        agency = agencies.get(route.get("agency_id", ""), {})
        zone = zones.get(zid)
        if zone is None:
            rule = rules.get(st.get("pickup_booking_rule_id") or st.get("drop_off_booking_rule_id") or "", {})
            booking = {
                "minNoticeMin": num(rule.get("prior_notice_duration_min", "")) or 0,
                **({"maxNoticeMin": num(rule["prior_notice_duration_max"])} if num(rule.get("prior_notice_duration_max", "")) else {}),
                **({"url": rule["booking_url"]} if rule.get("booking_url") else {}),
                **({"phone": rule["phone_number"]} if rule.get("phone_number") else {}),
                **({"message": rule["message"]} if rule.get("message") else {}),
                **({"notes": messages[rule["booking_rule_id"]]} if rule.get("booking_rule_id") in messages else {}),
            }
            zone = zones[zid] = {
                "id": zid,
                "name": "",
                "service": route.get("route_short_name") or route.get("route_long_name") or zid,
                "routeId": route["route_id"],
                "operator": agency.get("agency_name", ""),
                **({"operatorUrl": agency["agency_url"]} if agency.get("agency_url") else {}),
                "booking": booking,
                "hours": [],
            }
            if zid in areas:
                f = areas[zid]
                zone["name"] = (f.get("properties") or {}).get("stop_name") or zone["service"]
                zone["area"] = f["geometry"]
                zone["bbox"] = bbox(f["geometry"]["coordinates"])
            elif zid in groups:
                zone["name"] = groups[zid]
                members = [stops[s] for s in group_stops.get(zid, []) if s in stops]
                zone["stops"] = [{"id": s["stop_id"], "name": s["stop_name"], "lat": round(float(s["stop_lat"]), 6), "lon": round(float(s["stop_lon"]), 6)} for s in members]
                if zone["stops"]:
                    zone["bbox"] = bbox([[s["lon"], s["lat"]] for s in zone["stops"]])
            elif zid in stops:
                s = stops[zid]
                zone["name"] = s["stop_name"]
                zone["stops"] = [{"id": s["stop_id"], "name": s["stop_name"], "lat": round(float(s["stop_lat"]), 6), "lon": round(float(s["stop_lon"]), 6)}]
                zone["bbox"] = bbox([[zone["stops"][0]["lon"], zone["stops"][0]["lat"]]])
        start = st.get("start_pickup_drop_off_window")
        end = st.get("end_pickup_drop_off_window")
        if start and end:
            h = {"service": trip["service_id"], "start": minutes(start), "end": minutes(end)}
            if h not in zone["hours"]:
                zone["hours"].append(h)

    if mybuxi and MYBUXI_ZONE in zones:
        mybuxi_zone(zones[MYBUXI_ZONE], mybuxi)

    used = {h["service"] for zone in zones.values() for h in zone["hours"]}
    out = {
        "source": "https://data.opentransportdata.swiss/en/dataset/gtfsflex",
        "publisher": info.get("feed_publisher_name", ""),
        "version": info.get("feed_version", ""),
        "validFrom": info.get("feed_start_date", ""),
        "validTo": info.get("feed_end_date", ""),
        "zones": sorted(zones.values(), key=lambda zone: zone["id"]),
        "services": {k: v for k, v in services.items() if k in used},
    }
    with open(json_out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"flex: {len(zones)} zones of {len({zone['routeId'] for zone in zones.values()})} services, feed {out['version']}")


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    main(*sys.argv[1:])
