CREATE TABLE github_connection (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    login TEXT NOT NULL,
    avatar_url TEXT NOT NULL DEFAULT '',
    keychain_ref TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active', 'reauth_required', 'forbidden')),
    capabilities_json TEXT NOT NULL,
    cleanup_pending INTEGER NOT NULL DEFAULT 0,
    last_sync_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE github_credential_refs (
    keychain_ref TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending', 'active', 'cleanup')),
    created_at TEXT NOT NULL
);
CREATE INDEX github_credential_refs_state ON github_credential_refs(state);
-- 单活动连接是结构性约束：常量唯一索引让第二行插入直接失败
CREATE UNIQUE INDEX github_single_connection ON github_connection((1));
CREATE TABLE github_cache_pages (
    connection_id TEXT NOT NULL,
    resource TEXT NOT NULL,
    query_key TEXT NOT NULL,
    page INTEGER NOT NULL,
    items_json TEXT NOT NULL DEFAULT '[]',
    etag TEXT,
    last_modified TEXT,
    checked_at TEXT,
    attempted_at TEXT,
    next_page INTEGER,
    partial INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    next_allowed_at TEXT,
    PRIMARY KEY (connection_id, resource, query_key, page)
);
CREATE TABLE github_repo_preferences (
    connection_id TEXT NOT NULL,
    repo_id INTEGER NOT NULL,
    full_name TEXT NOT NULL,
    is_private INTEGER NOT NULL DEFAULT 0,
    tracked INTEGER NOT NULL DEFAULT 0,
    tags_json TEXT NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (connection_id, repo_id)
);
CREATE INDEX github_repo_preferences_tracked ON github_repo_preferences(connection_id, tracked);
CREATE TABLE github_local_read (
    connection_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    last_seen_updated_at TEXT NOT NULL,
    read_at TEXT NOT NULL,
    PRIMARY KEY (connection_id, thread_id)
);
