# 功能收敛下线前盘点与备份记录（2026-12-01）

- 目的：按《mini-paw 功能收敛方案》（commit `a1d1bea`）Task 1，在下线任何模块之前完成依赖盘点、数据位置记录与可验证备份。本任务**零产品代码改动**，仅文档与备份证据。
- 代码基线：主仓库 `main` HEAD = `a1d1bea53b5c126ba172080601f3dec837739da2`（「docs: 制定 mini-paw 功能收敛方案」）；本分支 `feat/feature-consolidation` 起点与之相同。盘点基于该版本的代码事实。
- 运行实例身份（`GET /api/settings`，只读，127.0.0.1:8000）：`model_id: GLM-5.3-Flash`（`key_configured: true`、`supports_reasoning: false`，base_url 为智谱开放平台）；另配置了 glm-4.6 / deepseek 两个多模型档案（key 均已配置，未打印任何密钥）。`workspace.source_dir = /Users/kk/Library/Application Support/mini-paw/sources`、`workspace.data_dir = /Users/kk/Library/Application Support/mini-paw/data`。用户实例全程未写入、未重启、未加锁。

## 结论汇总

| # | 项目 | 结果 |
| --- | --- | --- |
| ① | 导航与直达链接盘点 | 完成（下表，处置按固定词表「保留 / 重定向 / 下线提示」） |
| ② | 首页与页内交叉链接盘点 | 完成（含保留页指向待下线模块的出链清单） |
| ③ | 专用 API 与后台请求盘点 | 完成（端点、lifespan、中间件、前端自动请求） |
| ④ | 三类提醒（求职/工作区/日报待办）区分 | 完成（端点与表逐一核对） |
| ⑤ | 本机数据位置记录 | 完成（含 DB 各模块行数） |
| ⑥ | 下线前备份（制作并验证） | 完成，`/private/tmp/mp-consolidation-backup/mini-paw-preconsolidation-20261201.zip`（2.6 MB，integrity_check=ok，与源库 `.dump` 逐字节一致） |
| — | 与既有依赖图的偏差 | 4 处，见「与依赖图的偏差」 |

## 与依赖图的偏差（实测修正）

1. **`/api/reminders`（GET）同时聚合两张表**：`reminders`（求职，JOIN `jobs`）与 `workspace_reminders`（通用工作区，以 `job_id=''`、`company='工作区'` 伪装行混入同一响应）。`POST /api/reminders` 只写 `workspace_reminders`；`PATCH/DELETE /api/reminders/{id}` 先查 `reminders` 再回落 `workspace_reminders`（`server/careers/reminders.py` 64–134）。下线时不能整表删，需按表区分。
2. **`data/versions/` 目前不存在**：本机尚无 Agent 写入的文档版本文件（`document_versions` 表 0 行、`versions` 目录未创建）。备份「不覆盖 versions 目录」目前是理论缺口，不是现实缺口，但仍应记录。
3. **备份产物有两种形态**：`data/backups/<UTC时间戳>-<uuid>/mini-paw.sqlite3` 是**历史目录式备份**（本机 25 份，11-23 至 12-01，仅 DB 文件、新近几份含 4 个条目）；而 `POST /api/settings/workspace/backup` 返回的是 **zip**（DB + 3 个 JSON + resumes/），不落盘到 backups 目录。两者不要混为一谈。
4. **在 `/tmp` 下复现备份会把 resumes 排除**：`backup_workspace` 对路径链做 symlink 检查，而 macOS `/tmp` 本身是 `/private/tmp` 的 symlink；离线验证须用 `/private/tmp/...` 路径（本次已按此修正，zip 内 resumes 快照完整）。

其余依赖图断言均核实无误：`/api/collections` 确由 `server/daily/assets.py` 提供（迁移 012 + 007 的 bookmarks 表）；lifespan 仅实例化 `DailyClient`/`TrendingClient` 并跑 `github_startup_cleanup`，无任何 cron/interval 任务；body-limit 例外与 no-store 前缀清单与图一致。

## 一、导航与直达链接盘点

导航模型：`web/src/features/workspace/navigation.ts`（5 组，rail 只展示组图标 `pages[0].path`，topbar 展示当前组页签）。规划：主导航收敛为 **工作台、AI 助手、文档资料、随记、设置**。

处置词表（固定三类，供后续任务机械提取）：**保留**（页面与入口原样保留）、**重定向**（旧直达链接引导到收敛后的新入口）、**下线提示**（入口改为提示功能已下线，数据保留不删）。

| 组 | 路径 | 名称 | 处置 |
| --- | --- | --- | --- |
| 工作区 | `/` | 工作台 | 保留（卡片收敛，见下） |
| 工作区 | `/chat` | AI 助手 | 保留 |
| 工作区 | `/task` | Agent | 保留（挂在助手入口下） |
| 工作区 | `/briefs` | 简报与总结 | 重定向（简报历史合并进文档页；`/briefs/new`、`/briefs/{id}` 引导到新入口） |
| 工作区 | `/daily` | AI 日报 | 下线提示 |
| 工作区 | `/documents` | 文档资料 | 保留（承接简报历史） |
| 工作区 | `/notes` | 随记 | 保留 |
| 工作区 | `/articles` | 知识专栏 | 下线提示（`/articles/{id}` 由 `getPage` 归并到 `/articles`） |
| 资产库 | `/assets/prompts` | Prompt 模板 | 重定向（引导到助手入口） |
| 资产库 | `/assets/skills` | Skills / 工作流 | 重定向（引导到助手入口） |
| 资产库 | `/assets/collections` | 收藏 | 下线提示（数据保留在 `bookmarks`/`snippets`） |
| 连接与动态 | `/connections/activity` | 变更与消息流 | 下线提示 |
| 连接与动态 | `/connections/trending` | GitHub 热榜 | 下线提示 |
| 连接与动态 | `/connections/github` | GitHub | 下线提示（含 `?view=` 查询参数路由，`App.tsx:136`） |
| 求职管理 | `/jobs` | 求职管理 | 下线提示 |
| 求职管理 | `/jobs/resumes` | 简历版本 | 下线提示 |
| 配置 | `/settings` | 设置 | 保留 |

直达链接与遗留路由：

- `resolveWorkspaceRoute`（navigation.ts:39）：`/connections/platforms` → `/settings?section=integrations`，需保留该重定向或等价引导。
- `getPage`（navigation.ts:43-51）把 `/articles/{id}`、`/briefs/{id}`（含 `/briefs/new`）、`/jobs/{id}` 归并到父级；删除条目后这些 hash 直达会落到「返回工作台」兜底（App.tsx:161）。

### 按文件分类的清理清单（后续实现任务的主要操作表）

| 文件 | 待清理项 | 归属 |
| --- | --- | --- |
| `web/src/App.tsx:107/109` | 布局类名串硬编码全部 sunset 路径 | 导航收敛 |
| `web/src/App.tsx:39/58-74` | `mini-paw:show-career-navigation` / `mini-paw:show-activity-navigation` 读取与开关传递（对应 SettingsPage props） | 导航收敛 |
| `web/src/App.tsx:51-56/106` | `/api/collections` 徽标 fetch + `mini-paw:collections-changed` 刷新 | 收藏下线 |
| `web/src/features/workspace/WorkspaceNavigation.tsx` | `PageSearch` 关键词表含 `/articles` 等 sunset 条目；`Bell` 固定链接 `#/connections/activity`（128-132，无轮询请求） | 导航收敛 |
| `server/app.py:84-87` | `/api/resume-versions/upload` 的 body-limit 例外（10 MiB + 16 KiB + 1） | 简历下线 |
| `server/app.py:161` | no-store 前缀清单中 `/api/github`、`/api/articles` 随路由移除 | 后端下线 |
| `web/src/features/workspace/examples.ts` | import daily 类型（`DailyArchiveEntry/DailyReport`）作预览示例，属 sunset 侧文件 | 日报下线 |

## 二、首页与页内交叉链接盘点

`web/src/features/dashboard/Dashboard.tsx`：

| 区块 | 依赖请求 | 处置 |
| --- | --- | --- |
| AI 快捷指令卡 | 无请求（提交进 `/chat`） | 保留 |
| KPI 本地资料库 / 已生成简报 | `/api/sources`、`/api/documents`（useLoad，56-58 行）+ briefs 历史 | 保留 |
| 近 7 天简报产出图（`dashboard-chart`，~171-190） | briefs 历史 | 移除 |
| 最近资料与简报 | `/api/sources`、`/api/documents` | 保留（简报半边并入文档页） |
| GitHub 与连接动态卡（~247-267） | `githubApi.summary`（`/api/github/summary`，挂载时一次） | 移除 |
| 卡内出链：`#/connections/github?view=notifications`、`#/connections/trending`、`#/settings?section=integrations`、`#/daily`、`#/assets/prompts`（252-259） | — | 随卡移除或改为新入口 |
| 快捷操作（记随记/传资料/新简报/问 AI） | notes API、`/api/sources/import` | 保留（新简报入口改指文档页） |
| 待办与提醒（~285-316） | `/api/reminders`、`/api/daily-todos`、`/api/jobs`（59-61 行 useLoad）；写 `POST /api/jobs/{id}/reminders`、`PATCH /api/reminders|daily-todos/{id}` | 移除 |
| 出链 `#/jobs`（288）、`#/connections/activity`（299） | — | 随区块移除 |

保留页指向 sunset 模块的其余出链：

- `CollectionsPage.tsx:243`：`#/daily`（「去 AI 日报看看」）。
- `JobBoard.tsx:193`：`POST /api/daily-todos`（求职页把跟进任务写进日报待办）——两模块同下线，无保留侧影响。
- `skills/api.ts:96` 与 `prompts/api.ts:42`：`#/task`、`#/chat`（均指向保留入口，无需处理）。
- 未发现 documents/notes/chat 向 `/daily`、`/articles`、`/connections/*` 的出链（grep 全量核对）。
- `web/src/features/workspace/examples.ts` 引用 daily 的类型作预览示例（清理项见清理清单表）。
- 提醒组件 `features/reminders/Reminders.tsx` 被 sunset 页面使用，本身无出链。

## 三、专用 API 与后台请求盘点

### 待下线路由（app.py include_router 165-185 中对应项）

| 路由文件 | 前缀 | 端点 | 表 |
| --- | --- | --- | --- |
| `server/articles/routes.py` | `/api/articles` | GET ''、GET/PUT/DELETE `/{id}`、POST '' | `articles`（迁移 026、027） |
| `server/daily/routes.py` | `/api/ai-daily` | GET `/latest`、`/archive`、`/issues/{date}` | 只读抓取，无表 |
| `server/daily/assets.py` | `/api` | GET/POST `/snippets`、DELETE `/snippets/{id}`；GET/PUT `/collections`、DELETE `/collections/{key}`、POST `/collections/import-examples`；GET/POST `/daily-todos`、PATCH `/daily-todos/{id}`；POST `/ai-daily/brief` | `snippets`、`bookmarks`（012 + 007 ALTER）、`daily_todos` |
| `server/github/routes.py` | `/api/github` | POST `/connection/test`、GET/PUT/DELETE `/connection`、POST `/connection/cleanup`、GET `/repos` `/notifications` `/issues` `/pulls` `/stars` `/activity` `/summary`、POST `/sync`、PUT `/notifications/{thread_id}/local-read`、PUT `/repos/{repo_id}/preferences` | `github_connection`、`github_credential_refs`、`github_cache_pages`、`github_repo_preferences`、`github_local_read`（019） |
| `server/trending/routes.py` | `/api/github-trending` | GET '' | 无表（抓取） |
| `server/trending/tracking.py` | `/api/github-tracking` | GET ''、PUT/DELETE `/{owner}/{repo}`、GET `/{owner}/{repo}/readme`、GET `/activity` | `github_tracking`（010） |
| `server/careers/jobs.py` | `/api/jobs` | GET/POST ''、GET/PATCH/DELETE `/{id}`、PUT `/{id}/documents` | `jobs`、`job_documents`（002 + 011 ALTER） |
| `server/careers/applications.py` | `/api/jobs` | POST `/{id}/applications` | `applications`（009 重建） |
| `server/careers/resumes.py` | `/api/resume-versions` | GET/POST ''、POST `/upload`、GET `/{id}/file|preview|inline|info|print-view`、PUT `/{id}/default`、DELETE `/{id}` | `resume_versions`（009 重建）、`data/resumes/` 快照文件 |
| `server/careers/suggestions.py` | `/api/resume-suggestions/stream` | POST（SSE） | 无表 |
| `server/careers/reminders.py` | `/api/reminders`、`/api/jobs/{id}/reminders` | 见第四节 | `reminders`、`workspace_reminders` |

### 后台/lifespan（app.py 114-135）

- `DailyClient()`、`TrendingClient()`：无轮询，仅实例化挂 `app.state`；`github_startup_cleanup(db_path, keychain)` 启动时清理未激活钥匙串残留，失败仅 warning。
- `interrupt_running` ×3（briefs/chat/tasks）：保留侧行为。
- 无 cron/interval 后台任务（与依赖图一致）。

### 中间件相关（app.py，清理项见上文清理清单表）

- body-limit 例外（84-87 行）：`/api/sources/import` 10 MiB；`/api/resume-versions/upload` 10 MiB + 16 KiB + 1。
- no-store 前缀（161 行）：`/api/settings /api/tasks /api/skills /api/github /api/notes /api/articles /api/briefs /api/documents /api/document-folders`——sunset 侧仅 `/api/github`、`/api/articles`；`/api/reminders`、`/api/daily-todos`、`/api/collections`、`/api/jobs`、`/api/resume-versions` 不在清单内。

### 前端自动请求（命中 sunset API 的挂载期请求）

- `App.tsx:51`：`useLoad("/api/collections")` 收藏徽标 + `mini-paw:collections-changed` 事件刷新（52-56）→ 传给 `WorkspaceNavigation` 页签计数（106、128-131）。
- `Dashboard`：`/api/reminders`、`/api/daily-todos`、`/api/jobs`、`githubApi.summary`（见上表）。
- `FeedPage`（`/connections/activity`）：`/api/reminders`、`/api/daily-todos`、`/api/github-tracking/activity`、`PUT /api/collections`。
- 其余 sunset API 调用集中在对应 sunset feature 目录内（github/api.ts、trending/*、careers/*、collections、daily、articles），随页面下线一并消失。

## 四、提醒类型区分（下线时按表处理）

| 类型 | 端点 | 表（迁移） | 字段要点 |
| --- | --- | --- | --- |
| 求职提醒 | `POST /api/jobs/{job_id}/reminders`；GET/PATCH/DELETE `/api/reminders…`（job 半边） | `reminders`（**002_careers**：`job_id REFERENCES jobs(id)`、`kind∈('interview','follow_up')`、`due_at`、`completed_at`；索引 `reminders_pending`） | 强关联 `jobs`；Dashboard「待办与提醒」、Reminders 组件消费 |
| 通用工作区提醒 | `POST /api/reminders`；GET `/api/reminders`（UNION 混入）；PATCH/DELETE 回落 | `workspace_reminders`（**020_workspace_reminders**：`id`、`title`、`due_at`、`completed_at`） | 与岗位无关；目前本机 0 行 |
| 日报待办 | `GET/POST /api/daily-todos`、`PATCH /api/daily-todos/{id}`（daily/assets.py） | `daily_todos`（**007_daily_assets**：`id`、`title`、`context`、`due_at`、`completed_at`、`created_at`） | 消费方：DailyPage/NewsTodoList、Dashboard、FeedPage、JobBoard 写入 |

注意：`DELETE/PATCH /api/reminders/{id}` 对两表同 ID 双查，ID 均为 uuid4，实践中不冲突但代码上是顺序回落；下线该路由时两类数据互不影响。

## 五、本机数据位置（只读盘点，未改动）

- 数据根：`~/Library/Application Support/mini-paw/`（共 21 MB）
  - `settings.env`（普通赋值、无 export；键：MINI_PAW_SOURCE_DIR / DATA_DIR / MODEL_BASE_URL / MODEL_ID / MODEL_API_KEY，值未记录）
  - `sources/`（资料库原件：3 个文件，含 `关于我.md`、cloud-acceptance md/pdf）——**ZIP 备份不覆盖**
  - `data/mini-paw.sqlite3`（540,672 B，`user_version=28`，全部迁移已应用）
  - `data/model-settings.json`（152 B）、`data/chat-models.json`（342 B）、`data/model-routing.json`（60 B）
  - `data/resumes/`（1 份快照：`71b60a30-b990-4f01-94ee-bbdc5558fcfb.pdf`，2,805,872 B）——ZIP 覆盖
  - `data/versions/`：**不存在**（无 Agent 写入版本）
  - `data/backups/`：25 份历史目录式备份（2026-11-23 ～ 2026-12-01）
- 凭据：GitHub token 存 **macOS Keychain**，服务名 `mini-paw.github`（`server/github/credentials.py:8`，`security find-generic-password -s mini-paw.github` 确认条目存在）；DB 里只有 `github_credential_refs` 引用（1 行）。**不在任何备份范围内**，下线 GitHub 区后如需彻底清除应走 `DELETE /api/github/connection` 或手动删钥匙串项。
- 迁移归属（保留数据不删表）：求职 `jobs/job_documents/applications/resume_versions/documents`(002/009/011)、提醒 `reminders`(002)/`workspace_reminders`(020)、日报 `bookmarks/daily_todos`(007)、收藏 `snippets`(012)、GitHub `github_*`(019/010)、专栏 `articles`(026/027)；保留侧 `brief_runs`(001)、`chat_*`(003)、`prompt_templates`(004/008)、`tasks/task_steps/task_role_presets…`(005/006/013-014/018)、`skills/skill_files…`(016/017/023/024)、`notes`(021/022)、`document_folders/document_versions/task_file_changes`(025/028)。

## 六、备份范围、限制与本次产物

**`POST /api/settings/workspace/backup`（server/settings.py:415-458）覆盖**：sqlite DB（`source.backup(target)` 在线一致性快照）+ `model-settings.json` + `chat-models.json` + `model-routing.json` + `data/resumes/` 递归全部文件。

**不覆盖**（收敛方案要求明示）：
1. `sources/` 资料原件（本机 3 个文件）；
2. `data/versions/` 文档版本目录（本机当前不存在，无实际损失）;
3. macOS Keychain 中的 GitHub token；
4. `settings.env`（含 API key，本就不应入备份）；
5. `data/backups/` 历史目录本身。

**本次离线产物**（用户实例未触碰：先 `cp -R` 整目录到暂存区，再对副本执行与 `backup_workspace` 逐行等价的打包逻辑，脚本 `/private/tmp/mp-consolidation-backup/make_backup.py`）：

- 产物：`/private/tmp/mp-consolidation-backup/mini-paw-preconsolidation-20261201.zip`，2,631,707 B
- zip 清单：`mini-paw.sqlite3` 540,672 B；`model-settings.json` 152 B；`chat-models.json` 342 B；`model-routing.json` 60 B；`resumes/71b60a30-….pdf` 2,805,872 B（sha256 `465a5885…bd01`，与原件一致）
- 验证：
  - 解包后 `PRAGMA integrity_check` → `ok`；
  - 与暂存副本源库 `.dump` 输出完全一致（`DUMP_MATCH`）；
  - sunset 模块行数（=保留基线）：`brief_runs` 2、`jobs` 0、`resume_versions` 1、`applications` 0、`reminders` 0、`workspace_reminders` 0、`daily_todos` 0、`bookmarks` 0、`snippets` 0、`articles` 4、`github_connection` 1、`github_credential_refs` 1、`github_tracking` 0、`github_cache_pages` 5、`github_repo_preferences` 0、`github_local_read` 0、`chat_sessions` 18、`notes` 0、`prompt_templates` 3、`skills` 3、`documents` 2、`document_versions` 0、`user_version` 28。
- 后续正式备份操作路径（下线执行日）：设置页「导出备份」（`POST /api/settings/workspace/backup`，生成中被 409 拦截），zip 保存到用户指定位置；`sources/` 建议另行整目录复制。

**持久化副本（正本）**：`/private/tmp` 在 macOS 重启后会被系统清理，上面的 zip 只是验证副本。已将同一产物复制到持久位置并核对一致（sha256 相同）：

- 路径：`~/Library/Application Support/mini-paw-backups-preconsolidation/mini-paw-preconsolidation-20261201.zip`（2,631,707 B；位于实例数据目录 `~/Library/Application Support/mini-paw/` 之外，不会被备份工具管理或误改）
- sha256：`c880ced83914d24d2dcae2af58286e7c69fd59072834eef1e08b6cc4d5fb0d16`（与 `/private/tmp/mp-consolidation-backup/` 副本逐字节一致）
- **警告：`/private/tmp/mp-consolidation-backup/` 下的副本随时可能随重启丢失，重启/清理前不构成备份；在下次「下线执行日刷新」之前，以上持久化副本是唯一正本。**
- **2026-12-01 收敛验收补记**：持久化副本已在功能收敛验收中被解包到 `/private/tmp/mp-consol-old/` 的隔离副本上做恢复演练（sha256 解包前复核一致，原 zip 只读未改动）；副本 DB 直接以 user_version 28 加载，行数与 §六 基线完全一致，详见 [收敛验收记录](2026-12-01-consolidation-acceptance.md)。临时副本与其上的验证写入已随验收清理删除。

## 待人工 / 后续任务输入

- 下线执行日需重新制作当天备份并再次落到持久位置（本产物是 2026-12-01 基线，验证方法与脚本路径如上）。
- `articles` 4 行、`brief_runs` 2 条、`chat_sessions` 18 个是本机唯一有内容的 sunset 相关数据；GitHub 连接含 1 条钥匙串引用，下线时决定是否清除凭据。
