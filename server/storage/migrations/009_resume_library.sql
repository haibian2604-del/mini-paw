ALTER TABLE applications RENAME TO applications_old;
ALTER TABLE resume_versions RENAME TO resume_versions_old;

CREATE TABLE resume_versions (
    id TEXT PRIMARY KEY NOT NULL,
    label TEXT NOT NULL,
    snapshot_path TEXT NOT NULL UNIQUE,
    format TEXT NOT NULL CHECK(format IN ('pdf','md','html')),
    created_at TEXT NOT NULL,
    parent_version_id TEXT REFERENCES resume_versions(id),
    document_id TEXT REFERENCES documents(id),
    direction TEXT NOT NULL DEFAULT '',
    version_number TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1))
);
INSERT INTO resume_versions(id,label,snapshot_path,format,created_at,parent_version_id,document_id)
SELECT id,label,snapshot_path,format,created_at,parent_version_id,document_id FROM resume_versions_old;
CREATE UNIQUE INDEX resume_default ON resume_versions(is_default) WHERE is_default=1;

CREATE TABLE applications (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    resume_version_id TEXT NOT NULL REFERENCES resume_versions(id),
    submitted_at TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT ''
);
INSERT INTO applications SELECT * FROM applications_old;
DROP TABLE applications_old;
DELETE FROM resume_versions_old;
DROP TABLE resume_versions_old;
CREATE INDEX applications_job ON applications(job_id);
