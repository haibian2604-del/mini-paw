CREATE TABLE chat_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE chat_turns (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id),
    request_id TEXT NOT NULL,
    user_text TEXT NOT NULL,
    assistant_text TEXT,
    status TEXT NOT NULL CHECK(status IN ('running','completed','failed','cancelled')),
    error_code TEXT,
    model_id TEXT NOT NULL,
    source_names_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    finished_at TEXT
);
CREATE UNIQUE INDEX chat_turns_session_request ON chat_turns(session_id, request_id);
CREATE INDEX chat_turns_session_created ON chat_turns(session_id, created_at);
CREATE INDEX chat_sessions_updated ON chat_sessions(updated_at, id);
