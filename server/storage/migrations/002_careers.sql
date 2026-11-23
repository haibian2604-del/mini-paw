CREATE TABLE documents (
    id TEXT PRIMARY KEY NOT NULL,
    relative_path TEXT NOT NULL UNIQUE,
    tags TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE jobs (
    id TEXT PRIMARY KEY NOT NULL,
    company TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'to_apply' CHECK(status IN ('to_apply','applied','interviewing','offer','closed')),
    notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE job_documents (
    job_id TEXT NOT NULL REFERENCES jobs(id),
    document_id TEXT NOT NULL REFERENCES documents(id),
    PRIMARY KEY (job_id,document_id)
);
CREATE TABLE resume_versions (
    id TEXT PRIMARY KEY NOT NULL,
    label TEXT NOT NULL,
    snapshot_path TEXT NOT NULL UNIQUE,
    format TEXT NOT NULL CHECK(format IN ('pdf','md')),
    created_at TEXT NOT NULL,
    parent_version_id TEXT REFERENCES resume_versions(id),
    document_id TEXT REFERENCES documents(id)
);
CREATE TABLE applications (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    resume_version_id TEXT NOT NULL REFERENCES resume_versions(id),
    submitted_at TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE reminders (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    kind TEXT NOT NULL CHECK(kind IN ('interview','follow_up')),
    due_at TEXT NOT NULL,
    completed_at TEXT
);
CREATE INDEX applications_job ON applications(job_id);
CREATE INDEX reminders_pending ON reminders(completed_at,due_at,id);
