#!/usr/bin/env bash
# ./restore.sh --test   reads the latest backup into a temporary database: nothing is replaced.
# ./restore.sh          REPLACES the database and the files with the latest backup.
set -euo pipefail
cd "$(dirname "$0")"
TAG="$(cat .release)"; export TAG
work="$(mktemp -d)"
trap 'docker run --rm -v "$work":/w alpine sh -c "rm -rf /w/*" > /dev/null 2>&1 || true; rmdir "$work" 2>/dev/null || true' EXIT

restic() { docker run --rm --env-file backup.env ${RESTIC_ARGS:-} -v "$work":/restore restic/restic:latest "$@"; }
sql() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U academy -d postgres -qAt -c "$1"; }
load() { docker run --rm -i -v "$work":/w:ro alpine cat /w/dump/db.dump | docker compose exec -T db pg_restore -U academy -d "$1" --no-owner --exit-on-error; }

restic snapshots --latest 1
restic restore latest --host yassmine --target /restore --quiet

if [[ "${1:-}" == "--test" ]]; then
  sql 'DROP DATABASE IF EXISTS restore_test'; sql 'CREATE DATABASE restore_test'
  load restore_test
  docker compose exec -T db psql -U academy -d restore_test -c "SELECT (SELECT count(*) FROM users) AS accounts, (SELECT count(*) FROM lessons) AS lessons, (SELECT count(*) FROM payments) AS payments, (SELECT max(version) FROM schema_migrations) AS version"
  sql 'DROP DATABASE restore_test'
  echo "Files in the backup: $(docker run --rm -v "$work":/w:ro alpine find /w/files -type f | wc -l)"
  echo "The backup can be restored. Nothing was changed."
  exit 0
fi

read -r -p "The CURRENT data will be REPLACED by this backup. Type RESTORE to continue: " answer
[[ "$answer" == "RESTORE" ]] || { echo "Cancelled"; exit 1; }
# The current database is kept under another name until you delete it.
old="before_restore_$(date +%Y%m%d_%H%M%S)"
docker compose stop api web
sql "ALTER DATABASE yassmine RENAME TO $old"; sql 'CREATE DATABASE yassmine'
load yassmine
docker run --rm -v "$work":/w:ro -v yassmine_files:/files alpine sh -c 'rm -rf /files/* && cp -a /w/files/. /files/'
docker compose up -d --wait --wait-timeout 180
echo "Restored. The previous database is kept as $old."
