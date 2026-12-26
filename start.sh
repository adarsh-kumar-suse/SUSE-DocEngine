#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
config="${1:-.env.local}"
python3 preflight.py "$config"
docker compose --env-file "$config" config --quiet
docker compose --env-file "$config" up -d --build --wait
docker compose --env-file "$config" ps
