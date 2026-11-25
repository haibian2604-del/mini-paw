ALTER TABLE bookmarks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE bookmarks ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE bookmarks ADD COLUMN origin TEXT NOT NULL DEFAULT 'daily';

UPDATE bookmarks SET origin='github' WHERE source='GitHub';

CREATE TABLE snippets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    language TEXT NOT NULL,
    tags TEXT NOT NULL,
    code TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL
);
