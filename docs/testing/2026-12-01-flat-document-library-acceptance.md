# Agent 工作目录一级化（目录选择与旧任务）· Task 3 验收记录（2026-12-01）

- 环境：本机 macOS，分支 `feat/flat-document-library`（Task 1–2 已合入：一级文件夹限制 + 迁移 028 + 资料移动）。真实模型为 GLM-5.3-Flash（`open.bigmodel.cn`，`supports_reasoning: false`，默认 effort）。
- 验收实例跑在 **8001**，数据/资料指向 `/tmp/mp-flat-accept/{sources,data}`，做法沿用 2026-11-29 记录（`set -a; source settings.env; set +a` 导出模型配置）。**本机真实资料库零写入、零新行**；8000 上的用户实例未触碰。
- Host/Origin 约定同前：非 GET 需 `Origin: http://127.0.0.1:8000`，否则 403；SSE 用流式读取。
- 自动化门禁：`uv run pytest -q` → **612 passed**；`pnpm --dir web exec vitest run` → **40 文件 313 passed**；`pnpm --dir web build` 通过。TDD：先落 6 个后端新用例 + 2 个前端新断言（初始 6 后端 + 2 前端失败），再实现转绿。

## 结论汇总

| # | 场景 | 结果 |
| --- | --- | --- |
| ① | 一级范围：suggest 只出所选一级目录直属资料；根目录 / `include_descendants:true` 建议→422（`folder_root_only` / `include_descendants_unsupported`）；显式 `false`（老客户端）200 | 通过（真实实例） |
| ② | 规划限制：plan 根目录→422 `folder_root_only`；`include_descendants:true`→422；未知目录→404；根/递归拒绝发生在占名额、建任务之前（`generation_busy` 复位、0 行任务，pytest 断言） | 通过（pytest + 真实实例） |
| ③ | 真实模型全流程：建目录 → 导入 2 份 → suggest 2 片段 → 确认 → 真实模型计划（214 delta）→ `awaiting_confirmation`（`folder_path: 全部文档/产品设计`）→ 目录改名「产品与设计」→ 快照原样 → 同批片段执行（26.5s，3 步）→ `completed`，`source_names` 与确认一致 | 通过（**真实模型**） |
| ④ | 文件变更：真实模型输出 2 条 modify_md pending → apply 全部落盘 → 新正文进入任务一级目录（`folder_id`=产品设计）→ 同键重放 `duplicate: true` | 通过（**真实模型**） |
| ⑤ | 资料移出任务目录：规划成功后 PATCH 移动 → 执行 409 `workspace_stale`，任务保持 `awaiting_confirmation`（pytest 亦有同型用例） | 通过（**真实实例**） |
| ⑥ | 旧任务重规划：直接入库 `folder_id=根` 与 `include_descendants=1` 两种待执行任务 → 执行 409 `workspace_replan_required`（「目录范围规则已更新，请重新选择工作目录并规划。」），任务保持待确认、模型未被调用 | 通过（真实实例 + pytest 双路径） |
| ⑦ | 迁移后 ID 复核：一级旧任务（`include_descendants=0`）在目录改名后仍按原文件夹 ID 复核执行成功；`folder_path` 快照不随改名变化 | 通过（真实实例 + pytest） |
| ⑧ | 前端：工作目录下拉平铺（无缩进、无「未分类/根」选项）；「包含子文件夹」开关移除；失效预填目录（根 ID / 已删除）在目录列表到达后清空并连带清推荐；重新发起任务仅预填仍存在的一级目录，片段必须重新确认 | 通过（Vitest；**浏览器待人工**） |
| — | 浏览器交互（下拉/推荐/执行/审阅、375px、键盘） | 待人工（文末清单） |

## 二、关键证据（真实实例，8001，GLM-5.3-Flash）

### ① 范围拒绝（建议与规划）

```
suggest folder_id=根            → 422 {"code":"folder_root_only","message":"工作目录只能选择一级文件夹，不能选择根目录。"}
suggest include_descendants:true → 422 {"code":"include_descendants_unsupported",…}
suggest include_descendants:false → 200（老客户端兼容）
suggest 未知目录                  → 404
plan    folder_id=根            → 422 folder_root_only（SSE JSON）
```

### ③ 真实模型计划与执行（目录改名前后）

- 建议：`产品设计`（一级）2 份片段（产品需求.md fp=14106cbb…、周报.md fp=ab23d7da…）。
- 计划：`started → 214×delta → completed`，任务 `a901abf4…`；`status: awaiting_confirmation`、`folder_id: 60cc72bd…`、`folder_path: 全部文档/产品设计`、`include_descendants: false`、`confirmed_sources` 不外泄。步骤标题含「修订产品需求中的过期日期」（只反映已确认片段内容）。
- 目录 PATCH 改名「产品与设计」→ 200；任务详情 `folder_path` 仍为 `全部文档/产品设计`（快照原样）。
- 执行：同批片段 `{"workspace":true}` → 26.5s，3 步全部完成 → `completed`，`source_names: ['产品需求.md','周报.md']`（服务端按任务快照复核）。

### ④ 文件变更（真实模型）

- `GET /api/tasks/{id}/file-changes`：2 条 `modify_md` pending（产品需求.md、周报.md，含 diff）。
- apply（幂等键 `acc-apply-1`）→ applied 2、skipped 0；apply 后 `GET /api/documents?folder_id=$DESIGN` 两份资料仍在任务一级目录，正文为模型修订版本。
- 同键重放 → `duplicate: true, applied: 2`。

### ⑤⑥ 拒绝路径（真实实例）

- 移出即失效：任务 `09d605ea…`（规划成功）→ PATCH 产品需求.md 至未分类（200）→ run → **409 `workspace_stale`**，任务保持 `awaiting_confirmation`。
- 旧任务重规划：直接入库两行待执行任务（`legacy-root`：folder_id=根；`legacy-rec`：folder_id=一级目录 + include_descendants=1）→ run 均 **409 `workspace_replan_required`**，提示「目录范围规则已更新，请重新选择工作目录并规划。」

### 补充：计划时点同样拦截

- 规划请求携带已失效（文件被修改）的片段 → 409 `workspace_stale`（占用名额前拒绝；pytest 断言 `generation_busy` 复位、任务 0 行）。

## 三、自动化证据（假模型）

- `tests/test_workspace.py`：新增 `test_plan_rejects_root_folder_and_recursion`、`test_plan_accepts_explicit_include_descendants_false`、`test_legacy_pending_task_requires_replan`（参数化：根绑定 / 递归两型）、`test_first_level_task_survives_rename_and_still_rechecks_by_reference`、`test_document_moved_out_of_task_folder_stales_run`；原 ROOT 范围用例改写为一级范围并加入根/递归 422 断言。
- `tests/test_tasks.py`、`tests/test_file_changes.py` 随一级范围语义更新（跨目录用例改为同目录聚集资料，写入目标断言改为任务一级目录）。
- 前端：`taskFlow.test.ts`（建议请求不再携带 `include_descendants`、计划请求体不含该字段、失效预填目录清空）、`TaskPage.test.tsx`（无「包含子文件夹」开关、工作目录选项不含「未分类」）。

## 四、待人工清单

- [ ] 浏览器：新建任务页工作目录下拉为平铺一级目录（无「未分类」、无「包含子文件夹」）；选择目录→推荐→确认→生成计划全流程。
- [ ] 浏览器：打开升级前创建的旧任务（递归 / 根目录绑定）→「重新发起」→ 目录不预填（或仅预填仍存在的一级目录）、片段为空，需重新推荐确认。
- [ ] 浏览器：历史任务详情的 `folder_path` 快照与（旧任务的）「含子文件夹」标记展示。
- [ ] 真实资料库（用户 8000 实例）上的迁移与旧任务表现：需用户在真实环境确认（本次验收只跑了独立临时库）。
