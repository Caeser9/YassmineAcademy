#!/usr/bin/env bash
# Encrypted copy of the database and the files, outside the server. Run every night by cron.
set -euo pipefail
cd "$(dirname "$0")"
TAG="$(cat .release)"; export TAG
url="$(sed -n 's/^HEALTHCHECK_URL=//p' backup.env)"

ping() { [[ -z "$url" ]] || curl -fsS -m 10 --retry 3 -o /dev/null "$url$1" || true; }
trap 'ping /fail; echo "Backup failed" >&2' ERR

restic() { docker run --rm --env-file backup.env ${RESTIC_ARGS:-} -v yassmine_files:/files:ro -v "$PWD/dump":/dump:ro restic/restic:latest "$@"; }

mkdir -p dump && chmod 700 dump
docker compose exec -T db pg_dump -U academy -d yassmine --format custom > dump/db.partial
mv dump/db.partial dump/db.dump

restic cat config > /dev/null 2>&1 || restic init
restic backup --quiet --host yassmine /files /dump
restic forget --quiet --host yassmine --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
restic check --quiet
mkdir -p metrics
echo "yassmine_backup_last_success_timestamp_seconds $(date +%s)" > metrics/backup.partial
mv metrics/backup.partial metrics/backup.prom
ping ""
echo "Backup done: $(date '+%Y-%m-%d %H:%M')"
