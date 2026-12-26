ALTER TABLE render_runs ALTER COLUMN stage_id DROP NOT NULL,
 ADD COLUMN source_version text,
 ADD COLUMN pipeline_id text,
 ADD CHECK((stage_id IS NOT NULL AND source_version IS NULL AND pipeline_id IS NULL) OR
           (stage_id IS NULL AND source_version IS NOT NULL AND pipeline_id IS NOT NULL)),
 ADD FOREIGN KEY(job_id,pipeline_id) REFERENCES jobs(id,pipeline_id),
 ADD FOREIGN KEY(pipeline_id,source_version) REFERENCES pipeline_versions(pipeline_id,id);
CREATE INDEX saved_outputs ON render_runs(job_id,source_version,format,created_at);
