# SUSE DocEngine V7 - User Manual

Use this guide for a fresh local desktop installation (V7 retains the V6 workflow). The screenshots show the actual Windows Docker Desktop/Chrome synthetic test project; no customer documents are included.

## 1. Install and launch

Follow the [README](README.md) requirements and copy the tracked placeholder `.env.example` or `.env` to a private, ignored `.env.local`. Replace every `replace-local-*` value, choose available loopback ports and a unique project name. Enable `COMPOSE_PROFILES=management` only if you want pgAdmin. From the checkout:

~~~powershell
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up -d --build --wait
docker compose --env-file .env.local ps
~~~

Open `http://127.0.0.1:<APP_PORT>` in Chrome. For a fresh localhost-only demo explicitly set LAB_ADMIN_USERNAME=admin, LAB_ADMIN_PASSWORD=admin123, LAB_DEMO_MODE=true; the Email & Password tab will show the known demo pair. For a private custom login set LAB_DEMO_MODE=false and choose your LAB_ADMIN_USERNAME and LAB_ADMIN_PASSWORD; the login screen will direct you to the private configuration without showing your password. The first dashboard has no personal projects/pipelines or jobs. To use V7 trusted private LAN mode, follow the exact README opt-in and private IPv4 configuration; the public demo credential is never permitted on LAN.

![Explicit demo login hint](docs/images/33-local-demo-login.png)

![Custom mode: no password displayed](docs/images/34-custom-local-login.png)

![Empty dashboard](docs/images/01-empty-dashboard.png)

## 2. Start a personal project

From Dashboard select **Start a Project**. Enter the project name, select GS or RC, the SUSE product and partner, and the distinctive document name. The partner is locked to the project after creation. Inspect the generated reference structure and select **Validate**; after successful validation choose **Save Structure**. The application creates the project, the logical pipeline and its initial V1 job.

![New project builder](docs/images/02-start-project.png)

![Validated structure](docs/images/03-builder-validation.png)

## 3. Upload and review DOCX

Pipeline Studio displays the project and version. Click **Upload and Preview DOCX** and choose a local Word document. In **Extracted Content Review**, use Outline to navigate, Selected Block to edit or reorder blocks, Metadata to review and confirm title/subtitle candidates. Delete only material you intend to omit; Undo is available. Review source evidence before confirming the metadata. A dirty draft can be reopened without losing saved edits.

![Review editor](docs/images/04-docx-review.png)

![Review metadata](docs/images/05-metadata-review.png)

## 4. Freeze, generate and render

After review, select **Freeze & Next**. This stores the reviewed checkpoint, without replacing the saved reference source. In **Reviewed Draft**, select **Generate Draft** to inspect generated AsciiDoc source, then choose HTML or PDF and click the respective **Render Draft** button. Rendering runs in the separate DAPS container. Review both actual outputs before selecting **Save Reviewed Draft**, checking the approval box and clicking **Confirm & Save**. Existing workspace source is not changed before explicit approval.

![Frozen snapshot and generated draft](docs/images/06-frozen-draft.png)

![Confirm Save](docs/images/20-save-confirmation.png)

![Save completed](docs/images/21-save-result.png)

After confirming Save, switch to **Saved Workspace** and use the **DAPS Render** panel to generate fresh saved artifacts. Select HTML, choose the desired DC file, then click **Run DAPS HTML**. Expand the completed HTML preview to inspect the full document; choose PDF, click **Run DAPS PDF**, inspect the PDF preview and expand it. Close a full preview with Escape or its close control. The saved artifacts are stored in the same versioned MinIO prefix. In MinIO you can select the resultant PDF object and use the console's object download where available; the Studio preview itself is an inline viewer.

![Run DAPS HTML](docs/images/24-html-run.png)

![Real rendered HTML expanded](docs/images/25-html-expanded.png)

![Run DAPS PDF](docs/images/26-pdf-run.png)

![Actual PDF preview in workspace](docs/images/27-pdf-preview.png)

![Actual expanded PDF](docs/images/28-pdf-expanded.png)

## 5. Saved Workspace and Variable Catalog

Open **Saved Workspace** to inspect source files, media/assets and rendered output. From the sidebar Variable Catalog, **Auto-Sync** checks the official SUSE technical-reference-documentation repository and updates the catalog atomically if a valid revision is available. Inspect provider, GS/RC, reusable classifications, source evidence links and source revision. A sync does not replace your existing workspace variables automatically.

![Variable Catalog](docs/images/07-variable-catalog.png)

![Auto-Sync result](docs/images/22-catalog-sync-result.png)

In Studio's Saved Workspace, select the document-specific `-vars.adoc` source, then **Select variables**. Choose the source partner and GS or RC using the radio controls. Expand a reusable row to inspect its original source evidence. Select desired variables, click **Preview variables**, review proposed values/conflicts, then approve. Existing manual values are protected unless you explicitly resolve a conflict. Save the vars source, run **Validate**, and reopen the workspace to confirm it persisted.

![Saved Workspace source editor](docs/images/11-saved-workspace-editor.png)

![Reusable catalog picker](docs/images/12-variable-picker.png)

![Preview changes before approval](docs/images/13-import-preview.png)

![Validate variables](docs/images/14-variable-validation.png)

![Reopened saved variable source](docs/images/15-variable-reopen.png)

## 5a. Download final source ZIP (V7)

After explicit Save, open **Saved Workspace**, save any changed source/vars file, then select **Download Source ZIP**. The same download is offered as a compact icon next to the pipeline/version row actions. Export uses the selected version's exact saved source revision, not an unsaved draft or the current editor buffer. Fresh/unsaved and unverifiable copied versions cannot export.

In normal Chrome, the browser saves a named `.zip` to its configured Downloads location. Extract the archive to a new folder. It contains DC, main `.adoc`, `-vars.adoc`, `-docinfo.xml`, committed shared dependencies and source media with regular copies of the recognized image alias; no rendered HTML/PDF build, original DOCX, DB contents, unrelated project or internal mutable manifest. The extracted source can be shared with the document manager or added to the appropriate reference repository. See README for localhost demo, private install, and opt-in trusted private-LAN access.

## 6. Create additional pipeline versions

Return to the project. In the Pipelines/Versions section, select **New Version**. Copy the prior version (source and assets retained in an independent workspace) or start fresh (same fixed project partner, clean version). Enter a concise change summary, then create the next version. Open Studio, Edit and Delete remain available according to status. Each version has its own ID and job history.

![Project and version table](docs/images/08-project-versions.png)

![New version options](docs/images/09-version-options.png)

![Start a fresh V3](docs/images/16-fresh-version.png)

![Actual V1, V2 copy and V3 fresh](docs/images/17-versions-final.png)

## 7. Local storage and persistence

Use the `MINIO_CONSOLE_PORT` to open MinIO Console. Sign in using your shared LAB_ADMIN_USERNAME and LAB_ADMIN_PASSWORD (legacy initialized stacks can retain their existing MinIO root configuration). On first login, review and acknowledge the Community edition AGPL license notice if appropriate. Open the configured S3_BUCKET (default `docengine-artifacts`), then inspect `pipelines/<pipeline-id>-<slug>/versions/vN/`. Objects appear when a version creates artifacts; an empty fresh version need not have any object yet.

Use `PGADMIN_PORT` if you enabled the management profile. Sign in using PGADMIN_DEFAULT_EMAIL and the same shared LAB_ADMIN_PASSWORD. Expand Servers > DocEngine PostgreSQL and connect with the configured database administrator. PostgreSQL holds project, logical pipeline, version, job, source and object reference records; the reference includes the MinIO key, object version and checksum.

![Authenticated pgAdmin console](docs/images/10-pgadmin.png)

![Shared demo password authenticates pgAdmin email login](docs/images/36-shared-pgadmin-login.png)

![Same shared demo account connects to PostgreSQL admin](docs/images/35-shared-postgres-login.png)

![Connected database](docs/images/19-pgadmin-database.png)

![DocEngine schema and tables](docs/images/18-pgadmin-tables.png)


### Verified Windows lab mapping (synthetic)

| Service | Laptop port | Config key |
|---|---:|---|
| DocEngine | 3120 | APP_PORT |
| PostgreSQL host connection | 15445 | POSTGRES_PORT |
| MinIO API | 19020 | MINIO_API_PORT |
| MinIO Console | 19021 | MINIO_CONSOLE_PORT |
| pgAdmin | 15065 | PGADMIN_PORT |

Open the console at http://127.0.0.1:19021 and pgAdmin at http://127.0.0.1:15065. These are the laptop test values; configure different free ports in the ignored local env file as needed. PostgreSQL connects from a host client at 127.0.0.1:15445, but from the pgAdmin container it must use host **postgres**, port **5432**, database **docengine** and the configured LAB_ADMIN_USERNAME (legacy POSTGRES_USER on previously initialized deployments). The bootstrap registers this server automatically. If it is missing, select Register > Server, set a friendly name, then enter these connection values. Enter the private LAB_ADMIN_PASSWORD (legacy POSTGRES_PASSWORD on previously initialized deployments) when prompted; do not publish it.

The actual synthetic project is Local Portable QA WSO2 (project ID prj-1798295151343-866abaff); logical pipeline pl-1798295151360-757e4a8e; first edition job-1798295151246-30e0dc1795f9. In MinIO open bucket **docengine-artifacts** and folder:

~~~text
pipelines/pl-1798295151360-757e4a8e-rc-suse-rancher-wso2-local-portable-v6/versions/v1/
~~~

The first reviewed draft version initially had 40 exact stored object references (DOCX, images, HTML assets and PDF), each checked against PostgreSQL for exact object-version ID, byte length and SHA-256. The app-only restart preserved all 40. The later V2 copy added two independent stored DOCX/image objects under versions/v2 (job-1798296425471-9daf9a507eeb); V3 was fresh (job-1798296434318-5700c233e10b) and initially had no objects. V1, V2 and V3 were visible in actual Chrome and the 42 references all passed byte/version/checksum checks before the final saved-workspace render. The final saved-workspace HTML and PDF render increased V1 to 68 objects, and all 70 references across V1/V2/V3 passed exact PostgreSQL version, byte count and SHA-256 verification. The PostgreSQL revision history stores the AsciiDoc and variable sources separately. The console lists live keys, while the independent check includes exact version history references (70); they need not have the same count.

![Authenticated MinIO version prefixes](docs/images/29-minio-versions.png)

![V1 stored source and artifact folders](docs/images/30-minio-v1-objects.png)

![Actual rendered PDF objects](docs/images/31-minio-pdf-object.png)

![V2 independent copied DOCX and images](docs/images/32-minio-v2-objects.png) The isolated reviewed-draft outputs do not automatically become saved-workspace outputs; render the saved workspace explicitly to update those. In pgAdmin expand Databases > docengine > Schemas > docengine > Tables; inspect projects, project_pipelines, jobs, pipeline_versions (immutable internal source revisions, not the same as UI edition number), and object_refs.

This read-only query correlates the synthetic project and logical pipeline with the same job and object prefix visible in MinIO:

~~~sql
SELECT p.name, p.id AS project_id, pp.id AS pipeline_id,
       j.id AS job_id, o.bucket,
       split_part(o.object_key,'/',1) || '/' ||
       split_part(o.object_key,'/',2) || '/' ||
       split_part(o.object_key,'/',3) || '/' ||
       split_part(o.object_key,'/',4) AS version_prefix,
       count(o.id) AS object_count
FROM docengine.projects p
JOIN docengine.project_pipelines pp ON pp.project_id = p.id
JOIN docengine.jobs j ON j.project_id = p.id
LEFT JOIN docengine.object_refs o ON o.job_id = j.id
WHERE p.name = 'Local Portable QA WSO2'
GROUP BY p.name,p.id,pp.id,j.id,o.bucket,version_prefix
ORDER BY j.id;
~~~

For individual object versions, inspect object_refs columns object_key, bucket, version_id, size_bytes, digest, job_id and mime. Only synthetic lab data is illustrated.

To stop and restart while retaining data:

~~~powershell
docker compose --env-file .env.local down
docker compose --env-file .env.local up -d --wait
~~~

![Restart restored imported variable](docs/images/23-restart-readback.png)

Do not use `down -v` or rename the project/volumes unless intentionally deleting or separating lab data. The app is a private localhost prototype; do not expose the database or storage ports publicly.

See [README](README.md) for configuration, [QA](qa/README.md) for reproducible synthetic verification, and [security and licensing](SECURITY.md) for the local lab limitations.
