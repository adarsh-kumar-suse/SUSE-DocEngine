# Local lab security boundary

This is a local prototype, not a production-ready service. The public admin/admin123 pair is available only when explicitly selected in localhost-only synthetic demo mode. A normal installation requires a custom human login, and the unauthenticated hint never exposes its password; do not expose the services on public or shared networks. Use new local PostgreSQL, MinIO and renderer credentials for every independent install. Only the placeholder .env and .env.example are tracked. Keep populated .env.local, user data, real rendered documents, private browser/test captures, external credentials, database exports and runtime volume copies out of Git. Only reviewed synthetic manual screenshots are permitted.

The DAPS service has no host-published port and no Docker socket; the app uses a private bearer-token render API. PostgreSQL and MinIO use project-scoped storage and separate application identities. Compose binds exposed ports to 127.0.0.1. Inspect network and volume scope before changing any deployment.

The pinned archived MinIO Community release is an unsupported historical component with potential unpatched vulnerabilities. See minio/README.md for source/licensing and use it only on a private synthetic local lab. Production deployment requires authentication, supported dependencies, security hardening and a separate review. External Google auth and shared-project expansion are deferred.

The feature branch tip intentionally removes historical runtime files tracked in main. Existing public Git history is unchanged; avoid treating older snapshots as a clean release.
