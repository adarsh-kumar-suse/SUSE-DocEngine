# Partner Preset Snapshot

This folder contains the pinned local partner vars templates used by Structure Builder and Pipeline Studio.

- Source repository: `adarsh-kumar-suse/technical-reference-documentation`
- Snapshot date: `2026-05-13`
- Partners covered in v1: `ampere`, `clearml`, `hitachi`, `netapp`, `supermicro`, `wso2`
- Registry file: `common/partner-presets/partner-template-registry.json`
- Canonical templates: `common/partner-presets/templates/*-vars.adoc`

Runtime loader: `server.ts -> PARTNER_TEMPLATE_REGISTRY_FILE`.

## Adding custom RC partners

In **Structure Builder** (/new), select **Reference Configuration (RC)** and
click **+ Add partner** beside Primary Partner. Enter a name and choose
**Create partner**. The new partner is selected immediately and can be reused
in future RCs. Enter a partner product if applicable, then Validate and Save
Structure to open Pipeline Studio.

Custom partners are shared across authenticated users of this DocEngine
instance and are persisted in the SQLite database under DATA_DIR. Only RCs
support them. Existing pinned partner templates and GS availability are
unchanged. Custom RCs use the standard RC scaffold and draft variables seeded
with the selected SUSE products, partner and optional partner product. Fill
in versions (TBD), URLs and validation evidence before publication.

The authenticated API is POST /api/pipeline/partner-presets with JSON
{"label":"Example Partner"}. Duplicate names return 409 and invalid names return
400. The existing GET endpoint includes custom partners. Partner slugs are
generated server-side; custom names must not contain path separators or markup.

Test the lifecycle with npm run test:rc-partners (Node 22+). This test starts
a separate loopback-only server with temporary data and verifies registration,
validation, generated files, duplicate handling, and persistence after restart.
The optional browser check uses an installed playwright-core module and a
Chromium executable supplied via PLAYWRIGHT_CHROMIUM_EXECUTABLE. Run npm run
build first for the browser test. For a standalone playwright-core installation,
set PLAYWRIGHT_CORE_MODULE to its absolute index.mjs path.
