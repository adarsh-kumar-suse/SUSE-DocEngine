#!/usr/bin/env python3
import re, socket, sys
from pathlib import Path

f = Path(sys.argv[1] if len(sys.argv) > 1 else ".env.local")
if not f.is_file():
    sys.exit("Copy .env.example to .env.local first.")
config = {}
for line in f.read_text().splitlines():
    line = line.strip()
    if not line or line.startswith("#"):
        continue
    k, sep, v = line.partition("=")
    if not sep:
        sys.exit("Invalid config line")
    config[k] = v
if any(value.startswith("replace-local-") for value in config.values()):
    sys.exit("Replace all example passwords and tokens in the private env file.")
keys = ["APP_PORT", "POSTGRES_PORT", "MINIO_API_PORT", "MINIO_CONSOLE_PORT"]
if "management" in config.get("COMPOSE_PROFILES", "").split(","):
    keys.append("PGADMIN_PORT")
if config.get("APP_HOST") != "127.0.0.1":
    sys.exit("APP_HOST must be 127.0.0.1 for local prototype")
ports = []
for k in keys:
    try:
        port = int(config[k])
        assert 1024 <= port <= 65535
    except Exception:
        sys.exit(k + " must be an integer from 1024 to 65535")
    if port in ports:
        sys.exit("Duplicate host port: " + str(port))
    ports.append(port)
    try:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", port))
    except OSError:
        sys.exit(
            k
            + " port "
            + str(port)
            + " is already busy; change it in your local env file"
        )
human_user = config.get("LAB_ADMIN_USERNAME") or config.get("POSTGRES_USER", "")
human_password = config.get("LAB_ADMIN_PASSWORD") or config.get("POSTGRES_PASSWORD", "")
demo = config.get("LAB_DEMO_MODE", "false")
if demo not in ("true", "false"):
    sys.exit("LAB_DEMO_MODE must be true or false")
if not re.fullmatch("[a-z_][a-z0-9_]{2,62}", human_user):
    sys.exit("LAB_ADMIN_USERNAME must be a lowercase SQL-compatible identifier (3-63 characters)")
if not re.fullmatch("[A-Za-z0-9._~-]{8,128}", human_password):
    sys.exit("LAB_ADMIN_PASSWORD needs URL-safe characters, at least 8")
if (demo == "true" or human_password == "admin123") and not (
    demo == "true" and human_user == "admin" and human_password == "admin123"
):
    sys.exit("Explicit local demo requires LAB_DEMO_MODE=true and admin/admin123")
for k in ["POSTGRES_DB", "DOCENGINE_DB_USER"]:
    if not re.fullmatch("[a-zA-Z_][a-zA-Z0-9_]{0,62}", config.get(k, "")):
        sys.exit(k + " must be a simple SQL identifier")
if not re.fullmatch("[A-Za-z0-9._~-]{8,128}", config.get("DOCENGINE_DB_PASSWORD", "")):
    sys.exit("DB app password needs URL-safe characters, at least 8")
if human_user == config.get("DOCENGINE_DB_USER"):
    sys.exit("Use separate app database role")
if (config.get("LAB_ADMIN_USERNAME") or config.get("MINIO_ROOT_USER")) == config.get("S3_ACCESS_KEY"):
    sys.exit("Use separate MinIO app identity")
if human_password in (config.get("DOCENGINE_DB_PASSWORD"), config.get("S3_SECRET_KEY"), config.get("DAPS_RENDER_TOKEN")):
    sys.exit("Use separate private service credentials, not the human login password")
if len(config.get("DAPS_RENDER_TOKEN", "")) < 32:
    sys.exit("DAPS token requires 32 characters")
print(
    "Config and free host ports PASS: " + ", ".join(k + "=" + config[k] for k in keys)
)
