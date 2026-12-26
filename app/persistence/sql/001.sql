CREATE DOMAIN sha256 AS text CHECK (VALUE ~ '^[0-9a-f]{64}$');
CREATE TABLE user_profiles (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  provider TEXT NOT NULL,
  username TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  is_personal INTEGER CHECK(is_personal IN (0,1)) NOT NULL DEFAULT 0,
  workspace_path TEXT,
  git_repo TEXT,
  git_provider TEXT NOT NULL DEFAULT 'github',
  git_default_branch TEXT NOT NULL DEFAULT 'main',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES user_profiles(id),
  github_token TEXT CHECK (github_token LIKE 'v1.%'),
  default_repo TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user_profiles(id),
  role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(project_id, user_id),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE TABLE project_invites (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  email TEXT NOT NULL,
  invited_by_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
  token_hash sha256 NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_by_user_id TEXT REFERENCES user_profiles(id),
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE TABLE project_pipelines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  base_job_id TEXT,
  legacy_base_job_id TEXT,
  UNIQUE(project_id, id),
  UNIQUE(project_id, base_job_id),
  default_branch TEXT NOT NULL DEFAULT 'main',
  latest_version_no INTEGER NOT NULL DEFAULT 0,
  head_version_id TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(project_id, slug),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE TABLE pipeline_versions (
  id TEXT PRIMARY KEY,
  pipeline_id TEXT NOT NULL,
  version_no INTEGER NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  parent_version_id TEXT,
  base_version_id TEXT,
  source_job_id TEXT,
  legacy_source_job_id TEXT,
  UNIQUE(pipeline_id,id),
  change_summary TEXT,
  content_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'working',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(pipeline_id, version_no),
  FOREIGN KEY(pipeline_id) REFERENCES project_pipelines(id)
);

CREATE TABLE merge_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  pipeline_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL,
  target_version_id TEXT,
  source_branch_id TEXT,
  target_branch_id TEXT,
  source_commit_id TEXT,
  target_commit_id TEXT,
  linked_work_item_id TEXT,
  created_by_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  approval_user_id TEXT REFERENCES user_profiles(id),
  approved_at TIMESTAMPTZ,
  merged_by_user_id TEXT REFERENCES user_profiles(id),
  merged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id),
  FOREIGN KEY(pipeline_id) REFERENCES project_pipelines(id)
);

CREATE TABLE project_branches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  pipeline_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  base_version_id TEXT,
  head_version_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(pipeline_id, name),
  FOREIGN KEY(project_id) REFERENCES projects(id),
  FOREIGN KEY(pipeline_id) REFERENCES project_pipelines(id)
);

CREATE TABLE pipeline_commits (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  pipeline_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  message TEXT NOT NULL,
  author_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  linked_work_item_id TEXT,
  git_sha TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  created_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id),
  FOREIGN KEY(pipeline_id) REFERENCES project_pipelines(id),
  FOREIGN KEY(branch_id) REFERENCES project_branches(id)
);

CREATE TABLE project_work_items (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'task',
  state TEXT NOT NULL DEFAULT 'open',
  created_by_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  assignee_user_id TEXT REFERENCES user_profiles(id),
  pipeline_id TEXT,
  branch_id TEXT,
  merge_request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE TABLE project_activity (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES user_profiles(id),
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE TABLE migration_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX personal_project ON projects(owner_user_id) WHERE is_personal=1;
CREATE UNIQUE INDEX account_email ON user_profiles(lower(trim(email))) WHERE trim(email)<>'';
CREATE UNIQUE INDEX account_username ON user_profiles(lower(username)) WHERE username IS NOT NULL;
CREATE INDEX memberships ON project_members(user_id,status);
CREATE TABLE custom_partners (
 slug text PRIMARY KEY CHECK(slug=lower(slug)), doctype text NOT NULL CHECK(doctype IN ('gs','rc')),
 project_id text NOT NULL REFERENCES projects
);
CREATE TABLE auth_identities (
 user_id text PRIMARY KEY REFERENCES user_profiles, password_salt text NOT NULL CHECK(length(password_salt)>0),
 password_hash text NOT NULL CHECK(password_hash ~ '^[a-f0-9]{128}$'), algorithm text NOT NULL DEFAULT 'scrypt' CHECK(algorithm='scrypt')
);
CREATE TABLE sessions (
 token_hash sha256 PRIMARY KEY, user_id text NOT NULL REFERENCES user_profiles,
 created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL CHECK(expires_at>created_at), revoked_at timestamptz
);
CREATE INDEX session_expiry ON sessions(expires_at);
CREATE INDEX sessions_by_user ON sessions(user_id);
CREATE TABLE jobs (
 id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects, pipeline_id text NOT NULL,
 owner_id text NOT NULL REFERENCES user_profiles, record jsonb NOT NULL,
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0), removed_at timestamptz,
 UNIQUE(id,pipeline_id), UNIQUE(id,owner_id),
 FOREIGN KEY(project_id,pipeline_id) REFERENCES project_pipelines(project_id,id),
 CHECK(record @> jsonb_build_object('id',id,'projectId',project_id,'pipelineId',pipeline_id,'userId',owner_id))
);
CREATE INDEX jobs_owner ON jobs(owner_id,project_id);
-- An attachment can point at an owned personal job in a different project.
ALTER TABLE project_pipelines
 ADD FOREIGN KEY(base_job_id,created_by_user_id) REFERENCES jobs(id,owner_id) DEFERRABLE INITIALLY DEFERRED,
 ADD FOREIGN KEY(id,head_version_id) REFERENCES pipeline_versions(pipeline_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE pipeline_versions
 ADD FOREIGN KEY(source_job_id) REFERENCES jobs DEFERRABLE INITIALLY DEFERRED,
 ADD FOREIGN KEY(pipeline_id,parent_version_id) REFERENCES pipeline_versions(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,base_version_id) REFERENCES pipeline_versions(pipeline_id,id);
ALTER TABLE project_branches
 ADD UNIQUE(pipeline_id,id),
 ADD FOREIGN KEY(project_id,pipeline_id) REFERENCES project_pipelines(project_id,id),
 ADD FOREIGN KEY(pipeline_id,head_version_id) REFERENCES pipeline_versions(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,base_version_id) REFERENCES pipeline_versions(pipeline_id,id);
ALTER TABLE project_work_items
 ADD UNIQUE(project_id,id),
 ADD FOREIGN KEY(project_id,pipeline_id) REFERENCES project_pipelines(project_id,id),
 ADD FOREIGN KEY(pipeline_id,branch_id) REFERENCES project_branches(pipeline_id,id),
 ADD CHECK(branch_id IS NULL OR pipeline_id IS NOT NULL);
ALTER TABLE pipeline_commits
 ADD UNIQUE(pipeline_id,id),
 ADD FOREIGN KEY(project_id,pipeline_id) REFERENCES project_pipelines(project_id,id),
 ADD FOREIGN KEY(pipeline_id,branch_id) REFERENCES project_branches(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,version_id) REFERENCES pipeline_versions(pipeline_id,id),
 ADD FOREIGN KEY(project_id,linked_work_item_id) REFERENCES project_work_items(project_id,id);
ALTER TABLE merge_requests
 ADD UNIQUE(project_id,id),
 ADD FOREIGN KEY(project_id,pipeline_id) REFERENCES project_pipelines(project_id,id),
 ADD FOREIGN KEY(pipeline_id,source_version_id) REFERENCES pipeline_versions(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,target_version_id) REFERENCES pipeline_versions(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,source_branch_id) REFERENCES project_branches(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,target_branch_id) REFERENCES project_branches(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,source_commit_id) REFERENCES pipeline_commits(pipeline_id,id),
 ADD FOREIGN KEY(pipeline_id,target_commit_id) REFERENCES pipeline_commits(pipeline_id,id),
 ADD FOREIGN KEY(project_id,linked_work_item_id) REFERENCES project_work_items(project_id,id);
ALTER TABLE project_work_items ADD FOREIGN KEY(project_id,merge_request_id) REFERENCES merge_requests(project_id,id);
CREATE TABLE migration_runs (
 checksum sha256 PRIMARY KEY, inventory jsonb NOT NULL, migrated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE migration_id_map (
 checksum sha256 REFERENCES migration_runs, entity text, legacy_id text, target_id text NOT NULL,
 PRIMARY KEY(checksum,entity,legacy_id)
);
