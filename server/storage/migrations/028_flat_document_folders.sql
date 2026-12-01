-- 一级资料库：把根目录以下的多层文件夹统一提升到根下。
-- 命名用「父目录 · 子目录」保留旧路径辨识度（例：项目/会议/纪要 的「纪要」→「会议 · 纪要」），
-- 重名追加编号（截断到 60 字符时为后缀预留长度），文件夹 ID 不变，documents.folder_id 引用保持有效。
DROP INDEX IF EXISTS document_folders_sibling;

-- 先读原路径（根到目标的名称路径）与提升目标名，再统一分配。
CREATE TEMP TABLE folder_promote AS
WITH RECURSIVE paths(id, path) AS (
    SELECT id, name FROM document_folders WHERE parent_id IS NULL
    UNION ALL
    SELECT f.id, paths.path || '/' || f.name
    FROM document_folders f JOIN paths ON f.parent_id = paths.id
)
SELECT f.id,
       COALESCE((SELECT p.name FROM document_folders p WHERE p.id = f.parent_id) || ' · ', '') || f.name AS desired,
       (SELECT path FROM paths WHERE paths.id = f.id) AS old_path,
       f.id AS old_id
FROM document_folders f
WHERE f.parent_id IS NOT NULL
  AND f.parent_id != '00000000-0000-4000-8000-0000000000f0';

-- 保持原名不变的占用：根目录与一级文件夹。
CREATE TEMP TABLE folder_taken AS
SELECT name FROM document_folders
WHERE parent_id IS NULL OR parent_id = '00000000-0000-4000-8000-0000000000f0';

-- 按旧路径与 ID 顺序分配：目标名未被占用取原名，否则追加编号（同目标名不可能在原库重复，
-- 编号只来自与一级名称或其他分支的冲突；同一 desired 组内按顺序递增）。
CREATE TEMP TABLE folder_new_names AS
SELECT p.id,
       CASE
           WHEN p.slot = 1 THEN SUBSTR(p.desired, 1, 60)
           ELSE SUBSTR(p.desired, 1, 60 - LENGTH(' ' || p.slot)) || ' ' || p.slot
       END AS new_name
FROM (
    SELECT q.id, q.desired,
           (SELECT COUNT(*) FROM folder_promote o
            WHERE o.desired = q.desired AND (o.old_path, o.old_id) < (q.old_path, q.old_id))
           + CASE WHEN q.desired IN (SELECT name FROM folder_taken) THEN 1 ELSE 0 END + 1 AS slot
    FROM folder_promote q
) p;

UPDATE document_folders
SET name = (SELECT new_name FROM folder_new_names n WHERE n.id = document_folders.id),
    parent_id = '00000000-0000-4000-8000-0000000000f0'
WHERE id IN (SELECT id FROM folder_new_names);

-- 重建唯一索引：任何残留重名都会在这里失败，保证提升后的名称唯一。
CREATE UNIQUE INDEX document_folders_sibling ON document_folders(parent_id, name);

DROP TABLE folder_new_names;
DROP TABLE folder_taken;
DROP TABLE folder_promote;
