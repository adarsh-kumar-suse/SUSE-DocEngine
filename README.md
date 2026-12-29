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
- V7: download final saved reference source ZIP from Studio and pipeline/version tables; opt-in trusted private IPv4 LAN access (default loopback).

## Architecture

```mermaid
flowchart LR
  Browser["Chrome / desktop browser"] -->|"Loopback / opt-in private LAN APP_PORT"| App["DocEngine container<br/>React UI + Node/Express API"]
  App -->|"SQL metadata + revisions"| Pg[("PostgreSQL<br/>project volume")]
  App -->|"Versioned document objects"| Store[("MinIO<br/>artifact volume")]
  App -->|"Private token-authenticated render API"| DAPS["DAPS renderer<br/>HTML / PDF"]
  DAPS -->|"Shared private spool"| App
  Admin["Optional pgAdmin"] --> Pg
  App -.->|"Explicit Auto-Sync: public read only"| GitHub["Pinned SUSE TRD catalog"]
```

DAPS has no published host port and no Docker socket. PostgreSQL and MinIO use separate application credentials; published storage and management ports bind only to loopback; DocEngine UI binds to loopback by default, with explicit V7 trusted private LAN opt-in. MinIO stores document binaries and render artifacts, while PostgreSQL records job, project, version, source and object metadata. Persistent volumes are owned by the Compose project.

## Components

| Component | Tested version / dependency |
|---|---|
| DocEngine | V7 branch (V6 foundation), React 19.2.5 / Vite 6.4.2 / TypeScript 5.8.3 |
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

Clone the V7 release branch into a folder you choose. These commands build and start the container stack locally; no prior Docker volumes or EC2 state are required.

**Windows PowerShell**

```powershell
git clone --branch V7 --single-branch https://github.com/adarsh-kumar-suse/SUSE-DocEngine.git
Set-Location SUSE-DocEngine
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
notepad .env.local
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up -d --build --wait
docker compose --env-file .env.local ps
```

**Linux / macOS with Linux containers**

```bash
git clone --branch V7 --single-branch https://github.com/adarsh-kumar-suse/SUSE-DocEngine.git
cd SUSE-DocEngine
test -e .env.local || cp .env.example .env.local
# Edit .env.local with a text editor before starting.
python3 preflight.py .env.local  # optional host-port/config check
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up -d --build --wait
docker compose --env-file .env.local ps
```

Both tracked **.env** and **.env.example** contain identical public placeholder templates. Copy one to an ignored private .env.local, then use the explicit --env-file argument. Replace all example passwords/tokens for the local instance, select unused host ports, and choose a unique COMPOSE_PROJECT_NAME. Set LAB_ADMIN_USERNAME and LAB_ADMIN_PASSWORD once for DocEngine, PostgreSQL administrator, MinIO root and the pgAdmin password. pgAdmin uses PGADMIN_DEFAULT_EMAIL as its username. Keep separate DOCENGINE_DB_PASSWORD, S3_SECRET_KEY and DAPS_RENDER_TOKEN values for the internal service identities. Keep **.env.local private**, and never save configured values to either tracked template. Set COMPOSE_PROFILES=management to include optional pgAdmin; leave it empty for exactly four core services. The pgAdmin initial database setup may be slower than the four core services; wait for its login page before using it.

### Choose your access mode (fresh installation)

**A. Localhost-only synthetic demo** (optional, not a default): in your private `.env.local`, set the following values only for a disposable demo. Generate independent internal DB/S3/DAPS secrets as described below.

```dotenv
APP_BIND_HOST=127.0.0.1
APP_HOST=127.0.0.1
APP_PORT=3110
LAB_ALLOW_LAN=false
LAB_DEMO_MODE=true
LAB_ADMIN_USERNAME=admin
LAB_ADMIN_PASSWORD=admin123
```

Open `http://127.0.0.1:3110`. This well-known login is intentionally public and **must never be used in LAN mode**. Do not use it for real documents or public access.

**B. Normal private localhost installation**: leave loopback binding and demo disabled. Replace placeholders with unique locally generated values before starting.

```dotenv
APP_BIND_HOST=127.0.0.1
APP_HOST=127.0.0.1
APP_PORT=3110
LAB_ALLOW_LAN=false
LAB_DEMO_MODE=false
LAB_ADMIN_USERNAME=docengine_admin
LAB_ADMIN_PASSWORD=<generate-a-unique-private-password>
DOCENGINE_DB_PASSWORD=<generate-a-different-private-password>
S3_SECRET_KEY=<generate-another-private-secret>
DAPS_RENDER_TOKEN=<generate-a-different-private-token>
```

Use the following **local generation commands**, not these placeholder strings. Run them only in a private terminal; they display generated values locally for insertion into `.env.local`. Do not paste the output into Git, logs, shared messages or screenshots. Each line is independent.

Windows PowerShell:
```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
foreach ($name in 'LAB_ADMIN_PASSWORD','DOCENGINE_DB_PASSWORD','S3_SECRET_KEY','DAPS_RENDER_TOKEN') {
  $bytes = New-Object byte[] 32
  $rng.GetBytes($bytes)
  "$name=$([BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant())"
}
$rng.Dispose()
```

Linux/macOS:
```bash
for key in LAB_ADMIN_PASSWORD DOCENGINE_DB_PASSWORD S3_SECRET_KEY DAPS_RENDER_TOKEN; do
  printf '%s=' "$key"
  openssl rand -hex 32
done
```

**C. Opt-in private LAN access (V7):** only if your machine and clients are on an approved trusted private network and your firewall restricts access to the intended clients. The same strong private secrets from B are required. Example private IPv4 address `192.168.1.50` is illustrative: replace it with your server's actual private IPv4 address.

```dotenv
APP_BIND_HOST=0.0.0.0
APP_HOST=192.168.1.50
APP_PORT=3110
LAB_ALLOW_LAN=true
LAB_DEMO_MODE=false
LAB_ADMIN_USERNAME=docengine_admin
LAB_ADMIN_PASSWORD=<your-unique-generated-private-password>
```

Clients open `http://192.168.1.50:3110` (substitute the real private IP). `APP_BIND_HOST` is the host bind address; **never use `0.0.0.0` as `APP_HOST` or a browser URL**. V7 validates one canonical RFC1918 IPv4 authority (10/8, 172.16/12, 192.168/16), exact Host/CORS, explicit LAN opt-in, non-demo mode and distinct URL-safe credentials (at least 24 characters each; DAPS 32+). Public IPs, hostnames, mismatched authority and demo credentials are rejected. The server does not listen with invalid settings. Only the DocEngine app port is published on all interfaces; PostgreSQL, MinIO and optional pgAdmin stay bound to loopback, and DAPS is internal.

**HTTP LAN mode is a trusted-lab feature, not secure production or Internet hosting:** HTTP does not encrypt credentials or documents on the LAN. Restrict inbound app port to your approved private clients using your firewall/network policy. Do not open ports on public Wi-Fi, VPN/untrusted interfaces, router NAT or the Internet. For real multi-user sensitive workloads use a separately reviewed TLS reverse proxy and supported security/storage stack. No automatic firewall changes are made. New local LAN signups/sign-ins require at least 16 characters. Existing short-password accounts will not authenticate in LAN mode; the original local volume is not modified. Existing demo-password accounts or mismatched initialized administrator credentials block LAN startup rather than being silently reset. Use a new private LAN project/volume if appropriate, or plan an authorized credentials migration separately.

**Fresh install image tags:** for a separate V7 lab on a machine already running V6, choose a unique `COMPOSE_PROJECT_NAME`, unused ports and distinct local build tags in `.env.local`, for example `DOCENGINE_APP_IMAGE=suse-doc-engine:v7`, `DOCENGINE_DAPS_IMAGE=suse-doc-engine-daps:v7`, `DOCENGINE_MINIO_IMAGE=suse-doc-engine-minio:v7`. These are locally built image names, not pre-published registry images. The first build needs Internet and may take several minutes.

### If upgrading an existing V6 installation (preserve data)

- If your checkout has locally modified tracked files (`git status --short`), especially `renderer/Dockerfile`, `compose.yaml` or `.env`, **do not overwrite, reset, stash private credentials, or force-pull**. Clone V7 into a new sibling folder as above; leave your old checkout untouched. Reconcile intentional nonsecret customizations separately. Never publish a dirty working tree or a patch containing credentials.
- Keep a secure backup of your initialized PostgreSQL/MinIO/DocEngine state before upgrading. For an in-place data upgrade keep the exact existing private `.env.local`, `COMPOSE_PROJECT_NAME`, volume suffixes, and initialized human/internal credentials; copy `.env.local` privately to the V7 checkout only if intentionally reusing those same volumes. Stop the old project while retaining volumes; validate the new Compose config before starting V7 with the same project identity. Never run `down -v` or delete volumes to repair startup.
- Do not set demo mode true with a custom password, and never expect editing `.env.local` to rotate initialized PostgreSQL or app passwords. If the existing deployment used legacy credential names, preserve those values and follow a separately approved migration. New independent V7 test installs should instead use a new project name and fresh private secrets and volumes.

### Startup troubleshooting

- The old V6 DAPS base digest was removed from the registry. V7 uses the verified immutable upstream multiarchitecture digest `sha256:0b0d390a6262d4a82656184b0023ff4cb3c709a725946b64388e079198b92a3c`; no manual Dockerfile edit or mutable `latest` is needed. If a pinned image is ever unavailable in the future, report the exact build error; do not silently use an unverified image.
- If the app fails to start because demo mode is incompatible with your credentials, keep `LAB_DEMO_MODE=false` and your existing initialized password for a normal private install. For localhost mode use `APP_HOST=127.0.0.1`; for the V7 LAN mode follow C with actual private IPv4 and strong credentials. Changing a private address alone cannot change a published bind.
- PostgreSQL `28P01` / password authentication failed after changing `.env.local` usually means the persisted database role password does not match the new environment. `pg_isready` shows readiness, not application authentication. For an initialized volume, restore the original private app-role secret or have the authorized database administrator deliberately rotate that role and update its private env in a planned maintenance procedure; never reset the volume. Verify the configured app-role TCP login without printing its password:

```bash
docker compose --env-file .env.local exec -T postgres sh -lc 'PGPASSWORD="$DOCENGINE_DB_PASSWORD" psql -h 127.0.0.1 -U "$DOCENGINE_DB_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -Atqc "SELECT current_user,current_database()"'
```

- If preflight reports busy ports on restart, the current helper checks free host ports rather than identifying its own running Compose containers. Inspect `docker compose --env-file .env.local ps`; retain expected existing ports. Only choose a different unused port for a distinct fresh project.

### Download the final source (V7)

After explicitly saving the reviewed draft and any source/variable edits, open Studio → **Saved Workspace** → **Download Source ZIP** (or use the compact download icon beside Studio/Edit/Delete in your pipeline/version tables). The authenticated download is an ordinary `.zip` containing the selected version's saved reference source: DC, main AsciiDoc, vars, docinfo and required saved media/shared source files with original relative paths. Shared dependencies and the sanctioned `images`→`media` alias are materialized as regular files for portable extraction. Unsaved/fresh revisions and unverifiable copied versions are not downloadable. Generated build HTML/PDF, raw DOCX, database contents, internal mutable manifest and unrelated workspaces are excluded. Use normal Chrome to save the file to its configured Downloads folder (automation test browsers may instead route downloads to temporary artifact storage).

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

By default open http://127.0.0.1:3110 (or your APP_PORT); for the explicit LAN mode use the configured private IPv4 APP_HOST and APP_PORT. For an explicit localhost-only demo, set LAB_ADMIN_USERNAME=admin, LAB_ADMIN_PASSWORD=admin123 and LAB_DEMO_MODE=true in the private .env.local. Only this exact configured pair displays a public demo hint. For a normal fresh install choose a custom username/password, set LAB_DEMO_MODE=false and use those configured values; the UI never displays a custom password. The app seeds one default admin, empty projects/pipelines, and an empty versioned MinIO bucket. The tested Windows laptop used APP_PORT 3120, POSTGRES_PORT 15445, MINIO_API_PORT 19020, MINIO_CONSOLE_PORT 19021, PGADMIN_PORT 15065; these are configuration choices, not required defaults.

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

**For private synthetic lab testing only.** Default loopback; opt-in trusted private LAN HTTP is not production security or an Internet service. Do not expose this release to the internet or deploy with its prototype default admin credential. See [SECURITY.md](./SECURITY.md). The MinIO Community build is historical and unsupported; use a supported licensed/secure storage alternative for future production deployments, subject to review. See [MinIO source and licensing](./minio/README.md).

Google authentication, shared-project expansion and recording per-render exact template/renderer provenance remain deferred. Existing personal-project pipeline versioning and source history are retained.
