-- JSONB reorders keys. Preserve serialized evidence for the 1.6 snapshot hashes.
ALTER TABLE review_snapshots ADD COLUMN serialized text NOT NULL CHECK(serialized::jsonb=snapshot);
ALTER TABLE review_state ADD COLUMN draft_text text CHECK(draft_text::jsonb IS NOT DISTINCT FROM draft);
ALTER TABLE review_state ADD COLUMN stage_id text, ADD FOREIGN KEY(job_id,stage_id) REFERENCES generation_runs;
CREATE TABLE saved_sources (
 job_id text, pipeline_id text NOT NULL, version_id text, path relative_path, content text NOT NULL, digest sha256 NOT NULL,
 PRIMARY KEY(job_id,version_id,path), FOREIGN KEY(job_id,pipeline_id) REFERENCES jobs(id,pipeline_id),
 FOREIGN KEY(pipeline_id,version_id) REFERENCES pipeline_versions(pipeline_id,id),
 CHECK(digest=encode(sha256(convert_to(content,'UTF8')),'hex'))
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON saved_sources FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TABLE workspace_heads (
 job_id text PRIMARY KEY, version_id text NOT NULL, pipeline_id text NOT NULL,
 FOREIGN KEY(job_id,pipeline_id) REFERENCES jobs(id,pipeline_id),
 FOREIGN KEY(pipeline_id,version_id) REFERENCES pipeline_versions(pipeline_id,id)
);
