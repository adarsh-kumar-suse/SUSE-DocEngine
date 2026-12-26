# Local lab security boundary

This is a local prototype, not a production-ready service. The default admin credential is intentionally limited to a localhost-only synthetic demo; do not expose the services on public or shared networks. Use new local PostgreSQL, MinIO and renderer credentials for every independent install. Do not commit .env, user data, rendered documents, browser/test captures, external service credentials, database exports or runtime volume copies.

The DAPS service has no host-published port and no Docker socket; the app uses a private bearer-token render API. PostgreSQL and MinIO use project-scoped storage and separate application identities. Compose binds exposed ports to 127.0.0.1. Inspect network and volume scope before changing any deployment.

The pinned archived MinIO Community release is an unsupported historical component with potential unpatched vulnerabilities. See minio/README.md for source/licensing and use it only on a private synthetic local lab. Production deployment requires authentication, supported dependencies, security hardening and a separate review. External Google auth and shared-project expansion are deferred.

The feature branch tip intentionally removes historical runtime files tracked in main. Existing public Git history is unchanged; avoid treating older snapshots as a clean release.
