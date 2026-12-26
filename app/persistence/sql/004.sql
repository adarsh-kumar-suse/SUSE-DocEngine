ALTER TABLE projects ADD COLUMN archived_at timestamptz;
CREATE UNIQUE INDEX project_slug_unique ON projects(slug);
CREATE INDEX pipeline_origins ON project_pipelines(base_job_id);
CREATE INDEX archived_jobs ON jobs(removed_at) WHERE removed_at IS NOT NULL;
