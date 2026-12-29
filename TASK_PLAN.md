# Portable release checklist (V6)
1. Export only tested source into a clean checkout from main. Strip live data, private config, caches and test artifacts.
2. Standardize dependency/image/port/environment documentation, pin MinIO source, safe local defaults; preserve feature behavior.
3. Run TypeScript/ui build, deterministic tests and staged secret/config checks.
4. Build Compose four core services in a unique project with new ports and fresh volumes; test synthetic document and restart persistence. Optional pgAdmin is separate.
5. Verify existing live containers unchanged; commit to new feature branch only. Push only after verification.

## Laptop release refinement
1. Verify clean checkout, portable env example, Linux line endings and isolated Windows Docker project.
2. Rename persistence/unit QA directories, update imports/deployment/test paths and apply deterministic Python formatting.
3. Build and test final local Compose stack with real Chrome and synthetic workflow; verify object digests/restart.
4. Write README, actual-screen USER_MANUAL, and include approved demo MP4. Stage/scan only source and approved docs, commit and re-push feature branch; main remains untouched.

5. Final Windows source/client QA, actual synthetic render and object checks (passed); verify unchanged checkout starts fresh using only private config.
6. Independent Linux Ubuntu WSL2 Compose acceptance with same candidate; only then promote feature branch.

## Portable V7 release gates
1. Branch from verified V6 a50d0e7, preserve main and V6; scoped saved-source ZIP, accessibility and private-LAN opt-in only.
2. Verify official DAPS replacement digest and cold pull/build; no mutable latest fallback.
3. Full deterministic regressions, UI typecheck/build, and actual synthetic source ZIP authorization/CRC/revision/paths, real native browser download and copy/fresh behavior.
4. Fresh unique Compose project, new volumes, normal private non-demo credentials, first-start readiness and actual DAPS render from extracted source.
5. Test opt-in LAN with exact private authority, strict Host/CORS and strong credentials; actual private Docker peer while keeping host publish loopback on the Public network test machine. No firewall changes or public exposure. Restore QA app to loopback.
6. Update README/manual and security notes, verify staged scope/no private credentials, then push only approved V7 branch after release authorization.
