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
