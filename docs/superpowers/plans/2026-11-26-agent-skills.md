# Skills 管理与 Agent 调用开发计划

> 实施时按复选框逐项交付，使用 superpowers:executing-plans 或 superpowers:subagent-driven-development。当前交付为方案。

**目标**　将「资产库 → Skills / 工作流」建设为可管理的 Skill 库，用户可在 Agent 中选择一个 Skill，审阅计划并确认资料后执行。

**架构**　新增本地 SQLite Skill 记录及 FastAPI CRUD、Markdown 解析与导出接口。Agent 在生成计划时按 ID 固化 Skill，规划和每步执行都读取同一任务快照。前端复用现有选择器、弹窗、Markdown 展示及任务控制器。

**技术栈**　Python、FastAPI、SQLite、uv。React、TypeScript、shadcn/ui、Tailwind CSS、pnpm。实施导入解析时通过 uv 增加 PyYAML 并提交锁文件。

**需求依据**　[PRD](../../product/mini-paw-prd.md#skills-管理与-agent-调用) 与本次两轮确认。前置能力见 [角色预设计划](2026-11-25-agent-role-presets.md)。

## 已确认的产品设计

- Skill 保存名称、用途说明及 Markdown 指令正文。正文可描述处理步骤、输入要求和输出格式，支持创建、编辑、删除及单个 SKILL.md 导入导出。
- 用户在生成计划前手动选择一个 Skill，也可在 Skill 详情点击「在 Agent 中使用」。选择为可选项，可与角色预设同时使用。角色提供专业视角，Skill 提供任务方法及交付要求。
- Agent 根据目标与 Skill 生成具体计划，用户可审阅、编辑和选择步骤。Skill 在规划和每步执行中生效，首版用于处理用户确认的资料并生成文本结果。
- 生成计划时保存名称和正文快照。之后编辑或删除 Skill 仅影响新任务，待执行任务及历史可回查原 Skill。
- SKILL.md 顶部使用 name、description 元数据，后面为 Markdown 正文。先预览再确认导入，重名时用户选择覆盖或另存。引用脚本、附件或其他文件的内容需提示补充。

## 本方案补充的实施取值

以下由架构规划补齐，验收以这些取值为准。

- 沿用 Agent 当前的 1–3 步计划，以及执行前确认 1–4 份资料的要求。Skill 描述更长流程时，由 Agent 合并为最多三步，用户可在审阅阶段调整。
- 新任务默认不选 Skill。在生成前可查看完整正文，点击生成即确认本次目标、角色指令及 Skill 正文随模型请求发送。资料片段继续在确认执行后发送。
- 名称去除首尾空白后 1–60 字符，用途说明 1–500 字符，正文 1–12000 字符且至少一个非空白字符。名称按去首尾空白后的原文精确去重。正文仅统一 CRLF 为 LF，保存 Markdown 缩进。
- 导入单个 UTF-8 文件，允许 BOM，最大 64 KiB。预览和保存都由服务端校验。支持文本型 YAML name、description，其他键在预览中提示并在导出时省略。无头部、头部未闭合、非文本字段、重复键或非法 YAML 返回明确错误。导出使用 UTF-8、LF，下载文件名固定 SKILL.md。
- 预览始终显示「本次导入仅包含此文件正文，引用的脚本、附件和其他文件需要补充为当前任务资料」。用户可先编辑正文再保存，执行时继续使用资料选择与确认流程。
- 角色可指导风格，Skill 决定本次方法与输出约定。两者冲突时，系统提示要求优先采用 Skill 的具体交付要求。系统保留结构格式和执行边界，状态、来源及步骤限制由服务端校验。
- 从历史重新发起时目标沿用现有流程，Skill 回到未选择状态，用户主动选择当前版本。生成中及待执行任务的 Skill 由快照固定，更换 Skill 需重新生成计划。

## 数据模型与模块边界

| 所属 | 字段或职责 |
| --- | --- |
| skills 表 | id（UUID）、name（唯一）、description、body、created_at、updated_at，时间沿用项目 UTC 格式 |
| tasks 新增可空列 | skill_name、skill_description、skill_body。旧任务三列为空，任务与 skills 无外键依赖 |
| server/skills/repository.py | 本地 CRUD，复用 connect、now 和短事务，依靠数据库唯一约束处理并发重名 |
| server/skills/markdown.py | parse_skill_markdown(text: str) 返回 name、description、body、warnings，render_skill_markdown(skill: dict) 返回 str |
| server/skills/routes.py | 输入校验、CRUD、导入预览、文件导出及明确错误 |
| server/tasks/ | 创建时固化 Skill，组装规划和执行消息，返回历史名称和详情快照 |
| web/src/features/skills/ | Skill API、列表详情、编辑导入弹窗，供菜单与 Agent 选择入口复用 |

创建任务时，在同一短事务中按 skill_id 读取记录并保存快照，以实际提交时的版本为准。预览后被修改时，计划审阅页展示实际快照全文。请求指定的 Skill 已删除则返回 404，不创建任务或启动流。导入覆盖只更新用户明确选择的目标 ID，名称冲突返回 409 并保留草稿。保存失败时沿用原记录。

计划消息新增单独的 skill 上下文字段，包含 name、description、body。角色字段继续独立传递。执行从任务快照读取相同内容，资料及前序输出仍作为资料传入。无 Skill 时保持现有消息结构。Skill 中的路径和链接按正文呈现，获取补充资料继续走用户操作。

## API 契约

定义 SkillInput 为 name、description、body，Skill 为 SkillInput 加 id、created_at、updated_at。

| 接口 | 输入及结果 |
| --- | --- |
| GET /api/skills | 200，{items: Skill[]}，按 updated_at 降序、id 作为并列排序项 |
| GET /api/skills/{id} | 200，Skill。未知 ID 返回 404 |
| POST /api/skills | SkillInput，201，Skill |
| PUT /api/skills/{id} | 完整 SkillInput，200，Skill。用于编辑或用户明确确认的覆盖 |
| DELETE /api/skills/{id} | 204，空响应。未知 ID 返回 404 |
| POST /api/skills/import/preview | {content: string}，200，{skill: SkillInput, warnings: string[], conflict: {id, name} 或 null}。预览只解析和查询 |
| GET /api/skills/{id}/export | 200，text/markdown，Content-Disposition 为 attachment，文件名 SKILL.md |
| POST /api/tasks/plan/stream | 增加可选 skill_id，执行中使用快照，既有 SSE 事件保持兼容 |
| GET /api/tasks | 每条任务新增 skill_name，可空 |
| GET /api/tasks/{id} | 新增 skill_name，以及 skill_snapshot，后者为 {name, description, body} 或 null |

预览确认后使用已有 POST 或 PUT 保存 SkillInput。另存要求用户填写不同名称。UUID 格式或内容非法返回 422，名称冲突 409，超出文件字节上限返回 413。统一沿用本机 Host/Origin 校验、128 KiB 请求限制和项目错误结构，Skill 与任务快照响应使用 no-store。静态导入路由先于动态详情路由注册。

导入元数据用基于 PyYAML SafeLoader 的受限解析，校验根节点为映射且所有键和值都是字符串，并拒绝重复键、锚点和别名。导出使用 safe_dump 并只写 name、description，正文逐字保留规范化后的文本。解析头部使用明确的行分隔符。官方说明了 SafeLoader 对可构造对象的限制。[PyYAML 文档](https://pyyaml.org/wiki/PyYAMLDocumentation)

## 页面与现有入口

- Skills 菜单保留 #/assets/skills，列表显示名称、用途说明，详情展示正文与编辑、删除、导出和「在 Agent 中使用」。新建及导入入口放在列表顶部。弹窗覆盖加载、校验、空列表、失败、重名和取消状态。
- Agent 在角色选择附近增加单 Skill 选择器和「查看 Skill」入口。审阅、执行及结果区域展示快照名称，并可展开快照正文。Skill 列表失败时允许无 Skill 继续，指定 Skill 失效后提示重选，由用户重新提交。
- 「在 Agent 中使用」通过 sessionStorage 仅传待选 ID，进入 #/task 后由服务端查询当前记录。消费后清除临时键。当前有未提交草稿时只切换 Skill、保留目标和角色。已有计划时先提示重新开始，用户确认后再创建草稿。保留现有离开页面和取消生成确认。
- 将三张硬编码工作流转为初始化 Skill，分别保存资料验收、架构分析、简历与 JD 对照的方法及输出约定。使用一次性迁移初始化，删除后继续尊重用户删除状态。菜单和 Agent 读取同一 Skill 数据源，工作流卡片选择本次 Skill。原有目标预填与按标签推荐角色的行为通过这三个初始化 ID 的映射保留，用户显式选定角色优先。
- 预览模式采用静态 Skill 示例，禁用写入与真实模型调用，零 API 请求。Markdown 展示沿用已有安全渲染方式，链接需要用户主动打开。

## 重点复核场景

- 导入文件含非法编码或复杂 YAML，Task 2 测试要求校验失败且无写入。
- 多窗口覆盖同名或删除选中项，Task 1 和 Task 4 测试要求保留草稿并提示用户重新选择。
- 生成计划后 Skill 已更新或删除，Task 3 测试要求重启后仍使用任务快照。
- 已有目标或正在执行时从菜单选用 Skill，Task 4 浏览器验收要求保留草稿并确认重新开始。
- 角色与 Skill 的交付要求冲突，Task 3 假模型测试要求消息包含明确的优先规则，Task 4 真实模型验收检查实际输出。

## 实施顺序

### Task 1 · Skill 持久化、CRUD 与初始化

**文件**　新增 server/skills/__init__.py、repository.py、routes.py、tests/test_skills.py、server/storage/migrations/016_skills.sql，修改 server/app.py 注册路由。实施时检查迁移编号，使用下一个可用编号。

- [ ] 添加 CRUD、重名并发、空白及长度限制、未知 ID、删除空响应、重启回读测试。用带旧任务的 v15 数据库升级，断言旧任务可查、快照为空、初始化 Skill 各一条，再次启动无重复、删除后不恢复。
- [ ] 执行 uv run pytest tests/test_skills.py，确认新接口测试因实现缺失失败。
- [ ] 实现 Skill CRUD 及迁移。同步受影响的迁移测试断言，包括 test_app.py、test_brief_history.py、test_career_upgrade.py、test_chat_history.py、test_tasks.py、test_task_role_presets.py。当前部分断言为 14、部分为 15，按实际迁移最终版本校准。
- [ ] 执行 uv run pytest tests/test_skills.py tests/test_app.py tests/test_brief_history.py tests/test_career_upgrade.py tests/test_chat_history.py tests/test_tasks.py tests/test_task_role_presets.py，通过后仅提交本任务文件。

### Task 2 · SKILL.md 导入预览与导出

**文件**　新增 server/skills/markdown.py、tests/test_skill_markdown.py，修改 server/skills/routes.py、pyproject.toml、uv.lock。

- [ ] 添加测试覆盖中文、BOM、CRLF、多行 YAML 描述、空白正文、重复键、非字符串字段、锚点别名、自定义对象标签、非法 UTF-8、64 KiB 上下边界及未知键提示。断言导出后再导入保持三个业务字段一致、预览无写入、重名覆盖更新指定记录且失败保持原内容。
- [ ] 执行 uv run pytest tests/test_skill_markdown.py，确认因解析器或接口缺失失败。
- [ ] 用 uv 管理解析依赖，按契约实现解析、预览、导出，校验文件字节数后再解析。前端用严格 UTF-8 解码，读取或解码失败须明确提示，服务端接收 JSON 内容再次校验编码和大小。
- [ ] 执行 uv run pytest tests/test_skill_markdown.py tests/test_skills.py，通过后提交本任务文件与锁文件。

### Task 3 · Agent 按快照使用 Skill

**文件**　修改 server/tasks/repository.py、routes.py、service.py、tests/test_tasks.py。消费 Task 1 定义的 skills 记录。

- [ ] 添加假模型消息捕获测试，证明 Skill 与角色一起进入规划和全部步骤。规划后编辑、删除 Skill 并重启，继续执行仍使用原快照。覆盖无 Skill、旧任务、失效 ID、重复 request_id、取消、步骤编辑、生成互斥、资料未确认及快照详情回查。
- [ ] 执行 uv run pytest tests/test_tasks.py，确认新用例因 skill_id 或快照缺失失败。
- [ ] 扩展 create_task 读取并保存 Skill，build_plan_messages 与 build_step_messages 新增可选 skill 参数，plan_stream 与 start_run_stream 从任务读取。执行请求沿用资料和步骤字段。任务公开序列化分别返回列表名称及详情快照，原始资料片段继续仅在执行请求中使用。
- [ ] 执行 uv run pytest tests/test_tasks.py tests/test_skills.py，通过后提交本任务文件。

### Task 4 · Skill 菜单、导入编辑与 Agent 接线

**文件**　新增 web/src/features/skills/api.ts、SkillsPage.tsx、SkillDialog.tsx 及对应测试。修改 web/src/App.tsx、features/assistant/Workflows.tsx、features/tasks/api.ts、taskFlow.ts、TaskPage.tsx 和对应测试。必要的 Skill 选择展示放在同目录独立组件。

- [ ] 添加测试覆盖 CRUD 失败保留表单、导入预览取消无写入、重名覆盖与另存、导出可回读、菜单选用传 ID、Agent 可不选或选择一个 Skill、审阅快照、失效重选及预览零请求。控制器测试验证 Skill ID 只随计划提交，执行使用任务快照。浏览器验收补充弹窗键盘、文件选择和下载、跨页草稿保护及多窗口删除场景。
- [ ] 执行 pnpm --dir web exec vitest run src/features/skills src/features/tasks，确认新增用例失败。
- [ ] 按页面方案接线，复用既有 Dialog、选择器及 Markdown 渲染。统一更新计划阶段外发说明，显示本次角色与 Skill，保留模型选择和资料确认流程。
- [ ] 执行 pnpm --dir web exec vitest run，再执行 pnpm --dir web build，通过后提交本任务文件。

## 验收与交付

1. 从 Skills 菜单新建或导入「简历与 JD 对照」，查看正文，再导出并重新预览，名称、用途和正文一致。重名时可覆盖或另存，取消导入无记录变化。
2. 点击「在 Agent 中使用」，确认所选 Skill，选用求职顾问角色，填写目标，生成并审阅最多三步计划。选择 JD 和简历片段并确认执行，完成后可查回原 Skill 正文与角色名称。
3. 生成计划后在另一窗口编辑或删除 Skill，重启服务再执行该任务，假模型捕获的指令仍为原快照。新任务使用当前记录，旧任务继续可回查。
4. 验证未知 Skill、网络错误、模型失败、取消及空列表反馈。Skill 正文里的链接、命令或路径需由用户主动处理，Agent 仍只处理确认的资料。
5. 发布前执行 uv run pytest、pnpm --dir web exec vitest run、pnpm --dir web build。再以测试资料走一次真实模型与浏览器流程，记录在 docs/testing/2026-11-26-agent-skills-acceptance.md，区分假模型传参验证和真实输出验收。

本计划中的输入上限、三步约束、初始化映射和重新发起默认选择由架构规划补齐。当前只核对了源码和文档，任务复选框与验收结果均待后续实施。
