# Portable release checklist (V6)
1. Export only tested source into a clean checkout from main. Strip live data, private config, caches and test artifacts.
2. Standardize dependency/image/port/environment documentation, pin MinIO source, safe local defaults; preserve feature behavior.
3. Run TypeScript/ui build, deterministic tests and staged secret/config checks.
4. Build Compose four core services in a unique project with new ports and fresh volumes; test synthetic document and restart persistence. Optional pgAdmin is separate.
5. Verify existing live containers unchanged; commit to new feature branch only. Push only after verification.
