#!/usr/bin/env bash
# Runs the whole production setup in the Docker of Jenkins: HTTPS, API, database,
# backup, restore, and the return to the previous version. Never on the real server.
set -euo pipefail
[[ -n "${CI:-}" ]] || { echo "Only for the continuous integration: it would touch the real data." >&2; exit 1; }
tag="${1:?Usage: smoke-test.sh <tag>}"
source="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
cp "$source"/*.sh "$source/compose.yml" "$source/Caddyfile" "$dir"
cd "$dir"
# Leaves nothing behind, and does not trip over a previous run that was cut short.
clean() { TAG="$tag" docker compose down --volumes --remove-orphans --timeout 5 > /dev/null 2>&1 || true; docker volume rm yassmine_smoke_repo > /dev/null 2>&1 || true; }
chmod +x ./*.sh

fill() { sed -i "s|^$1=.*|$1=$2|" "$3"; }
cp "$source/.env.example" .env
fill DOMAIN localhost .env
# Jenkins knows the domain of the real site: it must not take the place of this one.
export DOMAIN=localhost
fill POSTGRES_PASSWORD "$(openssl rand -hex 32)" .env
fill AUTH_TOKEN_SECRET "$(openssl rand -base64 32)" .env
fill TOTP_ENCRYPTION_KEY "$(openssl rand -base64 32)" .env
cp "$source/backup.env.example" backup.env
fill RESTIC_PASSWORD test backup.env
fill RESTIC_REPOSITORY /repo backup.env
clean; trap clean EXIT
export RESTIC_ARGS="-v yassmine_smoke_repo:/repo" SKIP_PULL=1

fail() { echo "FAILED: $1" >&2; TAG="$tag" docker compose logs --tail 40 >&2 || true; exit 1; }
# The site runs in the Docker next door: "localhost" is looked for there.
curl() { command curl --connect-to "::${SMOKE_HOST:-localhost}:" "$@"; }
page() { curl -ksSf --max-time 20 "https://localhost$1"; }
status() { curl -ks -o /dev/null -w '%{http_code}' --max-time 20 "$1"; }
check() {
  local home login script offer
  # Caddy needs a moment to prepare its certificate.
  for _ in $(seq 30); do page / > /dev/null 2>&1 && break; sleep 1; done
  home="$(page /)"; [[ "$home" == *"Yassmine Academy"* ]] || fail "$1: home page"
  page /terms > /dev/null || fail "$1: terms"
  page /images/yassmine-academy-logo.png > /dev/null || fail "$1: images"
  login="$(page /login)"
  script="$(grep -o '/_next/static/[^"]*\.js' <<< "$login" | sed -n 1p)"
  [[ -n "$script" ]] && page "$script" > /dev/null || fail "$1: scripts"
  offer="$(page /api/v1/public/offer)"; [[ "$offer" == *'"services":[{'* ]] || fail "$1: API and database"
  [[ "$(status https://localhost/api/v1/dashboard/student)" == 401 ]] || fail "$1: private pages"
  [[ "$(status http://localhost/)" == 308 ]] || fail "$1: HTTP goes to HTTPS"
  echo "OK: $1"
}
sql() { TAG="$tag" docker compose exec -T db psql -v ON_ERROR_STOP=1 -U academy -d yassmine -qAt -c "$1"; }
in_api() { TAG="$tag" docker compose exec -T api "$@"; }

./deploy.sh "$tag"
check "first installation"
[[ "$(in_api id -un)" == node ]] || fail "the API runs as root"

sql "INSERT INTO users (email, role, time_zone, locale) VALUES ('kept@example.test', 'student', 'Africa/Tunis', 'fr')"
in_api sh -c 'echo kept > /data/course-files/kept.txt'
./backup.sh
./restore.sh --test
echo "OK: backup, and restore test"

sql "DELETE FROM users WHERE email = 'kept@example.test'"
in_api rm /data/course-files/kept.txt
echo RESTORE | ./restore.sh
[[ "$(sql "SELECT count(*) FROM users WHERE email = 'kept@example.test'")" == 1 ]] || fail "the database is not restored"
[[ "$(in_api cat /data/course-files/kept.txt)" == kept ]] || fail "the files are not restored"
check "after a full restore"

if ./deploy.sh broken-version; then fail "a version that does not exist was accepted"; fi
[[ "$(cat .release)" == "$tag" ]] || fail "wrong version recorded"
check "back to the previous version"
