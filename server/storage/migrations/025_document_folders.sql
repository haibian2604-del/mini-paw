CREATE TABLE document_folders (
    id TEXT PRIMARY KEY,
    parent_id TEXT NULL REFERENCES document_folders(id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX document_folders_sibling ON document_folders(parent_id, name);
INSERT INTO document_folders VALUES
    ('00000000-0000-4000-8000-0000000000f0', NULL, '全部文档', '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00');

ALTER TABLE documents ADD COLUMN folder_id TEXT;
ALTER TABLE documents ADD COLUMN display_name TEXT;
ALTER TABLE documents ADD COLUMN active_version_id TEXT;
ALTER TABLE documents ADD COLUMN trashed_at TEXT;
-- relative_path 由 source_format 保证不含分隔符，本身就是 basename。
UPDATE documents SET folder_id='00000000-0000-4000-8000-0000000000f0', display_name=relative_path;

ALTER TABLE tasks ADD COLUMN folder_id TEXT;
ALTER TABLE tasks ADD COLUMN folder_path TEXT;
ALTER TABLE tasks ADD COLUMN include_descendants INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN confirmed_sources_json TEXT;

CREATE TABLE document_versions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id),
    fingerprint TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE task_file_changes (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    operation TEXT NOT NULL CHECK(operation IN ('create_md','modify_md','trash')),
    document_id TEXT,
    file_name TEXT,
    base_fingerprint TEXT,
    candidate_key TEXT,
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applying','applied','discarded')),
    idempotency_key TEXT,
    created_at TEXT NOT NULL,
    applied_at TEXT
);
