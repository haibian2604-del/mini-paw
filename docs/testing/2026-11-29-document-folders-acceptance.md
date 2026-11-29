# 文档文件夹与 Agent 工作目录 · Task 4（整体验收与迁移）验收记录（2026-11-29）

- 环境：本机 macOS，分支 `feat/document-folders`（HEAD `8df72a0`，Task 1–3 已合入）。真实模型为 zai `GLM-5.3-Flash`（`supports_reasoning: false`，按默认 effort 运行，未配置思考档）。
- 验收实例跑在 **8001**，数据/资料指向临时目录（与 skills 验收同一做法），**本机真实资料库零写入、零新行**；8000 上的用户实例未触碰：
  ```bash
  mkdir -p /tmp/mp-folders-accept/sources /tmp/mp-folders-accept/data
  (nohup bash -c 'set -a; source "$HOME/Library/Application Support/mini-paw/settings.env"; set +a; export MINI_PAW_SOURCE_DIR="/tmp/mp-folders-accept/sources" MINI_PAW_DATA_DIR="/tmp/mp-folders-accept/data" && cd /Users/kk/code/project/mini-paw && exec uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8001' > /tmp/mini-paw-folders-8001.log 2>&1 &)
  ```
  **踩坑记录**：`settings.env` 里是普通赋值（无 `export`），直接 `source` 后 `os.getenv` 读不到模型配置，首个 plan 请求 503 `model_not_configured`；用 `set -a; source …; set +a` 导出后恢复。真实 8000 实例不受影响（它读 data 目录里的 `model-settings.json`）。
- `GET /api/settings` 确认实例身份：`model_id: GLM-5.3-Flash`、`key_configured: true`、`supports_reasoning: false`、`workspace` 指向 `/private/tmp/mp-folders-accept/{sources,data}`。
- Host/Origin 绕行核验：`LocalRequests` 中间件固定允许 `127.0.0.1:8000` 等（`server/app.py`），8001 上 **GET 只需 `Host: 127.0.0.1:8000`**；**非 GET 还需 `Origin: http://127.0.0.1:8000`**，否则 403 `invalid_origin`（缺 Host 则 400 `invalid_host`）。SSE 用 `curl -sN`。密钥未打印、未入库。
- 自动化门禁（终态重跑）：`uv run pytest -q` → **594 passed**；`pnpm --dir web exec vitest run` → **39 文件 308 passed**；`pnpm --dir web build` 通过。本任务零代码改动。
- **2026-11-29 补录（D1/D2 修复后重跑）**：commit `0023738` 修复缺陷——提议接受 `source_id` 别名（服务端解析到已确认文档，歧义别名永不命中）、提示词改为「modify_md/trash 的 document_id 填资料编号（source_id，如 S1）」、apply 时把 `document_id` 回写行内。受影响的 ④修改半边、⑤ 已用真实模型在**全新临时库**（仍 8001，同一套环境做法）重跑：`uv run pytest -q` → **597 passed**（含修复新增 3 例）；web 套件与构建未重跑（未触碰 web 代码）。新证据见「④R / ⑤R」，原记录原样保留。
- **验收发现 1 个阻塞缺陷（D1：真实模型的 modify_md / trash 提议永远无效）与 1 个轻微偏差（D2）**，详见「缺陷记录」。受影响项如实标注，未改任何代码。

## 结论汇总

| # | 场景 | 结果 |
| --- | --- | --- |
| ① | 文件夹树/导入归类：建 产品设计/ 与子级 会议记录/，3 份 Markdown 分别导入两目录，`document_count` 2/1/0、目录筛选、`parent_id` 面包屑数据正确；同名文件重复导入 409（操作失误撞上防护，行为正确） | 通过（API 层） |
| ② | 文件夹操作：建同级 201、同级重名 409、改名 200、移动 200、移入自身子目录 422 `folder_cycle`、删非空 409 | 通过（API 层） |
| ③ | Agent 工作目录流：suggest 按目录出片段（范围外资料不出现）→ 原样确认 → 真实模型计划（5.7s）→ `awaiting_confirmation` → 确认同一批片段执行 → completed；任务行含 `folder_id`/`folder_path`（全部文档/产品设计）/`include_descendants`；计划步骤只反映已确认片段内容；历史含 `folder_path` 与资料名 | 通过（**真实模型 GLM-5.3-Flash**） |
| ④ | 文件变更（新建半边）：真实模型输出 `mini-paw-file-changes` 块，create_md 落 pending → 幂等键 apply → 新文档 `.agent/{id}.md` + 版本文件落盘 + `active_version_id` 翻转 + chunks 读新版本 → 同键重放 `duplicate: true` | 通过（**真实模型**，仅 create_md） |
| ④ | 文件变更（修改半边）：修复 `0023738` 后重跑——pending `modify_md` 落库、diff 只含目标一处、apply 后目录读新版本、同键重放 `duplicate: true` 且 `document_id` 在场（D2 同证） | 通过（**真实模型**，见 ④R） |
| ⑤ | 回收站 + 恢复：修复 `0023738` 后重跑——pending `trash` 落库并应用，回收态隐藏于列表/扫描、Finder 原件保留；恢复重名 409 → override 200 同 ID | 通过（**真实模型**，见 ⑤R） |
| ⑥ | 旧路径：无 folder_id 的计划/执行（SourcePicker 老路径）原样可用，`folder_id/folder_path: null`；混用确认片段与缺目录 422、未知目录 404 | 通过（**真实模型**） |
| 回归 | 旧功能面冒烟：documents 列表形状、sources preview、Chat 带资料、简报生成、岗位/简历库/笔记/提示词端点 | 通过 |
| 迁移 | v24→v25 备份路径 + 特性数据（版本行、回收状态、目录任务、幂等键）迁移后原样保留；Vercel 映射清单 | 通过（离线演练） |
| — | 浏览器交互（375px、键盘、树操作、差异可读性、恢复对话框）、Finder 原件核验、Vercel 实际迁移 | 待人工（文末清单） |

## 缺陷记录

### D1（阻塞）：真实模型的 modify_md / trash 提议 100% 被判无效，且正文宣称改动已发生

> **已修复（commit `0023738`）**：`record_proposals` 对 `source_id` 别名与 UUID 建双键索引（歧义别名置 `None` 永不命中）；`WORKSPACE_CHANGES_PROMPT` 明确「document_id 填资料编号（source_id，如 S1）」；`_apply_one`/`_mark_applied` 在 applied 时回写 `document_id`。新增 3 例测试（别名提议生效、歧义别名丢弃、重放保留 document_id）。真实模型重跑证据见 ④R / ⑤R。
- **现象（两次真实模型运行均复现）**：
  - 计划后执行（任务 `0a1502fa`），目标要求「修订产品需求中过期的日期说明」。模型输出块里修改项为 `"document_id": "S1"`（见下文原始块），服务端返回结果尾部出现 `已忽略 1 条无效的文件变更建议。`；`GET /api/tasks/{id}/file-changes` 只剩 1 条 create_md pending，modify 项完全不存在。
  - 回收站目标（任务 `83e73146`），模型块为 `{"operation": "trash", "document_id": "S1", …}` → `file-changes` 返回 `{"items": [], "batch": {"pending": 0, "applied": 0}}`，回收站查询为空；而**模型可见正文是「已完成：资料《产品评审纪要.md》已移入回收站」**——对用户有误导性（仅尾部一行「已忽略 1 条无效」提示）。
- **根因（接线断裂，非模型故障）**：`server/tasks/service.py` 的 `build_plan_messages` / `build_step_messages` 发给模型的 `sources` 只有 `{source_id, name, text}`（`source_id` 是 S1–S4 别名），**模型可见载荷里从来没有真实 `document_id`**；而 `WORKSPACE_CHANGES_PROMPT` 要求 `modify_md`/`trash` 带「已确认资料ID」，`server/tasks/file_changes.py` 的 `record_proposals`/`_validate` 用真实 document UUID 建索引查找（`confirmed.get(entry.get("document_id"))`）。模型只能引用它见过的别名 S1，于是必然落空。
- **为何测试没拦住**：`tests/test_file_changes.py` 用注入真实 UUID 的假块模拟模型输出（如 147–149 行 `{"operation": "modify_md", "document_id": ids["weekly"], …}`），恰好补上了模型拿不到的那一环，整条管线因此全绿。
- **建议修法（本次未改）**：把 `document_id` 放进模型可见的 sources 载荷，或让服务端同时接受 `source_id` 别名解析到已确认文档；顺手考虑在丢弃提议时让可见正文明确「该改动未生效」，避免「已移入回收站」式误导。
- **受影响验收项**：④ 修改半边、⑤ 全项（回收/恢复的真实流程）。补偿性自动化证据（假模型、注入 UUID）：`test_apply_creates_modifies_and_trashes_with_unified_reading`、`test_restore_keeps_id_versions_and_resolves_conflicts`、`test_apply_rechecks_fingerprint_and_name_conflicts_per_change`、`test_pdf_supports_trash_only`（594 passed 内）。

### D2（轻微）：幂等重放响应与首次响应不一致（create_md 丢失 `document_id`）

> **已修复（同 commit `0023738`）**：`document_id` 移入 `_mark_applied` 前赋值并随行回写，重放路径读库即得原 ID；④R 重放实测 `duplicate: true` 且 `document_id` 在场。
首次 apply 响应 `document_id: "474a1463-…"`（内存中临时改写），同键重放走 `apply_changes` 读库回放路径，`task_file_changes.document_id` 从未回写（`_apply_one` 只在内存赋值），重放返回 `document_id: null`。与 `file_changes.py` 模块注释「同幂等键重放返回原结果」不符；仅影响响应体，不影响数据。建议 apply 成功后把 `document_id` 回写行内。

## 一、API 级全流程验收（真实模型，临时库，端口 8001）

约定：`H='Host: 127.0.0.1:8000'`、`O='Origin: http://127.0.0.1:8000'`（非 GET 必带）、`B=http://127.0.0.1:8001`。根目录 ID `00000000-0000-4000-8000-0000000000f0`。

### ① 文件夹树与导入归类 —— 通过

```bash
curl -s $H $B/api/document-folders                                   # 初始：仅根「全部文档」count 0
curl -s -D - -o /tmp/t4-f-design.json $H $O -H 'Content-Type: application/json' \
  -d '{"parent_id":"<ROOT>","name":"产品设计"}' $B/api/document-folders          # 201
curl -s -D - -o /tmp/t4-f-meet.json   $H $O -H 'Content-Type: application/json' \
  -d '{"parent_id":"<产品设计id>","name":"会议记录"}' $B/api/document-folders     # 201
# 导入（内容经 --data-binary 提供；首次误把 fixture 写进 sources 目录触发 409「同名文件已存在」，恰证同名防护）
curl -s -D - -o /dev/null -X POST "$B/api/sources/import?name=%E4%BA%A7%E5%93%81%E9%9C%80%E6%B1%82.md&folder_id=$DESIGN" $H $O --data-binary @fixtures/产品需求.md   # 200
curl -s -D - -o /dev/null -X POST "$B/api/sources/import?name=%E5%91%A8%E6%8A%A5%E6%A8%A1%E6%9D%BF.md&folder_id=$MEET"   $H $O --data-binary @fixtures/周报模板.md   # 200
curl -s -D - -o /dev/null -X POST "$B/api/sources/import?name=%E4%BA%A7%E5%93%81%E8%AF%84%E5%AE%A1%E7%BA%AA%E8%A6%81.md&folder_id=$DESIGN" $H $O --data-binary @fixtures/产品评审纪要.md  # 200
```

导入后 `GET /api/document-folders`（节选）：`产品设计 parent=ROOT count 2`、`会议记录 parent=产品设计 count 1`、根 `count 0`。目录筛选：`GET /api/documents?folder_id=$DESIGN` → `产品评审纪要.md`、`产品需求.md`（`folder_id` 均为产品设计，`available: true`）；`?folder_id=$MEET` → 仅 `周报模板.md`。面包屑数据 = 列表项 `parent_id` 链（产品设计→根；会议记录→产品设计→根）。文档行字段 = 旧字段（`id/relative_path/tags/available`）∪ 新字段（`folder_id/display_name/active_version_id/trashed_at`）；新导入文档 `display_name: null`，展示与占用检查经 `COALESCE(display_name, relative_path)` 回落，行为一致。

### ② 文件夹操作 —— 通过

| 操作 | 命令要点 | 结果 |
| --- | --- | --- |
| 建同级「竞品调研」 | POST `{"parent_id":"$DESIGN","name":"竞品调研"}` | 201 |
| 同级重名 | 同名再建一次 | 409 `folder_exists` |
| 改名 | PATCH `{"name":"竞品与调研"}` | 200，返回新名 |
| 移动 | PATCH `{"parent_id":"$MEET"}` | 200，parent 变为会议记录 |
| 循环防护 | PATCH 产品设计 `{"parent_id":"$MEET"}`（会议记录是其子级） | **422** `{"error":{"code":"folder_cycle","message":"不能移动到自身或其子文件夹。"}}` |
| 删非空 | DELETE 会议记录（含 1 份资料） | 409 `只能删除空文件夹。` |

（首次循环探测误用 POST 得 405，属操作失误，改 `-X PATCH` 后复测为准。）

### ③ Agent 工作目录全流程（真实模型）—— 通过

**suggest（默认不含子目录）**：

```bash
curl -s $H $O -H 'Content-Type: application/json' \
  -d '{"folder_id":"'$DESIGN'","include_descendants":false,"goal":"根据产品需求与评审纪要起草一份会议纪要存为草稿，并修订产品需求中过期的日期说明 2026-01-31"}' \
  $B/api/tasks/workspace/suggest
```

```
S1 b657c980 产品需求.md   fp=407ba35d len=89
S2 c2cdaa44 产品评审纪要.md fp=70a17c4f len=55
total_matched: 2 | truncated: False     # 会议记录/周报模板.md 不在范围内，未出现
```

**确认同一批片段并计划（真实模型，5.7s）**：`POST /api/tasks/plan/stream`，请求体 = suggest 输出原样回填 `confirmed_sources` + `folder_id` + `include_descendants: false`。事件序列 `started → 202×delta → completed`。计划步骤（原样截取）：

```
1 修订产品需求中的过期日期 —— 将项目里程碑中已过期的日期说明 2026-01-31 完成内测修订为新的日期表述，并移除「该日期已过期，尚未修订」的备注…
2 起草会议纪要 —— 综合「产品需求.md」与「产品评审纪要.md」的内容…（评审结论：文件夹功能进入验收阶段；回收站原型保留原文件）…
3 将会议纪要保存为草稿 —— 以「会议纪要草稿」形式保存到工作台，不正式发布…
```

步骤内容只出现两份已确认片段的细节（里程碑日期、「第 3 次产品评审」、「验收小组全体」），范围外的周报模板零出现——「计划只携带确认片段」的行为证据。

**任务行字段**（`GET /api/tasks/{id}`）：

```
status: awaiting_confirmation | folder_id: d88bb88e-… | folder_path: 全部文档/产品设计 | include_descendants: False
steps: 3 | source_names: [] | confirmed_sources 不外泄: True
```

**确认同一批片段执行**：`POST /api/tasks/{id}/run/stream` `{"sources":[…suggest 片段…],"workspace":true}` → `started → step_started/delta/step_completed ×3 → completed`（27.8s，GLM-5.3-Flash）。完成后 `status: completed`、`source_names: ['产品需求.md','产品评审纪要.md']`（服务端按任务快照复READ，与确认一致）。历史 `GET /api/tasks`：文件夹任务行带 `folder_path: 全部文档/产品设计` 与资料名；旧任务为 `null`（见 ⑥）。

### ④ 文件变更：新建半边通过（真实模型），修改半边阻塞（D1）

执行流末段模型输出（原始块节选，`document_id` 为 **S1** —— D1 直接证据）：

```json
{"changes": [{"operation": "modify_md", "document_id": "S1", "content": "# 星枢纽产品需求（V1.2）\n\n- 产品定位：面向个人开发者的本机工作台。\n- 项目里程碑：2026-06-30 完成内测。\n- 负责人：验收小组。", "reason": "将过期的里程碑日期 2026-01-31 修订为 2026-06-30"}, {"operation": "create_md", "file_name": "会议纪要草稿.md", "content": "# 会议纪要：第 3 次产品评审\n…", "reason": "将起草完成的会议纪要以草稿形式保存，待审阅后定稿"}]}
```

修改项被判无效丢弃（正文尾部出现 `已忽略 1 条无效的文件变更建议。`），create_md 正常落库：

```bash
curl -s $H "$B/api/tasks/$TASK/file-changes"
# {"items":[{...,"operation":"create_md","document_id":null,"file_name":"会议纪要草稿.md","status":"pending",...}],
#  "batch":{"pending":1,"applied":0}}
curl -s $H $O -H 'Content-Type: application/json' \
  -d '{"idempotency_key":"t4-idem-001","change_ids":["5931370a-…"]}' $B/api/tasks/$TASK/file-changes/apply
# 首次：200 {"applied":[{"id":"5931370a-…","operation":"create_md","document_id":"474a1463-…",…,"status":"pending"}],"skipped":[]}
# 同键重放：200 {"applied":[{…,"document_id":null,…,"status":"applied"}],"skipped":[],"duplicate":true}   ← D2：document_id 丢失
```

落盘与目录读穿验证：

```
versions/474a1463-…/cf1f35c6-….md        ← 最终版本文件存在（另有 pending/5931370a-….md 候选）
documents 行: relative_path=.agent/474a1463-….md | display_name=会议纪要草稿.md
             folder_id=产品设计 | active_version_id=cf1f35c6-… | available=true
GET /api/documents/474a1463-…/chunks → 1 chunk，正文即模型草稿（「# 会议纪要：第 3 次产品评审…」）
GET /api/tasks/{id}/file-changes → batch {"pending":0,"applied":1}
```

顺带证据：suggest 第二次运行（⑤ 准备阶段）推荐列表出现 `S2 474a1463 会议纪要草稿.md fp=cc997c2c` —— 应用管理的新版本参与推荐且指纹为版本指纹。

#### ④R 修改半边重跑（2026-11-29，修复 `0023738` 后）—— 通过

全新临时库重建：`产品设计/` + `产品需求.md`（含过期日期 2026-01-31）与 `产品评审纪要.md`。suggest 匹配 S1/S2 → `POST /api/tasks/plan/stream`（`request_id: t4r-plan-001`，真实模型，目标「修订资料中过期的日期说明并输出变更建议块：把产品需求里已过期的里程碑日期 2026-01-31 改为新日期，只做这一处修改，不要新建文件」）→ 确认同批片段 `run/stream` → **14.1s completed**（GLM-5.3-Flash）。

**D1 修复直接证据**：`GET /api/tasks/a55d0254…/file-changes` 出现 pending `modify_md`（修复前该提议 100% 被丢弃）：

```json
{"id": "365e32b8-…", "operation": "modify_md", "document_id": "d959fe30-…", "file_name": "产品需求.md",
 "reason": "将过期的内测里程碑日期 2026-01-31 更新为 2026-06-30，并删除失效的过期备注", "status": "pending",
 "diff": {"before": "…项目里程碑：2026-01-31 完成内测。（该日期已过期，尚未修订）…",
           "after":  "…项目里程碑：2026-06-30 完成内测。…"}}
```

差异只含目标一处（日期 2026-01-31→2026-06-30、删除失效备注）。幂等键 `t4r-idem-001` apply：

- 首次：applied 1 条 modify_md → `d959fe30…`；目录读穿：`GET /api/documents/{id}/chunks` 正文已是 `项目里程碑：2026-06-30 完成内测`；版本文件 `versions/d959fe30…/44ae8832….md` 落盘且 DB `active_version_id=44ae8832…`。
- 同键重放：`duplicate: true` 且响应内 `document_id: "d959fe30-…"` 在场 —— **D2 修复证据**（重放与首次一致）。

### ⑤ 回收站 + 恢复 —— 未完成（阻塞 D1）

第二任务（同目录，重新 suggest → 只确认 `产品评审纪要.md` → 真实模型计划 1 步 → 执行，目标「把产品评审纪要这份资料移入回收站」）：

```
模型块: {"operation": "trash", "document_id": "S1", "reason": "按用户要求将《产品评审纪要.md》移入回收站，无其他改动"}
→ 被丢弃；GET /api/tasks/{id}/file-changes → {"items":[],"batch":{"pending":0,"applied":0}}
GET /api/documents?trash=1 → {"items":[]}
模型正文却称「已完成：资料《产品评审纪要.md》已移入回收站…」（+「已忽略 1 条无效的文件变更建议。」）  ← D1 误导性证据
```

回收站为空 ⇒ 恢复流（409 `display_name_conflict` → override 200 同 ID）无法经真实流程触发。该路径由 pytest 钉住（`test_restore_keeps_id_versions_and_resolves_conflicts`：恢复保留原 ID 与版本、重名 409、改目录/改名 override；`test_delete_blocked_by_trashed_document`：回收资料阻止删目录），**浏览器人工项相应顺延**。

#### ⑤R 回收站 + 恢复重跑（2026-11-29，修复 `0023738` 后）—— 通过

第二任务（`request_id: t4r-plan-002`，同目录只确认 `产品评审纪要.md`，目标「将资料移入回收站：把产品评审纪要这份资料移入回收站，不要修改任何内容，也不要新建文件」，真实模型 run **12.8s** completed）：file-changes 出现 pending `trash`（`document_id: c24b8eda-…`，reason「按用户要求将《产品评审纪要》移入回收站，内容未做任何修改」；修复前该提议被丢弃且模型正文谎称已回收）。幂等键 `t4r-idem-002` apply 后：

- 回收生效：DB `trashed_at=2026-11-29T05:17:55+00:00`；`GET /api/documents` 只剩 `产品需求.md`，`?trash=1` 可见回收行；`产品设计` 计数 2→1；模型正文如实说明未新建文件。
- 扫描排除：suggest 对会命中回收资料关键词的目标（「评审纪要结论回顾」）返回 `total_matched: 0`，活跃 `产品需求.md` 关键词正常命中 —— 回收资料不进推荐。
- Finder 原件保留：`sources/产品评审纪要.md` 仍在。
- 恢复冲突路径（重名占位与回收态用与上述 pytest 相同的库内构造法，恢复调用本身走真实 API）：
  - 无 override：`POST /api/documents/c24b8eda…/restore {}` → **409** `{"code":"display_name_conflict"}`；
  - override：`{"display_name":"产品评审纪要（恢复版）.md"}` → **200**，返回**同一 ID**、`trashed_at: null`，文档重新出现在列表（`产品设计` 计数回 3）。

### ⑥ 旧路径（无 folder_id）—— 通过（真实模型）

```bash
curl -s $H $O -H 'Content-Type: application/json' -d '{"names":["产品需求.md"]}' $B/api/sources/preview
# {"items":[{"source_id":"S1","name":"产品需求.md","text":"# 星枢纽产品需求（V1.2）…","truncated":false}]}  ← 旧形状不变
curl -sN -X POST … -d '{"request_id":"t4-acc-0003-plan","goal":"总结产品需求文档的要点，输出三行以内。"}' $B/api/tasks/plan/stream
# 200；GET /api/tasks/{id}: folder_id: None | folder_path: None | include_descendants: False | status awaiting_confirmation
curl -sN -X POST … -d '{"sources":[{"source_id":"S1","name":"产品需求.md","text":"…"}]}' $B/api/tasks/{id}/run/stream
# started → 3×step → completed；source_names ['产品需求.md']，结果正确总结要点（含 2026-01-31 原文）
```

历史对照：旧任务行 `folder_path: null`，文件夹任务行带路径 —— 两条历史路径互不干扰。混用探针：`confirmed_sources` 不带 `folder_id` → 422 `invalid_request`；suggest/plan 未知目录 → 404 `folder_not_found`。

## 二、回归核对（临时库，旧功能面冒烟）

| 端点 | 检查 | 结果 |
| --- | --- | --- |
| `GET /api/documents` | 旧字段 `id/relative_path/tags/available` 保留，新字段为增量；`?folder_id=`、`?tag=`、`?trash=1` 均 200 且过滤正确 | 通过 |
| `GET /api/sources` + `POST /api/sources/preview` | 列表 3 份、preview 形状 `{source_id,name,text,truncated}` 与旧调用一致（简报预览资料列表同源） | 通过 |
| Chat 带资料 | 建会话 + `POST /api/chat/sessions/{id}/stream`（旧 SourcePicker 路径 sources）→ 真实模型 completed，`source_names: ['产品需求.md']`，回答正确 | 通过 |
| 简报生成 | `POST /api/briefs/stream`（单资料）→ 真实模型 completed；详情形状 `topic/result_markdown/sources/status/model_id` 不变 | 通过 |
| 岗位/简历库 | `GET /api/jobs`、`GET /api/resume-versions` → 200（空列表形状）；`/api/notes`、`/api/prompts` → 200 | 通过 |

说明：简历上传/归档写路径未做真实文件冒烟（本轮范围仅为端点形状回归）；归档即资料注册（`POST /api/documents`）路径已由 ① 的 import 覆盖（兼容不带 folder_id 的旧调用：`folder_id` 省略时只写文件不归档，代码路径未改动）。

## 三、备份/迁移演练（离线，未触真实服务）

用仓库自身 `server.storage.db.migrate()` 跑双演练（脚本留档 `/tmp/mp-folders-accept/migrate_drill.py`，不入库）：

**A：v24（特性前）库升级 → 备份路径**。逐个执行 001–024 迁移建库，插入一条特性前的 documents 行，运行 `migrate()`：

```
A1 user_version after migrate: 25
A2 backup snapshot created: ['20261129T050942-d667…'] -> ['mini-paw.sqlite3']   # data/backups/ 下先备份再迁移
A3 legacy row backfilled: {'relative_path': '旧资料.md', 'folder_id': '00000000-…-f0', 'display_name': '旧资料.md', 'trashed_at': None}
```

**B：含特性数据的 v25 库 → 复制 → `migrate()` 无待迁移 → 原样保留**。源库植入：2 个子文件夹、1 份带 `active_version_id` 的文档 + `document_versions` 行、1 份 `trashed_at` 非空的回收资料、1 个带 `folder_id/folder_path` 的任务、1 条 `status='applied'` 且带幂等键的 `task_file_changes`。对副本重跑 `migrate()`：

```
B1 copy user_version: 25
B2 no new backup dir for no-op migrate: 无 backups 目录          # 无待迁移不产生新备份
B3 folders 3 / active version doc 1 / version rows 1 / trashed doc 1 / scoped task 1 / applied change+idem key 1 / legacy doc kept 1 → DRILL OK
```

**Vercel 迁移映射清单（演练映射，未做实际迁移）**：

- [ ] `document_folders.id`（UUID 主键）→ Postgres `document_folders.id uuid PK`；`parent_id` 保持自引用外键，`UNIQUE(parent_id, name)` 唯一索引随行。
- [ ] 根目录固定 ID `00000000-0000-4000-8000-0000000000f0` 必须原样迁移（客户端与 `catalog.py` 硬编码引用）。
- [ ] `documents.id` 不变；`folder_id` → `uuid NULL REFERENCES document_folders`（NULL=根，迁移前旧行已回填根 ID，两种形态都要兼容）。
- [ ] `documents.display_name` NULL 语义 = 显示名回落 `relative_path`，唯一性检查（`COALESCE(display_name, relative_path)`）在 Postgres 侧需同表达式部分唯一索引（仅 `trashed_at IS NULL` 行）。
- [ ] `documents.active_version_id` → `document_versions.id`；迁移顺序：先 `document_versions` 后回填 `documents.active_version_id`。
- [ ] 版本正文按 `document_versions.storage_key`（`{document_id}/{version_id}.md`）从 SQLite 期 `data_dir/versions/` 整目录拷到 Blob 桶，**键格式不变**（`read_version` 按相对键读取）；`pending/` 候选文件一并迁移。
- [ ] `trashed_at` 原值迁移（时间戳字符串），回收态决定列表/扫描可见性与目录删除阻断。
- [ ] `tasks.folder_id/folder_path/include_descendants/confirmed_sources_json` 原样迁移：`folder_path` 是历史快照（不随目录改名变化），不得重算。
- [ ] `task_file_changes`：`status` CHECK('pending','applying','applied','discarded')、`idempotency_key` 随行迁移，幂等重放查询 `WHERE task_id=? AND idempotency_key=? AND status='applied'` 依赖现有索引/组合查询在 Postgres 侧等价。
- [ ] 迁移后一致性抽查：`documents` ↔ `document_versions`（active 指向存在）、`task_file_changes.document_id` ↔ `documents`、回收资料 ↔ 所属文件夹存在。

## 四、待人工清单（浏览器 / 本机 / 云端）

- [ ] **375px**：文档页目录树/面包屑/回收站列表、任务页确认片段与待变更清单、差异视图不溢出可读。
- [ ] **键盘**：目录树、新建/改名/移动对话框、片段勾选、变更勾选与「确认提交」、恢复对话框 Tab 顺序与回车/空格行为；对话框焦点圈闭与 Esc 关闭。
- [ ] **树交互**：展开/折叠、拖拽或菜单移动后 `document_count` 即时刷新、同名 409 / 循环 422 / 删非空 409 的错误文案呈现；上次目录预填（新建任务默认上次工作目录）。
- [ ] **差异可读性**：modify_md 的 before/after 并排或行内高亮可读；trash 项确认页明确「Finder 原件保留」文案呈现。
- [ ] **恢复对话框**：重名 409 后改目录/改名的下拉与输入可用，恢复后树计数与列表即时更新。
- [ ] **真实 Finder**：任务新建的 `.agent/{id}.md` 与版本化资料确认原件/版本文件落盘位置；回收站资料在 sources 目录原文件仍在。
- [ ] **Vercel 实际迁移**：按第三节清单执行一次真实迁移演练并抽查（本轮仅离线映射）。

## 五、数据清理

- 8001 实例与临时库：`pkill -f "uvicorn server.app:app_factory.*8001"`；`rm -rf /tmp/mp-folders-accept`（含临时 DB、sources、迁移演练副本、fixture）。以下行**只存在于临时库**，随目录删除：`document_folders` 3 行（产品设计、会议记录、竞品与调研）、`documents` 4 行（3 份导入 + 1 份 Agent 新建「会议纪要草稿.md」）+ `document_versions` 1 行、`tasks` 3 行（两个文件夹任务 + 一个旧路径任务）、`task_file_changes` 1 行（applied）、chat 会话 1 行 + turn 1 行、brief_runs 1 行。
- **真实库（`~/Library/Application Support/mini-paw/`）零新行、零写入**：全部命令仅指向 `/tmp/mp-folders-accept/`；`settings.env` 只被 source 读取；8000 实例未重启、未触碰。无需清理。
- **④R/⑤R 重跑（2026-11-29）的临时库同路径重建，同样只存在于临时目录**：`document_folders` 2 行（含根「全部文档」+ 产品设计）、`documents` 3 行（产品需求、产品评审纪要、评审副本占位）+ `document_versions` 1 行、`tasks` 2 行、`task_file_changes` 2 行（均 applied），随 `rm -rf /tmp/mp-folders-accept` 一并删除。
