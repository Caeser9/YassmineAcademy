#!/usr/bin/env bash
# The private store where Jenkins leaves the images, reachable from this server only.
# It is only a stopover: installed versions stay in Docker, so it can be emptied when it grows.
set -euo pipefail
size="$(docker exec yassmine-registry du -sm /var/lib/registry 2>/dev/null | cut -f1 || true)"
if [[ "${size:-0}" -gt 3000 ]]; then docker rm -f -v yassmine-registry > /dev/null; fi
docker inspect yassmine-registry > /dev/null 2>&1 ||
  docker run -d --name yassmine-registry --restart unless-stopped -p 127.0.0.1:5000:5000 --memory 200m registry:3 > /dev/null
docker start yassmine-registry > /dev/null
for _ in $(seq 30); do curl -fsS -o /dev/null http://127.0.0.1:5000/v2/ 2>/dev/null && exit 0; sleep 1; done
echo "The image store does not answer" >&2; exit 1
