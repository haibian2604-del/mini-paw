CREATE TABLE brief_runs (
    id TEXT PRIMARY KEY NOT NULL,
    topic TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled')),
    sources TEXT NOT NULL,
    model_id TEXT NOT NULL,
    result_markdown TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
);
