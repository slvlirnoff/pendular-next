#!/usr/bin/env bash
# Q6 (11 Dec): download swisstopo's official building address directory (CSV, LV95, updated daily)
# into data/register/building-addresses.csv, kept to the cantons in REGISTER_CANTONS (default VD,FR;
# "all" keeps Switzerland, about 3 million rows). The parking API reads the file again within the hour.
# Free geodata (OGD), "© swisstopo". Run where the network reaches data.geo.admin.ch (Cyprien's WSL),
# e.g. daily from cron:  15 5 * * *  cd ~/code/pendular-next && scripts/register-update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
URL=https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip
OUT=data/register/building-addresses.csv
CANTONS=${REGISTER_CANTONS:-VD,FR}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/r.zip" "$URL"
if command -v unzip >/dev/null; then
  unzip -q -o "$tmp/r.zip" -d "$tmp/x"
else
  python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$tmp/r.zip" "$tmp/x"
fi
csv=$(find "$tmp/x" -name '*.csv' | head -1)
[ -n "$csv" ] || { echo "no CSV in $URL" >&2; exit 1; }
mkdir -p data/register
if [ "$CANTONS" = all ]; then
  cp "$csv" "$tmp/out.csv"
else
  # Keep the header and the rows of the cantons asked (column COM_CANTON).
  python3 - "$csv" "$tmp/out.csv" "$CANTONS" <<'PY'
import csv, sys
src, dst, cantons = sys.argv[1], sys.argv[2], set(sys.argv[3].upper().split(','))
with open(src, encoding='utf-8-sig', newline='') as f:
    head = f.readline()
    sep = ';' if head.count(';') >= head.count(',') else ','
    cols = next(csv.reader([head], delimiter=sep))
    at = [c.strip().upper() for c in cols].index('COM_CANTON')
    with open(dst, 'w', encoding='utf-8', newline='') as o:
        o.write(head)
        w = csv.writer(o, delimiter=sep)
        n = 0
        for row in csv.reader(f, delimiter=sep):
            if len(row) > at and row[at].strip().upper() in cantons:
                w.writerow(row); n += 1
print(f"{n} addresses kept ({','.join(sorted(cantons))})")
PY
fi
mv "$tmp/out.csv" "$OUT"
echo "wrote $OUT"
