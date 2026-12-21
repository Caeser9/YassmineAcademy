#!/usr/bin/env bash
# The automatic tests, against a database made for them: bash jenkins/test.sh <tag>
set -euo pipefail
image="yassmine-deps:${1:?tag}"
name="yassmine-test-${1:0:12}"
clean() { docker rm -f -v "$name-db" > /dev/null 2>&1 || true; docker network rm "$name" > /dev/null 2>&1 || true; }
clean; trap clean EXIT

docker network create "$name" > /dev/null
docker run -d --name "$name-db" --network "$name" --network-alias db -e POSTGRES_USER=academy -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=test postgres:18-alpine > /dev/null
for _ in $(seq 60); do docker exec "$name-db" pg_isready -q -h 127.0.0.1 -U academy -d test && break; sleep 1; done
docker run --rm --network "$name" -e DATABASE_URL=postgresql://academy:test-only@db:5432/test "$image" pnpm --filter @yassmine/api test:e2e
