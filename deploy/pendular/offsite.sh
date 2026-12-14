#!/bin/sh
# Off-site copy of the backups (compose service pendular-offsite, rclone): at OFFSITE_HOUR (UTC) the
# backups of the last three days go to OFFSITE_TARGET (an OpenStack Swift container, credentials from
# the OS_* variables of offsite.env), and the copies there older than OFFSITE_KEEP_DAYS are removed.
# "now" as argument: one copy, then exit.
set -u
: "${OFFSITE_TARGET:=sw:Backup/pendular}" "${OFFSITE_HOUR:=03}" "${OFFSITE_KEEP_DAYS:=60}"

# Tells the status page how it went (STATUS_PUSH_URL: its line's address, STATUS_PUSH_TOKEN), if set.
tell() {
  [ -n "${STATUS_PUSH_URL:-}" ] && [ -n "${STATUS_PUSH_TOKEN:-}" ] || return 0
  wget -q -O /dev/null --header "Authorization: Bearer $STATUS_PUSH_TOKEN" --post-data "" \
    "$STATUS_PUSH_URL?success=$1${2:+&error=$2}" || echo "status page not told"
}

sync_now() {
  if rclone copy /backups "$OFFSITE_TARGET" --exclude last-ok --max-age 3d --config /dev/null \
    && rclone delete "$OFFSITE_TARGET" --min-age "${OFFSITE_KEEP_DAYS}d" --config /dev/null; then
    echo "$(date -u -Iseconds) offsite copy ok"
    tell true
  else
    echo "$(date -u -Iseconds) offsite copy FAILED"
    tell false offsite-failed
  fi
}

[ "${1:-}" = "now" ] && { sync_now; exit 0; }

echo "offsite copy at ${OFFSITE_HOUR}:00 UTC to $OFFSITE_TARGET, kept ${OFFSITE_KEEP_DAYS} days"
while true; do
  if [ "$(date -u +%H%M)" = "${OFFSITE_HOUR}00" ]; then
    sync_now
    sleep 61
  fi
  sleep 30
done
