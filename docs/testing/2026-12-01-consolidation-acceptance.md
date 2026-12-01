# 功能收敛 · 验收记录（2026-12-01）

- 环境：本机 macOS，分支 `feat/feature-consolidation`（HEAD 含 Task 1–6 全部提交）。验收实例跑在隔离端口 **8100（空工作区）** 与 **8101（旧数据工作区）**，数据/资料指向 `/private/tmp/mp-consol-{empty,old}/`；**用户实例（8000 / vite 5173）与真实数据目录 `~/Library/Application Support/mini-paw/` 全程零写入、零重启**。
- 启动方式沿用 [2026-11-29 验收记录](2026-11-29-document-folders-acceptance.md) 的约定：`set -a; source settings.env; set +a`（settings.env 为普通赋值，需 `-a` 导出模型配置）；非 GET 请求带 `Host: 127.0.0.1:8000` + `Origin: http://127.0.0.1:8000`。
- 旧数据来源：持久化备份正本 `~/Library/Application Support/mini-paw-backups-preconsolidation/mini-paw-preconsolidation-20261201.zip`，解包前 sha256 复核一致（`c880ced8…fb0d16`）。恢复只针对解包副本，原 zip 只读。
- 自动化门禁（终态）：`uv run pytest -q` → **409 passed**；`pnpm --dir web exec vitest run` → **32 文件 268 passed**；`pnpm --dir web build` → 通过。

## 结论汇总

| # | 场景 | 结果 |
| --- | --- | --- |
| ① | 空工作区：保留端点全部 200，下线端点全部 404，写路径（目录 201、随记 201、导入+归档+chunks）与真实模型 Chat 冒烟 | 通过（API 层） |
| ② | 旧数据工作区：备份副本直接以 user_version 28 加载（无需迁移），保留端点带旧数据正常返回；写路径可用（新建随记 201、旧简报详情 200） | 通过 |
| ③ | 数据保留：副本 DB 各表行数与盘点 §六 基线完全一致，简历快照 PDF 在 zip 内完整恢复 | 通过 |
| ④ | 旧链接行为：下线路径 → 「功能已下线」提示；`/briefs` → 文档页简报历史；`/briefs/:id` → 详情；Chat/Agent 可达 | 通过（自动化测试证据，见第四节） |
| — | 浏览器人工走查（375px、键盘）、真实模型简报 / Agent 全流程、用户实例合并后的真实迁移核对 | 待人工（文末清单） |

## 一、空工作区验收（端口 8100）

全新 `/private/tmp/mp-consol-empty/{sources,data}`，实例身份 `GET /api/settings`：模型 key 已配置（沿用用户 settings.env 的 GLM 配置），workspace 指向临时目录。

**保留端点全部 200**：

| 端点 | 码 | 端点 | 码 |
| --- | --- | --- | --- |
| `/api/settings` | 200 | `/api/briefs` | 200（空列表） |
| `/api/sources` | 200 | `/api/notes` | 200 |
| `/api/documents` | 200 | `/api/prompts` | 200 |
| `/api/document-folders` | 200 | `/api/skills` | 200 |
| `/api/tasks` | 200 | `/api/health` | 200 `{"status":"ok"}` |

**下线端点全部 404**：`/api/jobs`、`/api/resume-versions`、`/api/github`、`/api/github-trending`、`/api/github-tracking`、`/api/articles`、`/api/collections`、`/api/daily-todos`、`/api/ai-daily/latest`、`/api/reminders`。

**写路径**：

- 建目录：`POST /api/document-folders {"name":"验收目录"}` → **201**，返回根 parent 与 `document_count: 0`。
- 新建随记：`POST /api/notes` → **201**。
- 完整保留流：`POST /api/sources/import?name=scratch.md`（200，落 sources）→ `POST /api/documents {"relative_path":"scratch.md"}`（200，`available: true`）→ `GET /api/documents/{id}/chunks` → 1 chunk，正文与原文一致；`POST /api/sources/preview {"names":["scratch.md"]}` 返回 `S1` 片段形状 `{source_id,name,text,truncated}` 不变。

**真实模型冒烟（最小用量）**：建会话后 `POST /api/chat/sessions/{id}/stream` 发送一条短消息（`request_id: consol-acc-chat-001`，GLM-5.3-Flash）→ SSE `completed` 事件正常返回。未执行简报 / Agent 真实生成（见待人工）。

## 二、旧数据工作区验收（端口 8101）

备份 zip 解包到 `/private/tmp/mp-consol-old/data`：`PRAGMA user_version` = **28**（与代码一致，启动加载即用，无迁移、无新备份目录）；`PRAGMA integrity_check` = ok。zip 清单含 `mini-paw.sqlite3`、三个模型配置 JSON 与 `resumes/71b60a30-….pdf`（快照完整落盘）。

**保留端点带旧数据**（`sources/` 目录为空，原件不在备份范围，`available: false` 符合预期）：

| 端点 | 返回 |
| --- | --- |
| `/api/documents` | 2 条（`mini-paw-cloud-acceptance-2026-11-23.md`、`关于我.md`） |
| `/api/briefs` | **2 条 brief_runs**（「AI 日报执行摘要 · 2026-11-27」「云模型接入验收…」，均 completed）；`GET /api/briefs/{id}` 详情 **200** |
| `/api/chat/sessions` | **18** 个会话 |
| `/api/prompts` | 3 条；`/api/skills` | 3 条 |
| `/api/notes` | 0 条（旧库本就为 0）；`/api/tasks` | 6 条历史任务 |
| `/api/sources` | 0（原件目录为空，非数据丢失） |

**下线端点在旧数据上同样全部 404**（同上表清单）。

**旧数据上的写路径**：`POST /api/notes`（带标签「验收」）→ **201**，列表变 1 条——旧 schema 上的保留模块写入正常。该写入仅存在于临时副本，验证后随目录删除。

## 三、数据保留证据（副本 DB 实测 vs 盘点 §六 基线）

| 表 | 基线（§六） | 恢复副本实测 | 一致 |
| --- | --- | --- | --- |
| `articles` | 4 | 4 | ✓ |
| `resume_versions` | 1 | 1 | ✓（且 `resumes/` 快照 PDF 完整解包） |
| `github_connection` | 1 | 1 | ✓ |
| `github_credential_refs` | 1 | 1 | ✓ |
| `github_cache_pages` | 5 | 5 | ✓ |
| `github_repo_preferences` | 0 | 0 | ✓ |
| `chat_sessions` | 18 | 18 | ✓ |
| `brief_runs` | 2 | 2 | ✓ |
| `documents` | 2 | 2 | ✓ |
| `prompt_templates` / `skills` | 3 / 3 | 3 / 3 | ✓ |
| `jobs` / `applications` / `reminders` / `workspace_reminders` / `daily_todos` / `bookmarks` / `snippets` / `github_tracking` / `github_local_read` / `document_versions` | 0 | 0 | ✓ |
| `user_version` | 28 | 28 | ✓ |

迁移与 ID 保留：恢复即用（28→28 无操作）；`brief_runs`、`chat_sessions`、`resume_versions` 等主键 ID 未变，旧简报详情链接以原 ID 打开即证。GitHub 钥匙串凭据不在备份范围（盘点已记录），如需清理走钥匙串删除。

## 四、旧链接行为（自动化测试证据）

浏览器人工走查未执行；以下由本分支 vitest 钉住（全部通过）：

- `web/src/App.test.tsx`：`test.each` 覆盖 `/articles`、`/articles/abc`、`/assets/collections`、`/daily`、`/connections/github?view=notifications`、`/connections/activity`、`/connections/trending`、`/connections/platforms`、`/jobs`、`/jobs/record-1`、`/jobs/resumes` —— 均渲染「功能已下线」提示（含「仍完整保留在本机」文案）与「返回工作台」入口，且**不发起任何下线模块请求**（断言 fetch 列表无 `/api/(collections|github|articles|ai-daily|jobs|resume-versions|reminders|daily-todos|…)`）；另有导航只含五入口 `#/、#/chat、#/documents、#/notes、#/settings` 的断言，及返回按钮导航用例。
- `web/src/App.briefs.test.tsx`：`/briefs` 列表链接落到文档页简报历史；`/briefs/new` 无选材落到文档页选择；`/briefs/:id` 详情仍渲染正文与下载。
- 路由判定：`web/src/features/workspace/navigation.ts` `offlineNoticeRoute`（`/articles|/assets/collections|/daily|/connections|/jobs` 前缀）与 `entryForPath`（`/briefs→/documents`、`/task|/assets/prompts|/assets/skills→/chat`）。

## 五、文档同步

- [PRD](../product/mini-paw-prd.md)、[路线图](../product/mini-paw-roadmap.md)：新增「功能收敛 · 当前产品范围（2026-12-01）」——五入口导航表、下线清单（标明保留数据非删除）、恢复口径与当前验收口径；历史章节保留。
- `README.md`：简介与开发进度更新为收敛后范围；v0.2 行标注已下线；「求职工作流」替换为「已下线模块与数据恢复」；简历建议表述改为 Agent。
- `AGENT.md`：首段范围改为五入口 + 下线（数据保留）说明。
- [系统架构](../architecture/mini-paw-system-architecture.md)、[前端页面设计](../design/frontend-design.md)：顶部加收敛更新注记（下线模块 API 404、旧导航分组保留为历史），正文未重写。

## 六、待人工清单

- [ ] **浏览器人工走查**：375px 下五入口导航、首页、文档页（含简报历史）与「功能已下线」提示页；键盘 Tab / 回车走通首页快捷操作 → 文档选择 → 简报确认、随记编辑与设置表单。
- [ ] **真实模型完整流**：简报生成（选材 → 片段确认 → 流式生成 → 下载 → 重启回查）与 Agent 规划 / 执行全流程（本轮仅做一条最小 Chat 冒烟）。
- [ ] **用户实例合并后**：在 8000 真实实例上核对启动迁移（28→28 应无操作）、设置页「导出备份」可用、旧链接提示在真实数据下呈现；确认是否清除 GitHub 钥匙串凭据（`mini-paw.github`）。
- [ ] **下线执行日**：按盘点 §六 重新制作当天备份并落到持久位置。

## 七、数据清理

- 验收实例：kill 上述自建 uvicorn PID（8100/8101），未按端口模式 pkill，8000 未触碰。
- 临时目录 `/private/tmp/mp-consol-empty/`、`/private/tmp/mp-consol-old/`（含旧数据副本与其上写入的 1 条随记）整目录删除；持久备份正本 zip 未改动。
