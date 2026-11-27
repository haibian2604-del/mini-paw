CREATE TABLE workspace_reminders (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    due_at TEXT NOT NULL,
    completed_at TEXT
);
