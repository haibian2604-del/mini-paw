CREATE TABLE task_role_presets (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE,
    instructions TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

ALTER TABLE tasks ADD COLUMN role_name TEXT;
ALTER TABLE tasks ADD COLUMN role_instructions TEXT;
