"""Daily copy of swisstopo's building address directory for the address checks (compose service
pendular-register; scripts/register-update.sh does the same on a workstation). Downloads the official
directory (CSV, LV95, updated daily, free geodata "(c) swisstopo"), keeps the cantons in
REGISTER_CANTONS ("all": Switzerland) and replaces /register/building-addresses.csv in one move; the
parking API reads it again within the hour. Runs at start when the file is missing or older than a day,
then every day at REGISTER_HOUR (UTC). "now" as argument: one update, then exit.
"""
import csv, io, os, sys, time, urllib.request, zipfile
from datetime import datetime, timezone

URL = ('https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/'
       'amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip')
OUT = '/register/building-addresses.csv'
CANTONS = os.environ.get('REGISTER_CANTONS', 'VD,FR').upper()
HOUR = int(os.environ.get('REGISTER_HOUR', '4'))


def log(msg):
    print(f"{datetime.now(timezone.utc).isoformat(timespec='seconds')} {msg}", flush=True)


def update():
    tmp_zip = '/register/.download.zip'
    urllib.request.urlretrieve(URL, tmp_zip)
    keep = None if CANTONS == 'ALL' else set(CANTONS.split(','))
    n = 0
    with zipfile.ZipFile(tmp_zip) as z:
        name = next(x for x in z.namelist() if x.lower().endswith('.csv'))
        with z.open(name) as raw, open(OUT + '.new', 'w', encoding='utf-8', newline='') as out:
            f = io.TextIOWrapper(raw, encoding='utf-8-sig', newline='')
            head = f.readline()
            sep = ';' if head.count(';') >= head.count(',') else ','
            cols = [c.strip().upper() for c in next(csv.reader([head], delimiter=sep))]
            at = cols.index('COM_CANTON')
            out.write(head)
            w = csv.writer(out, delimiter=sep)
            for row in csv.reader(f, delimiter=sep):
                if keep is None or (len(row) > at and row[at].strip().upper() in keep):
                    w.writerow(row)
                    n += 1
    if n < 1000:
        raise RuntimeError(f'only {n} addresses, file kept as it was')
    os.replace(OUT + '.new', OUT)
    os.remove(tmp_zip)
    log(f'{n} addresses kept ({CANTONS}) in {OUT}')


def safe_update():
    try:
        update()
    except Exception as e:  # keep the last good file and try again tomorrow
        log(f'register update FAILED: {e}')


if __name__ == '__main__':
    if sys.argv[1:] == ['now']:
        safe_update()
        sys.exit(0)
    log(f'address register: daily at {HOUR:02d}:00 UTC, cantons {CANTONS}')
    if not os.path.exists(OUT) or time.time() - os.path.getmtime(OUT) > 86400:
        safe_update()
    while True:
        now = datetime.now(timezone.utc)
        if now.hour == HOUR and now.minute == 0:
            safe_update()
            time.sleep(61)
        time.sleep(30)
