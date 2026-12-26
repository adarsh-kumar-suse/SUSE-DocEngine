CREATE DOMAIN relative_path AS text CHECK (VALUE<>'' AND VALUE !~ '(^|/)([.]{1,2}|)($|/)' AND position(chr(92) in VALUE)=0);
CREATE TABLE object_refs (
 id text PRIMARY KEY, job_id text NOT NULL REFERENCES jobs, bucket text NOT NULL, object_key relative_path NOT NULL,
 version_id text, digest sha256 NOT NULL, size_bytes bigint NOT NULL CHECK(size_bytes>=0), mime text NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','available','missing','corrupt')), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(bucket,object_key), UNIQUE(job_id,id)
);
CREATE TABLE document_uploads (
 job_id text REFERENCES jobs, version_no bigint CHECK(version_no>0), object_id text NOT NULL,
 original_filename text NOT NULL, uploaded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(job_id,version_no), FOREIGN KEY(job_id,object_id) REFERENCES object_refs(job_id,id)
);
CREATE TABLE extraction_runs (
 job_id text REFERENCES jobs, id text, upload_version bigint, source_unavailable boolean GENERATED ALWAYS AS (upload_version IS NULL) STORED,
 digest sha256 NOT NULL, extracted jsonb NOT NULL, original_json text NOT NULL,
 PRIMARY KEY(job_id,id), FOREIGN KEY(job_id,upload_version) REFERENCES document_uploads,
 CHECK(extracted=original_json::jsonb AND digest=encode(sha256(convert_to(original_json,'UTF8')),'hex'))
);
CREATE TABLE extraction_assets (
 job_id text, extraction_id text, path relative_path, object_id text NOT NULL,
 PRIMARY KEY(job_id,extraction_id,path), FOREIGN KEY(job_id,extraction_id) REFERENCES extraction_runs,
 FOREIGN KEY(job_id,object_id) REFERENCES object_refs(job_id,id)
);
CREATE TABLE review_snapshots (
 job_id text, id sha256, extraction_id text NOT NULL, snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(job_id,id),
 FOREIGN KEY(job_id,extraction_id) REFERENCES extraction_runs
);
CREATE TABLE review_state (
 job_id text PRIMARY KEY REFERENCES jobs, extraction_id text NOT NULL, checkpoint_id sha256, draft jsonb, draft_revision sha256,
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0), CHECK((draft IS NULL)=(draft_revision IS NULL)),
 FOREIGN KEY(job_id,extraction_id) REFERENCES extraction_runs, FOREIGN KEY(job_id,checkpoint_id) REFERENCES review_snapshots
);
CREATE TABLE generation_runs (
 job_id text, id text, checkpoint_id sha256 NOT NULL, manifest jsonb NOT NULL, base_version text, pipeline_id text NOT NULL,
 saved_version text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(job_id,id),
 FOREIGN KEY(job_id,pipeline_id) REFERENCES jobs(id,pipeline_id),
 FOREIGN KEY(pipeline_id,base_version) REFERENCES pipeline_versions(pipeline_id,id),
 FOREIGN KEY(pipeline_id,saved_version) REFERENCES pipeline_versions(pipeline_id,id),
 FOREIGN KEY(job_id,checkpoint_id) REFERENCES review_snapshots
);
CREATE TABLE source_files (
 job_id text, stage_id text, path relative_path, content text, object_id text, digest sha256 NOT NULL,
 PRIMARY KEY(job_id,stage_id,path), FOREIGN KEY(job_id,stage_id) REFERENCES generation_runs,
 FOREIGN KEY(job_id,object_id) REFERENCES object_refs(job_id,id), CHECK(num_nonnulls(content,object_id)=1),
 CHECK(content IS NULL OR digest=encode(sha256(convert_to(content,'UTF8')),'hex'))
);
CREATE TABLE render_runs (
 job_id text, id text, stage_id text NOT NULL, format text NOT NULL CHECK(format IN ('html','pdf')),
 entrypoint relative_path NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(job_id,id), UNIQUE(job_id,stage_id,format), FOREIGN KEY(job_id,stage_id) REFERENCES generation_runs
);
CREATE TABLE render_artifacts (
 job_id text, run_id text, path relative_path, object_id text NOT NULL, PRIMARY KEY(job_id,run_id,path),
 FOREIGN KEY(job_id,run_id) REFERENCES render_runs, FOREIGN KEY(job_id,object_id) REFERENCES object_refs(job_id,id)
);
ALTER TABLE render_runs ADD FOREIGN KEY(job_id,id,entrypoint) REFERENCES render_artifacts DEFERRABLE INITIALLY DEFERRED;
CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable history'; END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['project_activity','review_snapshots','source_files','document_uploads','extraction_runs','extraction_assets','render_artifacts','render_runs']
 LOOP EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_change()',t); END LOOP;
END $$;
