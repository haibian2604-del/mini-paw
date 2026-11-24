CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    request_id TEXT NOT NULL UNIQUE,
    goal TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('planning','awaiting_confirmation','running','completed','failed','cancelled')),
    error_code TEXT,
    model_id TEXT NOT NULL,
    source_names_json TEXT NOT NULL DEFAULT '[]',
    result TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
);
CREATE TABLE task_steps (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    step_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','completed','failed')) DEFAULT 'pending',
    output TEXT,
    finished_at TEXT,
    UNIQUE (task_id, step_index)
);
CREATE INDEX task_steps_task ON task_steps(task_id, step_index);
CREATE INDEX tasks_created ON tasks(created_at, id);
