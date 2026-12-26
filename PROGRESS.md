# Portable V6 release verification

- Source-only branch exported from the validated V6 app, with consistent configuration names, loopback ports, and pinned dependencies. No live environment or data committed. Google login, shared projects and render provenance are deferred.
- TypeScript UI check, 64/64 deterministic TypeScript regressions, 4/4 TRD sync fixtures, public catalog integrity (17 sources), Vite build, Python syntax and staged whitespace checks passed.
- Fresh independent Compose install (Linux x86_64, Docker Compose v2.39.4): locally built app, DAPS and MinIO images; exact four core containers healthy; zero initial pipelines/jobs/object references, one default local admin, empty versioned MinIO bucket.
- Real browser fresh admin login/project creation, synthetic DOCX extraction/review/freeze/generate, actual DAPS HTML/PDF rendering and Save passed. Catalog picker both themes, source evidence, explicit AMD variable import, Validate and reopen passed.
- Compose down/up (volumes retained), then actual readback and protected logout passed. All 40 PostgreSQL-linked versioned MinIO objects matched exact byte lengths and SHA-256 both before and after restart.
- Optional pgAdmin started as fifth service and HTTP login page served successfully.
- Original ten pre-existing running container IDs/images/start times/mounts remained unchanged. This is still a local prototype, not a production deployment. A second physical machine and non-x86 architecture were not tested.
