#!/bin/sh
# Nightly backup of the real Pendular instance (compose service pendular-backup): at BACKUP_HOUR
# (UTC, the container's clock) a pg_dump of the database (custom format) and a tar of the uploaded
# proof files into /backups/<date>/, then archives older than BACKUP_KEEP_DAYS days are removed.
# Restore: see README.md, "Backups".
set -u
: "${BACKUP_HOUR:=02}" "${BACKUP_KEEP_DAYS:=14}"

# Tells the status page how it went (STATUS_PUSH_URL: its line's address, STATUS_PUSH_TOKEN), if set.
tell() {
  [ -n "${STATUS_PUSH_URL:-}" ] && [ -n "${STATUS_PUSH_TOKEN:-}" ] || return 0
  wget -q -O /dev/null --header "Authorization: Bearer $STATUS_PUSH_TOKEN" --post-data "" \
    "$STATUS_PUSH_URL?success=$1${2:+&error=$2}" || echo "status page not told"
}

run() {
  day=$(date -u +%Y-%m-%dT%H%M)
  dir=/backups/$day
  mkdir -p "$dir"
  if pg_dump -Fc -f "$dir/pendular.dump" && tar -C /files -czf "$dir/files.tar.gz" .; then
    echo "$(date -u -Iseconds) backup ok: $dir ($(du -sh "$dir" | cut -f1))"
    touch /backups/last-ok
    tell true
  else
    echo "$(date -u -Iseconds) backup FAILED: $dir"
    tell false backup-failed
  fi
  find /backups -mindepth 1 -maxdepth 1 -type d -mtime +"$BACKUP_KEEP_DAYS" -exec rm -rf {} +
}

[ "${1:-}" = "now" ] && { run; exit 0; }

echo "backups at ${BACKUP_HOUR}:00 UTC into /backups, kept ${BACKUP_KEEP_DAYS} days"
while true; do
  if [ "$(date -u +%H%M)" = "${BACKUP_HOUR}00" ]; then
    run
    sleep 61
  fi
  sleep 30
done
