# SUSE DocEngine — Portable V6

A local documentation engineering workspace for partner-specific SUSE technical documents: **project-first workflow, versioned pipelines, DOCX review, AsciiDoc, actual DAPS HTML/PDF, and durable PostgreSQL + MinIO storage.**

## Demo video

[![Watch the cinematic product demo](docs/media/docengine-v6-demo-poster.jpg)](docs/media/docengine-v6-demo.mp4)

[Watch or download the corrected full-quality 1080p demo (4:06)](docs/media/docengine-v6-demo.mp4).

## User Manual

See the illustrated [User Manual](./USER_MANUAL.md) for first launch, project/version setup, DOCX review, actual rendering, variable catalog and persistent storage.

## Features

- Project-first dashboard, fixed partner per project and independently tracked pipeline versions.
- Personal project workspace; create a version by copying prior content/assets or starting fresh, with a change summary.
- Existing Structure Builder for GS/RC, partner/product selection, inline validation and reusable variables.
- DOCX upload, review/editor, title/subtitle candidates, review freeze and staged draft generation.
- Separate DAPS rendering service generates actual HTML and PDF; explicit Save keeps source and reviewed output separate.
- Official SUSE TRD Variable Catalog refresh via GitHub Auto-Sync. Filter by source partner/type; select reusable variables, inspect original source evidence, preview/approve, save and validate.
- PostgreSQL metadata/source revision storage, MinIO versioned document/artifact storage, isolated application identities and retained volume state.
- Light and dark desktop themes, optional pgAdmin and MinIO Console for local inspection.

## Architecture

```mermaid
flowchart LR
  Browser["Chrome / desktop browser"] -->|"Loopback APP_PORT"| App["DocEngine container<br/>React UI + Node/Express API"]
  App -->|"SQL metadata + revisions"| Pg[("PostgreSQL<br/>project volume")]
  App -->|"Versioned document objects"| Store[("MinIO<br/>artifact volume")]
  App -->|"Private token-authenticated render API"| DAPS["DAPS renderer<br/>HTML / PDF"]
  DAPS -->|"Shared private spool"| App
  Admin["Optional pgAdmin"] --> Pg
  App -.->|"Explicit Auto-Sync: public read only"| GitHub["Pinned SUSE TRD catalog"]
```

DAPS has no published host port and no Docker socket. PostgreSQL and MinIO use separate application credentials; published UI, storage, and management ports bind only to loopback. MinIO stores document binaries and render artifacts, while PostgreSQL records job, project, version, source and object metadata. Persistent volumes are owned by the Compose project.

## Components

| Component | Tested version / dependency |
|---|---|
| DocEngine | V6, React 19.2.5 / Vite 6.4.2 / TypeScript 5.8.3 |
| Application API | Node 24.24.0, Express 4.22.1, pg 8.23.1 |
| DOCX and renderer tooling | Python 3.11.2 inside application image; DAPS 4.0.~beta19 toolchain (pinned image digest) |
| PostgreSQL | 17.12 (Debian bookworm image pinned by SHA-256) |
| MinIO | Historical Community RELEASE.2025-10-15T17-29-55Z, commit 9e49d5e7a648f00e26f2246f4dc28e6b07f8c84a, built from SHA-256-verified public source using Go 1.24.8 |
| pgAdmin | Optional pinned pgAdmin 4 image |
| Container environment | Docker Desktop Linux/amd64, Engine 27.4.0 and Compose v2.31.0-desktop.2; previous separate Linux x86-64 Compose verification |

The Node dependencies use the committed lockfile. App/DAPS/PostgreSQL/pgAdmin base images are pinned; MinIO public source archive is checksum-verified before compiling.

## Requirements

- Docker with Compose v2; on Windows use Docker Desktop **Linux containers**, running and healthy.
- Tested on Linux/amd64 (including Docker Desktop on Windows); unsupported architectures are not yet validated.
- Internet on the first build to pull vendor images, package dependencies and the pinned MinIO public source; the first MinIO Go build can take several minutes.
- Sufficient local disk and memory; all generated workspace data is stored in project-scoped Docker volumes.
- A desktop browser, preferably Chrome. Python 3 is optional for the preflight helper, not required for the containerized application.

## Install / configure

Clone this feature branch into a folder you choose. These commands build and start the container stack locally; no prior Docker volumes or EC2 state are required.

**Windows PowerShell**

```powershell
git clone --branch feature/portable-docengine-v6 --single-branch https://github.com/adarsh-kumar-suse/SUSE-DocEngine.git
Set-Location SUSE-DocEngine
Copy-Item .env.example .env.local
notepad .env.local
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up -d --build --wait
docker compose --env-file .env.local ps
```

**Linux / macOS with Linux containers**

```bash
git clone --branch feature/portable-docengine-v6 --single-branch https://github.com/adarsh-kumar-suse/SUSE-DocEngine.git
cd SUSE-DocEngine
cp .env.example .env.local
# Edit .env.local with a text editor before starting.
python3 preflight.py .env.local  # optional host-port/config check
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up -d --build --wait
docker compose --env-file .env.local ps
```

Both tracked **.env** and **.env.example** contain identical public placeholder templates. Copy one to an ignored private .env.local, then use the explicit --env-file argument. Replace all example passwords/tokens for the local instance, select unused host ports, and choose a unique COMPOSE_PROJECT_NAME. Set LAB_ADMIN_USERNAME and LAB_ADMIN_PASSWORD once for DocEngine, PostgreSQL administrator, MinIO root and the pgAdmin password. pgAdmin uses PGADMIN_DEFAULT_EMAIL as its username. Keep separate DOCENGINE_DB_PASSWORD, S3_SECRET_KEY and DAPS_RENDER_TOKEN values for the internal service identities. Keep **.env.local private**, and never save configured values to either tracked template. Set COMPOSE_PROFILES=management to include optional pgAdmin; leave it empty for exactly four core services. The pgAdmin initial database setup may be slower than the four core services; wait for its login page before using it.

### Ports

Edit the host-port variables before first start. Internal names/ports are fixed.

| Service | Env key | Example host port | Internal |
|---|---|---:|---|
| DocEngine UI/API | APP_PORT | 3110 | suse-doc-engine:3000 |
| PostgreSQL | POSTGRES_PORT | 15440 | postgres:5432 |
| MinIO API | MINIO_API_PORT | 19010 | minio:9000 |
| MinIO Console | MINIO_CONSOLE_PORT | 19011 | minio:9001 |
| pgAdmin optional | PGADMIN_PORT | 15060 | pgadmin:8080 |
| DAPS renderer | not published | — | daps-renderer:8080 |

Open http://127.0.0.1:3110 (or your APP_PORT). For an explicit localhost-only demo, set LAB_ADMIN_USERNAME=admin, LAB_ADMIN_PASSWORD=admin123 and LAB_DEMO_MODE=true in the private .env.local. Only this exact configured pair displays a public demo hint. For a normal fresh install choose a custom username/password, set LAB_DEMO_MODE=false and use those configured values; the UI never displays a custom password. The app seeds one default admin, empty projects/pipelines, and an empty versioned MinIO bucket. The tested Windows laptop used APP_PORT 3120, POSTGRES_PORT 15445, MINIO_API_PORT 19020, MINIO_CONSOLE_PORT 19021, PGADMIN_PORT 15065; these are configuration choices, not required defaults.

## Source layout

```text
app/
  src/            React page/component/UI code
  backend/        Python DOCX extraction and metadata helpers
  persistence/    PostgreSQL, repository, object storage, SQL migrations
  container/      Private DAPS/S3 client scripts
  common/         TRD templates and preset assets
  catalog/        Verified public TRD catalog
  scripts/        Catalog rebuild/sync and renderer helper
  unit-tests/     Deterministic regressions and synthetic fixtures
renderer/         Private DAPS service/Dockerfile
minio/            Pinned source build and bootstrap/Dockerfile
postgres/         DB and optional pgAdmin initialization
qa/               Reusable synthetic end-to-end tests (outside runtime)
docs/             Actual local screenshots and demo assets
```

## Lifecycle

- First install: docker compose --env-file .env.local up -d --build --wait
- Start existing data: docker compose --env-file .env.local up -d --wait
- Stop while retaining volume data: docker compose --env-file .env.local down
- Build/recreate only updated app: docker compose --env-file .env.local build suse-doc-engine, then docker compose --env-file .env.local up -d --no-deps --no-build suse-doc-engine
- To inspect mappings: docker compose --env-file .env.local ps and the MinIO Console / pgAdmin UI. Use your local env credentials; the app uses independent scoped storage identities.
- Keep COMPOSE_PROJECT_NAME unique; never run docker compose --env-file .env.local down -v against data you want to keep. Changing bootstrap credentials after volume creation does not automatically rotate initialized credentials. Existing installations may retain their legacy service environment names; do not change them or add LAB_ADMIN_* on initialized volumes without a separately planned migration.

## Source and QA checks

With Node 24 and Python 3.11 in a Linux environment (Docker on Windows is recommended for symlink-based tests):

```bash
cd app
npm ci
npm run typecheck:ui
npm test
python3 -m unittest discover -s unit-tests -p test_trd_sync.py
python3 scripts/trd_catalog.py --check
npm run build
```

See [QA instructions](./qa/README.md) and [verification checkpoint](./PROGRESS.md) for actual isolated browser, rendering, variable and persistence checks. Desktop Chrome verified V1/V2/V3, Auto-Sync, saved variables, real HTML/PDF output and all 70 versioned object bytes after final saved renders. The current local S3 helper spawns a synchronous process per asset; simultaneous preview loads may temporarily slow or block the app. A performance redesign is intentionally outside this release scope. Browser screenshots generated during QA are sanitized synthetic examples. Real documents, local credentials, database exports, volume contents, logs, caches and build outputs are excluded.

## Security and limitations

**For private localhost synthetic testing only.** Do not expose this release to the internet or deploy with its prototype default admin credential. See [SECURITY.md](./SECURITY.md). The MinIO Community build is historical and unsupported; use a supported licensed/secure storage alternative for future production deployments, subject to review. See [MinIO source and licensing](./minio/README.md).

Google authentication, shared-project expansion and recording per-render exact template/renderer provenance remain deferred. Existing personal-project pipeline versioning and source history are retained.
