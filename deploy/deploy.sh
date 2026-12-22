#!/usr/bin/env bash
# Installs a version: ./deploy.sh <tag>. Goes back to the previous one if it does not start.
set -euo pipefail
cd "$(dirname "$0")"

tag="${1:?Usage: ./deploy.sh <tag>}"
[[ "$tag" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "Invalid tag: $tag" >&2; exit 1; }
previous="$(cat .release 2>/dev/null || true)"

start() { TAG="$1" docker compose up -d --wait --wait-timeout 180 --remove-orphans; }

[[ -n "${SKIP_PULL:-}" ]] || TAG="$tag" docker compose pull --quiet --policy missing
if [[ -n "$previous" && -f backup.env ]]; then
  echo "Backup before the update"
  ./backup.sh
fi

if start "$tag"; then
  echo "$tag" > .release
  # The configuration of Caddy may have changed without its image changing.
  TAG="$tag" docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
  # Keeps the five latest versions. Only our images: the server may hold those of other projects.
  for part in api web; do
    docker images "localhost:5000/yassmine-$part" --format '{{.Tag}}' | { grep -vxF -e "$tag" -e "${previous:-$tag}" || true; } | tail -n +4 |
      while read -r old; do docker rmi "localhost:5000/yassmine-$part:$old" > /dev/null 2>&1 || true; done
  done
  echo "Version $tag is online"
else
  echo "Version $tag did not start. Last lines:" >&2
  TAG="$tag" docker compose logs --tail 40 migrate api web >&2 || true
  if [[ -n "$previous" ]]; then
    echo "Back to version $previous" >&2
    start "$previous"
  fi
  exit 1
fi
