# 三栏工作台重构 · Task 6（验收与记录）验收记录（2026-12-02）

- 环境：本机 macOS，git worktree `.worktrees/workspace-redesign`，分支 `feat/workspace-three-column`。验收时 Task 1–6 代码全部落地，代码停在 `bdd9cea`（「Join documents and briefs surfaces to the subpage field language」，即 Task 5 遗留小修，先于门禁终态重跑落地）；验收记录随其后的提交入库，此后不再改代码。
- 真实模型为 `GLM-5.3-Flash`（`key_configured: true`，`supports_reasoning: false`，经 `settings.env` 注入；`/api/settings` 实测形状见下文）。按 Task 6 约定只跑**一次**小型 plan+run、一次简报生成与一次两字 Chat 回复，控制真实模型开销。
- **隔离声明**：两个验收实例分别跑在 **8100**（空工作台）与 **8101**（旧数据副本），`MINI_PAW_SOURCE_DIR`/`MINI_PAW_DATA_DIR` 全部指向 `/private/tmp/mp-ws-accept/`、`/private/tmp/mp-ws-old/`。真实库只经 `sqlite3 "file:…?mode=ro" .backup` 做了一次**只读备份**（源库以只读模式打开），sources 目录用 `cp -R` 副本；`~/Library/Application Support/mini-paw/` **零写入、零新行**，8000/5173 上的用户实例未启动、未触碰（验收结束时本机 8000 无监听进程，为用户原有状态，与本轮无关）。
- Host/Origin 绕行同 2026-11-29 记录：GET 只需 `Host: 127.0.0.1:8000`，非 GET 还需 `Origin: http://127.0.0.1:8000`，否则 400 `invalid_host` / 403 `invalid_origin`；SSE 用 `curl -sN`。踩坑补录：zsh 不做单词拆分，`curl -s $H $B/…` 会把 `"Host: …"` 当成 URL 而丢 Host 头（假性 `invalid_host`），必须写 `curl -s -H "$H" …`。
- 自动化门禁（终态，含 Task 5 遗留小修后）：
  - `uv run pytest -q` → **409 passed**（18.65s）
  - `pnpm --dir web exec vitest run` → **33 文件 / 313 passed**（2.8s）
  - `pnpm --dir web build`（含 tsc）→ **通过**（仅既有的 dynamic-import 提示，非错误）
- 本轮小修（Task 5 遗留）：文档/简报面板语言统一，见「四、面板语言统一（Task 5 遗留）」。**未发现阻塞缺陷**。

## 结论汇总

| # | 场景 | 结果 |
| --- | --- | --- |
| ① | 自动化门禁三项全绿（409 / 33 文件 313 / build） | 通过 |
| ② | 五条路径（首页 Chat / 首页 Agent / 最近对话 / 最近任务 / 文档带入资料）：App/Dashboard/ChatPage/TaskPage 层自动化测试钉住交接与视图落点；8100 空工作台实例证明底层 API 全链路（目录→导入→归档→移动→suggest→plan→run→file-changes→brief→chat）可用 | 通过（自动化测试 + API 走通，真实模型） |
| ③ | 空工作台 Agent 流：suggest 命中目录内 2 片段 → 真实模型 plan（3.7s）→ `awaiting_confirmation`，`folder_path: 全部文档/验收目录` 快照 → 确认同批片段 run（6.8s）→ `completed`，`source_names` 与确认一致；纯总结目标下 file-changes 为空批（行为正确），apply 幂等由 pytest 钉住 | 通过（**真实模型**） |
| ④ | 简报流：documents 选材等价的确认片段 → `POST /api/briefs/stream`（真实模型，18.9s）→ `completed`；详情 `sources` 与选材一致、正文带 [S1]/[S2] 引用；「下载 Markdown」为客户端 Blob（`${brief.id}.md`，App.briefs.test 钉住） | 通过（**真实模型**） |
| ⑤ | Chat 流：建会话 + `POST /api/chat/sessions/{id}/stream`（真实模型）→ `completed`，回复正确；会话出现在列表 | 通过（**真实模型**） |
| ⑥ | 历史回查（8101 旧数据副本）：**18** 个旧会话（详情含 2 条旧 turn）、**6** 个旧任务（均为目录功能前的旧路径任务，`folder_path: null`——本机真实库本就没有带目录的任务，如实记录）、**2** 篇旧简报（来源与正文 [S1]/[S2] 引用完好）；documents/folders/回收站端点形状正常 | 通过（只读副本） |
| ⑦ | 目录管理与回收站不受影响：8100 上建目录/移动资料/目录计数即时正确；回收站端点空态正常；pytest `test_document_folders.py`、`test_file_changes.py` 全绿回归 | 通过 |
| ⑧ | 面板语言统一（Task 5 遗留）：documents/briefs 搜索输入与目录下拉加 `.field`，`documents-surface` 进 focus/690px 规则组 | 通过（小修已提交） |
| — | 浏览器交互（375px、横屏、键盘、焦点、横向溢出、空态视觉）、刷新与前进/后退的真实浏览器行为、真实实例重启 | 待人工（文末清单） |

## 一、五条路径的验证方式与证据

五条路径都是前端交互，其自动化覆盖在 vitest 里逐条钉住（下表左列即测试名，全绿于 313 passed 内）；8100 空工作台实例随后证明这些交互背后的 API 链路端到端可用（见「二」）。浏览器手感类（焦点圈闭、375px 等）无法自动化，列入待人工。

| 路径 | 自动化证据（测试名 → 文件） | API 佐证（8100 实例） |
| --- | --- | --- |
| 首页发起 Chat | `submitting the home composer hands the goal off to a fresh chat`、`Cmd/Ctrl+Enter submits and hands the goal off to the chat route`（App.test.tsx / Dashboard.test.tsx）；`handoff props prefill the draft and confirmed sources without fetching`（ChatPage.test.tsx） | 建会话 + `POST /api/chat/sessions/{id}/stream`（`request_id: t6-chat-001`，只回复两个字）→ `delta×n → completed`，回复「收到」；`GET /api/chat/sessions` 出现该会话 |
| 首页发起 Agent | `submitting the home composer in agent mode prefills the task goal`（App.test.tsx）、`agent mode submits to the task route`（Dashboard.test.tsx） | `POST /api/tasks/plan/stream` → `awaiting_confirmation`（见 ③） |
| 打开最近对话 | `clicking a recent chat record opens that session's detail`（App.test.tsx）、`the chats tab lists sessions and clicking one resumes that session`（Dashboard.test.tsx）；`an initialSessionId opens that session instead of the welcome state`（ChatPage.test.tsx） | `GET /api/chat/sessions` 与 `/api/chat/sessions/{id}`（含 turns）形状正确 |
| 打开最近任务 | `clicking a recent task record opens that task's review`（App.test.tsx）、`the tasks tab lists goals and clicking one opens that task`（Dashboard.test.tsx）；`an initialTaskId opens that task instead of the blank planner`（TaskPage.test.tsx） | `GET /api/tasks`、`/api/tasks/{id}`（steps/folder_path 快照）正确 |
| 从文档带入资料 | `documents 带入对话 carries the confirmed sources into a fresh chat`（App.test.tsx）、`the documents tab shows catalog availability and hands off a preview focus`（Dashboard.test.tsx）、`selecting sources on documents keeps the confirmation boundary and reaches the composer`（App.briefs.test.tsx） | 文档 chunks 预览（`GET /api/documents/{id}/chunks`）与片段确认形状（`source_id/name/text`）即 SourcePicker/带入通道的载荷 |

其余核对点（同套件内）：侧栏高亮工作台与顶栏三页签 → WorkspaceNavigation.test.tsx「`/chat and /task belong to the workspace group`」等；模式草稿互保 → `composer mode switches keep each mode's draft and selection`；返回首页草稿恢复 → `returning home restores the original mode's composer draft`（App.test.tsx）；新建进入空白流程 → `新建对话 starts a blank chat flow, not a prefilled one`、`the new-chat action starts a blank chat handoff`；子视图无右栏 → `assistant subviews render without the home activity rail`；`⌘/Ctrl+Enter`、Enter 换行、IME 组字 → `plain Enter inserts a newline and IME composition swallows Ctrl+Enter`。**刷新与前进/后退落对视图**由 hash 路由保证（`/chat`、`/task`、`/briefs/:id` 均为真实路由，App.test「documents route keeps mounting…」验证带查询刷新），浏览器实测列入待人工。

## 二、API 级全流程验收（空工作台副本，端口 8100，真实模型）

约定：`B=http://127.0.0.1:8100`、`H='Host: 127.0.0.1:8000'`、`O='Origin: http://127.0.0.1:8000'`（非 GET 必带）。根目录 ID `00000000-0000-4000-8000-0000000000f0`。

`GET /api/settings`：`model: {model_id: GLM-5.3-Flash, key_configured: true, supports_reasoning: false}`、`workspace: {source_dir: /private/tmp/mp-ws-accept/sources, data_dir: /private/tmp/mp-ws-accept/data}`——实例身份与临时目录确认。

1. **建目录 / 导入 / 归档 / 移动**：POST `document-folders` 建一级目录「验收目录」201；「备选目录」201。两份 Markdown 经 `POST /api/sources/import`（一份带 `folder_id`、一份不带）200；带 `folder_id` 的导入即完成归档，随后的重复 `POST /api/documents` 如期 409「该资料已归档」，不带的以 `POST /api/documents?verify_chunks=true` 归档成功——两条登记路径都验到。`GET /api/document-folders` 计数即时正确（验收目录 2 / 备选目录 0）；PATCH `documents/{id}` 把「产品评审纪要.md」移到备选目录后计数变 1/1，移回后复原——目录移动与计数读写正确。
2. **suggest（目录范围）**：`POST /api/tasks/workspace/suggest`（folder_id=验收目录）→ `total_matched: 2`、`truncated: false`，片段 S1=产品评审纪要.md、S2=产品需求.md（范围外无资料，形状含 `document_id/fingerprint`）。
3. **plan（真实模型，3.7s）**：suggest 片段原样回填 `confirmed_sources` + `folder_id`（`request_id: t6-plan-001`）→ `started → delta×202 → completed`，任务 `b05546b5…`。`GET /api/tasks/{id}`：`status: awaiting_confirmation`、`folder_path: 全部文档/验收目录`、`include_descendants: False`、3 步计划（步骤内容只引用两份已确认片段的事实：2026-12-31 里程碑、三栏重构验收阶段——范围控制正确）。
4. **run（真实模型，6.8s）**：`POST /api/tasks/{id}/run/stream` `{"sources":[同批片段],"workspace":true}` → `step_started/step_completed ×3 → completed`。完成后 `status: completed`、`source_names: ['产品评审纪要.md','产品需求.md']`（服务端按任务快照复核）。目标为纯文字总结，`GET /api/tasks/{id}/file-changes` → `{"items":[],"batch":{"pending":0,"applied":0}}`——无变更即空批，行为正确；apply 幂等键重放由 pytest 钉住（`test_duplicate_idempotency_key_returns_original_result`、`test_duplicate_replay_keeps_created_document_id`，409 passed 内；真实模型 apply 全流程证据见 2026-11-29 记录 ④/④R）。请求体形状踩坑：`plan` 的 `confirmed_sources` 与 `run` 的 `sources` 是两个模型（前者要求 `document_id/fingerprint`，后者是 `source_id/name/text`），混用得 422 `invalid_request`——与前端两段式确认边界一致。
5. **简报流（真实模型，18.9s）**：`POST /api/briefs/stream`（`request_id: t6-brief-001`，topic 一句话、同批两片段）→ `completed`，`f244b9a3…`。空 `sources` 请求 422（schema 下限），对应前端「/briefs/new 必须带已确认选材」的路由门槛（`briefsRedirectTarget`，App.test/App.briefs.test 钉住）。`GET /api/briefs/{id}`：`status: completed`、`model_id: GLM-5.3-Flash`、`sources` 与选材逐条一致（S1 产品评审纪要.md / S2 产品需求.md），`result_markdown` 含 [S1][S2] 行内引用与文末来源列表——来源核对通过。「下载 Markdown」是客户端用详情正文生成的 Blob（文件名 `${brief.id}.md`），无独立下载端点；该行为由 `download triggers a Markdown blob with the brief id as filename`（App.briefs.test.tsx）钉住。
6. **Chat 流（真实模型，6.9s）**：POST `/api/chat/sessions` 建会话 → `POST /api/chat/sessions/{id}/stream`（`request_id: t6-chat-001`，text「只回复两个字：收到」）→ `completed`，回复「收到」；`GET /api/chat/sessions` 列表出现该会话。请求字段是 `text`（不是 `question`），422 探针先行确认。

## 三、历史回查（旧数据只读副本，端口 8101）

真实库以 `sqlite3 "file:…?mode=ro" .backup` 复制到 `/private/tmp/mp-ws-old/data/mini-paw.sqlite3`，sources 同样用副本；实例 `GET /api/settings` 确认 workspace 指向副本目录。

| 端点 | 结果 |
| --- | --- |
| `GET /api/chat/sessions` | **18** 条旧会话，按 `updated_at` 倒序；`GET /api/chat/sessions/{id}` 详情含旧 turns（抽验 d11d41b9：2 条 turn，user_text 完好）——「最近对话」与 Chat 历史抽屉的数据源不受重构影响 |
| `GET /api/tasks` | **6** 条旧任务（awaiting_confirmation / cancelled / failed 各态俱全，其一带 `source_names: ['验收材料.md']`）；**全部 `folder_id/folder_path: null`**——本机真实库没有目录功能后的任务，计划文档假设的「tasks with folder_path」在本机不存在，如实记录；目录任务行形状由 8100 的 ③ 与 vitest `workspace tasks show the folder path snapshot…`（TaskPage.test.tsx:312）覆盖 |
| `GET /api/briefs` | **2** 篇旧简报（AI 日报执行摘要 2026-11-27、云模型接入验收），`status: completed`、`sources` 在场；抽验 ec52e31e 详情：`sources` S1=…md / S2=…pdf 与正文 [S1][S2] 引用一一对应，`result_markdown` 413 字符完好——来源核对与下载内容（客户端 Blob 取自该正文）通过 |
| `GET /api/documents` + `/api/document-folders` + `?trash=1` | 2 份资料（其一在「简历资料」目录，folder_id 非根）、目录计数 1/1、回收站空——目录管理与回收站读取不受影响 |
| `GET /api/documents/{id}/chunks` | 旧资料 chunks 预览正常（1 片段，正文完整）——「从文档带入资料」的旧数据路径可用 |

## 四、面板语言统一（Task 5 遗留，随本轮提交）

- `DocumentsPage` 搜索输入（`搜索文件名`）与简报历史搜索输入（`搜索简报`）改为 `field pr-10 pl-9`（与 NotesPage 同形）；文档页窄屏目录下拉（`选择文件夹`）`bg-white` → `field`。
- `App.tsx` 给 documents 路由的 surface div 追加 `documents-surface` 标记（与 `prompt-surface` 并存）；`index.css` 的 focus-visible、forced-colors、≤690px 16px 三条规则扩为 `:is(.notes-surface, .settings-surface, .documents-surface)`，特异性保持 (0,4,1) 压过全局 :focus 规则；简报详情随 notes-surface 已被覆盖。
- 弹窗内控件（恢复资料对话框的下拉/输入）**有意不加** `.field`：Dialog 经 portal 落在 `.work-shell` 之外，本组规则不可达，弹窗沿用 `dialog-content` 自己的圆角与焦点语言（注释已写明）。列表行内的紧凑移动下拉同样保持紧凑语言，不属面板输入。
- 测试：DocumentsPage.test 新增「search input and narrow folder select carry the shared field language; surface joins the focus/690px rules」（className 断言 + CSS 审计）；NotesPage.test / SettingsPage.test 的审计正则与特异性注释同步更新为三 surface 形状；全套 vitest 313 passed、build 通过。

## 五、待人工清单（浏览器 / 本机）

- [ ] **375px（最小验收宽度）**：首页画布/composer/最近面板、文档页列表+预览纵向、随记与设置面板无横向溢出。
- [ ] **横屏 / 窄高**：940px 与 690px 断点切换、「最近」按钮展开/收起（`aria-expanded`）。
- [ ] **键盘**：首页选材弹窗、行动卡、composer 提交（`⌘/Ctrl+Enter`、Enter 换行、组字期间不提交）、文档页行选择 `aria-pressed` 与预览标题聚焦、子视图历史抽屉的 Tab 圈闭与 Esc。
- [ ] **焦点**：`focus-visible` 轮廓在 documents-surface 新覆盖面上的实际观感（CSS 已由审计测试钉住形状）。
- [ ] **空态视觉**：四类「最近工作」空态/加载/失败重试的实际呈现（逻辑已由测试覆盖）。
- [ ] **刷新与前进/后退**：真实浏览器里 `/chat`、`/task`、`/briefs/:id` 刷新与历史导航落对视图（hash 路由与 App 测试已覆盖逻辑，未做真实浏览器点击）。
- [ ] **真实实例重启**：合并后需重启 :8000 后端并刷新前端，三栏重构与本次小修才会生效；重启前用户实例继续运行旧代码。
- [ ] **真实模型全流程**：本轮按约定只跑了一次小型 Agent plan+run、一次简报生成与一次两字 Chat 回复；更多轮次的真实模型行为（含文件变更 apply 的真实路径）以 2026-11-29 记录与 pytest 为准。

## 六、数据清理

- 8100/8101 实例已停（仅 kill 本轮启动的 PID），`/private/tmp/mp-ws-accept/`、`/private/tmp/mp-ws-old/`、临时 fixture 与事件日志已删。以下数据只存在于临时库，随目录删除：8100——目录 2 + 根、资料 2、任务 1、chat 会话 1 + turn 1、简报 1；8101——真实库的只读副本（18 会话 / 6 任务 / 2 简报 / 2 资料 / 2 目录）。
- **真实库零写入、零新行**：唯一接触是 `mode=ro` 的 `.backup` 只读复制与 sources 的 `cp -R`；`settings.env` 只被 source 读取，密钥未打印、未入库。无需清理。
