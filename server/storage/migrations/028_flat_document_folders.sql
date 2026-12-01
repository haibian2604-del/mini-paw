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

-- 先把目标名截断到 60 字符（并去掉截断残留的「 ·」半个分隔符），占用判断与编号都以
-- 截断后的名字为准：不同 desired 截断后相同也判为重名，否则重建唯一索引时会失败。
-- rank 固定按旧路径与 ID 顺序。
CREATE TEMP TABLE folder_base AS
SELECT id, desired, old_path, old_id,
       CASE WHEN SUBSTR(SUBSTR(desired, 1, 60), -2) = ' ·'
            THEN SUBSTR(desired, 1, 58) ELSE SUBSTR(desired, 1, 60) END AS base,
       (SELECT COUNT(*) FROM folder_promote o
        WHERE (o.old_path, o.old_id) < (folder_promote.old_path, folder_promote.old_id)) + 1 AS rank
FROM folder_promote;

-- 每行的候选名：第 1 选截断名，第 n 选截断预留后缀长度再追加编号。
CREATE TEMP TABLE folder_try AS
WITH RECURSIVE cnt(n) AS (
    VALUES (1) UNION ALL SELECT n + 1 FROM cnt WHERE n < 100
)
SELECT b.id, cnt.n,
       CASE
           WHEN cnt.n = 1 THEN b.base
           ELSE CASE WHEN SUBSTR(SUBSTR(b.desired, 1, 60 - LENGTH(' ' || cnt.n)), -2) = ' ·'
                     THEN SUBSTR(b.desired, 1, 58 - LENGTH(' ' || cnt.n))
                     ELSE SUBSTR(b.desired, 1, 60 - LENGTH(' ' || cnt.n))
                END || ' ' || cnt.n
       END AS cand
FROM folder_base b CROSS JOIN cnt;

-- 按旧路径顺序逐行取「第一个可用编号」：候选名不得与保持原名的一级目录重复，
-- 也不得与在先已分配的结果重复（含其他组截断或编号产生的名字）。assigned 用 char(31)
-- 分隔累积已占用名，供 instr 查重；names_json 记录每行最终选中的名字。
-- 注意：下面两处候选子查询是逐字重复的（SQL 无法复用标量子查询），必须保持一致。
CREATE TEMP TABLE folder_final AS
WITH RECURSIVE step(rank, names_json, assigned) AS (
    VALUES (0, json_array(), char(31))
    UNION ALL
    SELECT step.rank + 1,
           json_insert(step.names_json, '$[#]',
               (SELECT t.cand FROM folder_try t JOIN folder_base b ON b.id = t.id
                WHERE b.rank = step.rank + 1
                  AND t.cand NOT IN (SELECT name FROM folder_taken)
                  AND instr(step.assigned, char(31) || t.cand || char(31)) = 0
                ORDER BY t.n LIMIT 1)),
           step.assigned || (SELECT t.cand FROM folder_try t JOIN folder_base b ON b.id = t.id
                             WHERE b.rank = step.rank + 1
                               AND t.cand NOT IN (SELECT name FROM folder_taken)
                               AND instr(step.assigned, char(31) || t.cand || char(31)) = 0
                             ORDER BY t.n LIMIT 1) || char(31)
    FROM step
    WHERE step.rank < (SELECT COUNT(*) FROM folder_base)
)
SELECT b.id, json_extract(s.names_json, '$[' || (s.rank - 1) || ']') AS new_name
FROM step s JOIN folder_base b ON b.rank = s.rank
WHERE s.rank >= 1;

UPDATE document_folders
SET name = (SELECT new_name FROM folder_final n WHERE n.id = document_folders.id),
    parent_id = '00000000-0000-4000-8000-0000000000f0'
WHERE id IN (SELECT id FROM folder_final);

-- 重建唯一索引：任何残留重名都会在这里失败，保证提升后的名称唯一。
CREATE UNIQUE INDEX document_folders_sibling ON document_folders(parent_id, name);

DROP TABLE folder_final;
DROP TABLE folder_try;
DROP TABLE folder_base;
DROP TABLE folder_taken;
DROP TABLE folder_promote;
