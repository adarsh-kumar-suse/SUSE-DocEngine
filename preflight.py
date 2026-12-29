#!/usr/bin/env python3
import ipaddress, re, socket, sys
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
bind = config.get("APP_BIND_HOST", "127.0.0.1")
opt = config.get("LAB_ALLOW_LAN", "false")
host = config.get("APP_HOST", "127.0.0.1")
if opt not in ("true", "false") or bind not in ("127.0.0.1", "0.0.0.0"):
    sys.exit("APP_BIND_HOST must be 127.0.0.1 or 0.0.0.0; LAB_ALLOW_LAN must be true or false.")
lan = bind == "0.0.0.0"
if not lan:
    if opt != "false" or host != "127.0.0.1":
        sys.exit("Loopback mode requires APP_HOST=127.0.0.1 and LAB_ALLOW_LAN=false.")
else:
    try:
        addr = ipaddress.IPv4Address(host)
        private = any(addr in ipaddress.IPv4Network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
    except ValueError:
        private = False
    if opt != "true" or config.get("LAB_DEMO_MODE", "false") != "false" or not private:
        sys.exit("LAN mode requires LAB_ALLOW_LAN=true, LAB_DEMO_MODE=false and an actual RFC1918 private IPv4 APP_HOST.")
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
            sock.bind((bind if k == "APP_PORT" else "127.0.0.1", port))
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
if lan:
    secrets = [human_password, config.get("DOCENGINE_DB_PASSWORD", ""), config.get("S3_SECRET_KEY", ""), config.get("DAPS_RENDER_TOKEN", "")]
    if len(set(secrets)) != 4 or any(
        not re.fullmatch(r"[A-Za-z0-9._~-]{%d,128}" % (32 if i == 3 else 24), value)
        or not re.search(r"[A-Za-z]", value) or not re.search(r"[0-9._~-]", value)
        or value.startswith("replace-local-") for i, value in enumerate(secrets)
    ):
        sys.exit("LAN mode requires distinct URL-safe human, DB, MinIO and DAPS secrets (24+ characters; DAPS 32+).")
print(
    "Config and free host ports PASS: " + ", ".join(k + "=" + config[k] for k in keys)
)
