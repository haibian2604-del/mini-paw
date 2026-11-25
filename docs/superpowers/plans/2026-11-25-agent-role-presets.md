# AI 助手 · Agent 角色预设开发计划

> 实施时可使用 `superpowers:subagent-driven-development` 或 `superpowers:executing-plans` 逐项交付。复选框用于跟踪未来实施进度。

**目标**　用户可以创建、编辑和删除角色预设，在 Agent 中选用角色生成计划，并以同一角色执行审阅后的任务。

**架构**　继续使用 `server/tasks/` 和 `web/src/features/tasks/`。可编辑的预设存于本地 SQLite，创建任务时固定角色名称和指令，规划与执行共用这份任务快照。

**技术栈**　Python、FastAPI、SQLite、uv。React、TypeScript、shadcn/ui、Tailwind CSS、pnpm。

**需求依据**　[PRD 的 Agent 角色预设需求](../../product/mini-paw-prd.md#ai-助手--agent-角色预设)。任务流程沿用 [Chat 与 Task 开发计划](2026-11-24-ai-assistant-chat-task.md)。

## 已确认范围

- 「AI 助手」默认进入 Chat。第二个页签显示为 Agent，保留 `#/task` 和现有任务接口及历史链接。Chat 继续使用现有聊天流程。
- 在新建任务中管理预设，每个预设包含角色名称和角色指令。例如「求职顾问」可要求模型比对岗位与简历，指出证据缺口并给出修改建议。
- 生成计划前可以选用预设。每个新任务默认显示「不使用角色预设」，沿用现有计划和执行行为。模型继续使用页面现有选择和回退规则。
- 角色指令用于规划及每一个执行步骤。用户审阅计划时可看到本次角色，仍需确认资料和步骤后才可执行。现有 Agent 能力范围为文本规划、分析与产出。

## 数据、接口和交互设计

### 本地存储与任务快照

- 新建 `task_role_presets` 表。字段为 `id`（服务端生成的 UUID）、`name`、`instructions`、`created_at`、`updated_at`（沿用现有 UTC 时间格式）。名称和指令去除首尾空白后必填，名称 1–60 字符，指令 1–4000 字符。名称按去空白后的文本精确去重，更新时允许保留原名。
- `tasks` 增加可空的 `role_name`、`role_instructions`。创建任务时在同一短事务内按 ID 读取预设并写入快照。两列随任务固定，任务与预设间无外键。编辑或删除只影响之后创建的任务，旧任务的两列默认为空。
- 审阅、结果与历史显示 `role_name`。历史和详情接口只增加这一项，快照指令由服务端内部读取。点击「重新发起」时沿用现有目标预填流程，角色回到「不使用角色预设」。

### API 契约

| 接口 | 输入 | 成功结果 |
| --- | --- | --- |
| `GET /api/tasks/role-presets` | 无 | 200，`{items: RolePreset[]}`，按创建时间降序、ID 作为并列排序项 |
| `POST /api/tasks/role-presets` | `{name, instructions}` | 201，完整 `RolePreset` |
| `PUT /api/tasks/role-presets/{id}` | `{name, instructions}` | 200，更新后的完整 `RolePreset` |
| `DELETE /api/tasks/role-presets/{id}` | 无 | 204，无响应正文 |
| `POST /api/tasks/plan/stream` | 现有字段加可选 `role_preset_id` | 现有 SSE，创建任务时固化角色 |
| `POST /api/tasks/{id}/run/stream` | 现有资料、步骤和模型字段 | 现有 SSE，服务端读取已保存的角色快照 |
| `GET /api/tasks`、`GET /api/tasks/{id}` | 现有参数 | 每条任务增加 `role_name: string \| null` |

`RolePreset` 由本地存储列定义。预设接口沿用本机请求校验与错误结构，设置 `Cache-Control: no-store`。空白、超长输入或无效 UUID 返回 422，重名返回 409，更新、删除或使用已不存在的 ID 返回 404。计划提交遇到失效角色时，在开启流、占用生成名额或创建任务前返回错误。既有重复请求仍按 `request_id` 处理。静态列表路由先于 `GET /api/tasks/{task_id}` 注册。

### 模型数据流与页面行为

- 有角色时把角色指令作为单独的用户级上下文字段传给模型，内置系统指令明确角色可指导分析方法和交付风格。规划仍由服务端解析并校验 1–3 步的结构，执行仍由服务端检查任务状态、所选步骤与资料。无角色时复用现有模型消息。角色名称用于页面展示。
- 计划阶段的模型调用发送目标和选定的角色指令，资料片段在用户确认执行后才发送。页面在生成前说明这一路径，并提示角色指令随所选模型请求发送。预设管理仅操作本机数据。任务只记录原有资料名称，资料片段仍仅用于本次执行请求。
- 在新建任务表单的模型选择附近放置「角色预设」下拉框和「管理角色」入口。管理弹窗支持新建、编辑和确认删除。新建成功后选中该角色，编辑保留选中项，删除当前项后回到默认项。错误时保留填写内容。列表读取失败时显示重试入口，默认无角色的任务仍可发起。
- 其他页面已删除所选角色时，当前窗口收到 404 后应刷新列表并提示「所选角色已删除，请重新选择」。由用户再次提交计划。生成计划和执行期间锁定角色变更。预览模式使用示例数据，角色管理入口处于只读状态，页面零网络请求。

## 开发任务

### 1. 角色预设 CRUD 与数据库升级

**文件**　新增 `server/storage/migrations/013_task_role_presets.sql`、`server/tasks/role_presets.py`、`tests/test_task_role_presets.py`。修改 `server/tasks/routes.py` 及版本断言所在的 `tests/test_app.py`、`tests/test_brief_history.py`、`tests/test_career_upgrade.py`、`tests/test_chat_history.py`、`tests/test_tasks.py`。如实施时已有更新迁移，使用下一个可用编号。

- [ ] 写预设接口与升级测试，固定创建、重启回读、改名、删除、重名 409、空白及超长 422、未知 ID 404、删除空响应和无缓存响应。用含任务的 v12 数据库验证升级后任务仍可查询，新列为空。
- [ ] 运行 `uv run pytest tests/test_task_role_presets.py`，确认新测试因接口或迁移尚不存在而失败。
- [ ] 按契约完成迁移、预设查询及写入、静态路由。数据库以唯一约束处理并发重名。CRUD 返回内容沿用项目本机请求和错误处理。
- [ ] 运行 `uv run pytest tests/test_task_role_presets.py tests/test_app.py tests/test_brief_history.py tests/test_career_upgrade.py tests/test_chat_history.py tests/test_tasks.py`，要求全部通过，再提交本任务文件。

### 2. 固化角色并接入规划与执行

**文件**　修改 `server/tasks/routes.py`、`server/tasks/repository.py`、`server/tasks/service.py`、`tests/test_tasks.py`。

- [ ] 增加测试，用捕获消息的假模型证明规划及每个执行步骤收到相同指令。生成计划后编辑再删除预设，重建应用实例后执行该计划，核对原角色仍生效。验证旧任务、无角色请求、已删除角色、重复请求、状态与资料确认约束。断言计划消息没有资料片段，任务查询和 SSE 事件结构均无快照指令字段，数据库未持久化原始资料片段。
- [ ] 运行 `uv run pytest tests/test_tasks.py`，确认新增角色用例失败。
- [ ] 计划请求新增可选 ID。调整 `create_task` 固化名称和指令，`build_plan_messages` 和 `build_step_messages` 接收可空的 `role_instructions`，分别由 `plan_stream` 和 `start_run_stream` 转交同一快照。执行请求不新增角色字段，读取与展示契约见上表。
- [ ] 运行 `uv run pytest tests/test_tasks.py tests/test_task_role_presets.py`，要求全部通过，再提交本任务文件。

### 3. Agent 页面与角色管理

**文件**　新增 `web/src/features/tasks/RolePresetDialog.tsx`。修改 `web/src/features/tasks/` 下的 `api.ts`、`taskFlow.ts`、`TaskPage.tsx` 及对应页面和控制器测试，修改 `web/src/features/workspace/` 下的 `assistantTabs.tsx`、`navigation.ts`、`assistantTabs.test.ts`。

- [ ] 添加导航、页面与控制器测试。检查 `#/task` 对应 Agent、Chat 仍为默认入口、预览零请求、角色可留空、选中 ID 仅随计划发送、待审阅和历史显示快照名称。覆盖当前选择删除后复位、接口错误后保留表单数据及重新发起时默认无角色。
- [ ] 运行 `pnpm --dir web exec vitest run src/features/tasks src/features/workspace/assistantTabs.test.ts`，确认新增交互断言失败。
- [ ] 接入角色列表及管理弹窗，复用现有 Dialog、选择器和表单组件。在任务控制器中传递可选的预设 ID。更新用户可见名称和外发说明，保持 `#/task` 路由以及现有工作流卡片跳转逻辑。
- [ ] 重跑指定 Vitest 用例并执行 `pnpm --dir web build`，要求全部通过。在本机逐项执行以下验收，记录结果，再提交本任务文件。

## 整体验收

| 场景 | 通过标准 |
| --- | --- |
| 导航和兼容 | 「AI 助手」默认进入 Chat。Agent 页签、`#/task` 直达和工作流卡片均进入原任务页面。 |
| 角色管理 | 新建「求职顾问」，刷新后仍可选用。可编辑并删除，重名、空白或超长字段显示明确错误，预览模式无 API 请求。 |
| 使用角色 | 选中角色后生成计划，审阅时看到角色名称。确认资料和步骤后执行，并在结果与历史中查看该角色。 |
| 快照一致性 | 生成计划后，在另一个窗口编辑并删除该预设。重启服务并打开待执行任务，仍以创建时的指令执行，历史显示原名称。 |
| 可选角色与权限 | 新任务可直接用默认项，旧任务可正常回查。失效角色提交会提示重选。角色指令无法跳过用户确认、访问额外资料或调用工具。 |

发布前运行 `uv run pytest`、`pnpm --dir web exec vitest run` 和 `pnpm --dir web build`。用本地测试资料走完一次真实模型流程，检查角色是否影响输出以及模型对计划结构的遵循情况。使用假模型验证准确传参，真实模型输出仍须验收。角色指令可能被模型复述在输出中，编辑界面应提示避免填写密钥。
