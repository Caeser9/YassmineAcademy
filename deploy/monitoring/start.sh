#!/usr/bin/env bash
# Starts or updates the monitoring, next to the site and without touching it.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p ../metrics
docker compose --env-file ../.env up -d --remove-orphans --quiet-pull
# Settings are read at start: a changed file needs a restart, which takes a few seconds.
docker compose --env-file ../.env restart prometheus alertmanager blackbox grafana > /dev/null 2>&1
echo "Monitoring is running"
