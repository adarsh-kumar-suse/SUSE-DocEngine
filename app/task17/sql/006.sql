-- Named personal projects coexist with the legacy automatic workspace.
-- Existing rows/data and all earlier journal checksums remain unchanged.
ALTER TABLE projects ADD COLUMN fixed_partner_key text CHECK(fixed_partner_key IS NULL OR fixed_partner_key ~ '^[a-z0-9][a-z0-9-]*$');
-- is_personal=1 denotes the single automatic legacy workspace. Named
-- personal projects use fixed_partner_key as their subtype. Keeping the
-- original index intact also keeps the v1 rollback image compatible.
ALTER TABLE projects ADD CHECK(fixed_partner_key IS NULL OR is_personal=0);
CREATE FUNCTION immutable_project_partner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.fixed_partner_key IS DISTINCT FROM NEW.fixed_partner_key THEN RAISE EXCEPTION 'project partner is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_project_partner BEFORE UPDATE OF fixed_partner_key ON projects FOR EACH ROW EXECUTE FUNCTION immutable_project_partner();
-- Logical editions map to the existing jobs, which each have their own
-- independent internal revision head. No duplicate document content.
CREATE TABLE personal_pipeline_editions (
 logical_pipeline_id text NOT NULL REFERENCES project_pipelines(id),
 edition_no integer NOT NULL CHECK(edition_no>0),
 job_id text NOT NULL UNIQUE REFERENCES jobs(id),
 parent_edition_no integer,
 creation_mode text NOT NULL CHECK(creation_mode IN ('initial','copy','fresh')),
 change_summary text NOT NULL DEFAULT '' CHECK(length(change_summary)<=2000),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(logical_pipeline_id,edition_no),
 FOREIGN KEY(logical_pipeline_id,parent_edition_no) REFERENCES personal_pipeline_editions(logical_pipeline_id,edition_no),
 CHECK((edition_no=1 AND creation_mode='initial' AND parent_edition_no IS NULL) OR
       (edition_no>1 AND creation_mode IN ('copy','fresh') AND parent_edition_no IS NOT NULL AND parent_edition_no < edition_no))
);

CREATE FUNCTION edition_owner_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM jobs j JOIN project_pipelines p ON p.id=NEW.logical_pipeline_id
   JOIN projects pr ON pr.id=p.project_id
   WHERE j.id=NEW.job_id AND j.project_id=p.project_id
   AND j.owner_id=p.created_by_user_id AND pr.owner_user_id=j.owner_id
   AND pr.fixed_partner_key IS NOT NULL
   AND (NEW.edition_no<>1 OR p.base_job_id=j.id))
 THEN RAISE EXCEPTION 'edition project or owner mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER edition_owner_check BEFORE INSERT ON personal_pipeline_editions FOR EACH ROW EXECUTE FUNCTION edition_owner_check();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON personal_pipeline_editions FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TABLE personal_edition_assets (
 job_id text NOT NULL REFERENCES jobs,
 path relative_path NOT NULL,
 object_id text NOT NULL,
 PRIMARY KEY(job_id,path),
 FOREIGN KEY(job_id,object_id) REFERENCES object_refs(job_id,id)
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON personal_edition_assets FOR EACH ROW EXECUTE FUNCTION reject_change();
