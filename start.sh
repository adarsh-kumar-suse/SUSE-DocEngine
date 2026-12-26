#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
python3 preflight.py
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
