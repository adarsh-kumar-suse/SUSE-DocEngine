# SUSE DocEngine — portable V6 local lab

DocEngine creates partner-specific SUSE technical-documentation projects, reviews DOCX content, generates AsciiDoc source, and renders HTML/PDF using DAPS. Project pipelines and versions live in PostgreSQL; versioned artifacts live in MinIO.

**Local lab only, not a production deployment.** All public-facing host ports bind to loopback. Default DocEngine login is admin / admin123 for this prototype; the local demo account is not suitable for external users. Use fresh example credentials for each local installation, never production credentials. Google authentication and shared project expansion are deferred, and the Firebase configuration is a nonfunctional local placeholder.

## Requirements

- Docker Engine with Docker Compose v2 (Linux containers, x86_64 tested).
- Internet access during the initial build for pinned vendor images, the pinned MinIO public source and package dependencies.
- Sufficient disk/build resources; first build of MinIO can take several minutes.
- Python 3 is optional for the preflight helper. Docker Desktop users need Linux containers. Windows PowerShell, Linux, and macOS with an x86_64 Linux Docker environment use the same Compose commands; non-x86 architecture and other physical machines have not been validated.

## Quick start

Clone this branch, then from its root make a local configuration:

```bash
git clone --branch feature/portable-docengine-v6 --single-branch https://github.com/adarsh-kumar-suse/SUSE-DocEngine.git
cd SUSE-DocEngine
cp .env.example .env
# Edit .env: host ports, project name, and replace-local-* example passwords/tokens.
python3 preflight.py
docker compose up -d --build --wait
docker compose ps
```

On PowerShell, substitute `Copy-Item .env.example .env` for `cp`. Set `COMPOSE_PROFILES=management` in .env to start the optional fifth service, pgAdmin. Start script `./start.sh` is an optional Linux convenience.

Open the app on http://127.0.0.1:3110 (or APP_PORT). Fresh startup initializes the schema, default admin and personal project; no old pipelines, documents or object data are included.

| UI/service | Default host port | Internal service |
|---|---:|---|
| DocEngine | 3110 | suse-doc-engine:3000 |
| PostgreSQL | 15440 | postgres:5432 |
| MinIO API | 19010 | minio:9000 |
| MinIO Console | 19011 | minio:9001 |
| pgAdmin (optional) | 15060 | pgadmin:8080 |
| DAPS (private) | none | daps-renderer:8080 |

Set the listed host ports in .env to available values before first start. Keep internal service names/ports unchanged. In the MinIO console use your MINIO_ROOT_USER/MINIO_ROOT_PASSWORD. In pgAdmin use PGADMIN_DEFAULT_EMAIL/PGADMIN_DEFAULT_PASSWORD; register PostgreSQL at hostname postgres, port 5432, maintenance DB POSTGRES_DB, user POSTGRES_USER. The app has separate scoped PostgreSQL/MinIO identities. Never attach the Docker socket.

## Feature workflow

1. Login, then Start a Project; choose a partner and validate the structure.
2. Open your project, create additional pipelines or versions (copy previous or start fresh, with change summary).
3. Upload DOCX in Pipeline Studio, review and freeze, generate a draft, render HTML/PDF and Save to Workspace.
4. Variable Catalog reads the pinned official SUSE TRD source and can manually refresh with Auto-Sync. In the Saved Workspace vars editor, select variables by partner and RC/GS source, review source evidence and reusable badges, preview and approve; validate the final variables and reopen to verify persistence. Existing import restrictions and conflict handling remain intact.
5. PostgreSQL tracks metadata and source revisions; MinIO stores versioned objects. The app communicates with the private DAPS service. Render provenance recording remains deferred.

## Data lifecycle

Named volumes are prefixed by COMPOSE_PROJECT_NAME and suffixes from .env. `docker compose down` stops services while preserving data; start again using `docker compose up -d --wait`. For a fresh independent instance, choose a new COMPOSE_PROJECT_NAME, new free ports, and new secrets. Never run `down -v` on data you want to retain. Initialized database and bucket credentials are not changed by editing .env later.

## Build and test

The app Dockerfile builds frontend/backend using the lockfile; the renderer uses the pinned DAPS toolchain image; PostgreSQL and pgAdmin use pinned images. The MinIO Dockerfile verifies the SHA-256 of the historical public source archive, builds it from source and includes upstream license/notice; see [MinIO notes](minio/README.md). The upstream community build is archived/unpatched: use only locally for synthetic testing.

For source regressions, with Node 24 and Python 3.11:
```bash
cd app
npm ci
npm run typecheck:ui
npm test
python3 -m unittest discover -s tests -p test_trd_sync.py
python3 scripts/trd_catalog.py --check
npm run build
```

Docker app-only rebuild: `docker compose build suse-doc-engine && docker compose up -d --no-deps --no-build suse-doc-engine`. Keep prior images tagged for intentional rollback. No database schema changes were introduced by this cleanup.

See TASK_PLAN.md and PROGRESS.md for release checks. Runtime volumes, logs, real partner documents, private configuration, caches/build artifacts and credentials must never be committed.
