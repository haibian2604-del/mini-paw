# AI Chat and Prompt Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付可恢复的本地多轮对话、当前轮确认的资料上下文和可复用 Prompt 模板。

**Architecture:** 在现有 FastAPI 与 SQLite 内增量增加会话、轮次和模板。复用模型配置快照、单生成名额、SSE 解码和资料预览。界面复用 shadcn/ui 与现有安全 Markdown。

**Tech Stack:** Python、uv、FastAPI、sqlite3；React、TypeScript、Vite、pnpm、shadcn/ui、Tailwind CSS。

**Spec:** [详细设计](../specs/2026-11-23-chat-prompts-design.md) · [PRD](../../product/mini-paw-prd.md) · [上下文决策提案](../../adr/0001-local-chat-context.md)

## Global Constraints

- 单人本机访问。继承 Host、Origin、128 KiB 请求体限制和现有模型设置。
- 每条问题最多 4,000 字符，每轮最多四份已确认材料、每份最多 4,000 字符。默认仅使用最近十个成功轮次。
- 沿用 90 秒总生成时限、32,000 字符输出限制和与简报、简历建议共用的单生成名额。
- 成功消息可落库。资料片段只在当次生成内存存在，来源名称用于本地回查。保留成功助手消息作为后续上下文的行为需在确认区明确。
- 现有 schema 为版本 2，新增迁移使用 003 和 004。执行前先核对最新迁移序号，如其他任务已占用则顺延，保留连续性。
- 每项验证后独立本地提交，仅暂存任务文件。设计仍需评审，当前任务交付止于规划。

## Review Focus

- 升级与失败回滚后旧简报、岗位、简历和提醒仍可读取（C1）。
- 取消与模型失败释放共享名额，running 轮次在重启后可识别（C2）。
- 接收提交后断流，重复 request_id 能查回同一轮次且无重复调用（C2）。
- 资料原片段不写库、不自动带入下一轮，失败轮次不进入上下文（C2）。
- 用户未发送的草稿、模板选择、中文输入法确认和会话切换行为可恢复且符合提示（C3、C4）。

---

### C1 · 会话持久化与历史接口

**Files:** 创建 server/storage/migrations/003_chat.sql、server/chat/repository.py、server/chat/routes.py、tests/test_chat_history.py。修改 server/app.py。

**Interfaces:** repository 提供 create_session(db_path, title) -> dict、get_session(db_path, session_id) -> dict | None、list_sessions(db_path) -> list[dict]、interrupt_running(db_path) -> None。路由实现设计中的 sessions GET、POST、PATCH，详情返回 turns。

- [ ] 写升级与 CRUD 用例。断言 v2 数据副本升级后旧记录逐字一致，重复迁移数据不变，未知会话 404，标题为空或超过 120 字符为 422，PATCH 标题保留轮次。
- [ ] 执行 `uv run pytest tests/test_chat_history.py -q`，确认失败原因对应尚缺接口或迁移。
- [ ] 创建迁移与 repository，复用 connect 和 migrate，在应用启动恢复遗留 running 轮次。注册路由并维护 UTC 时间及外键。
- [ ] 执行同一测试命令，要求全通过。读取已有简报与岗位接口验证升级兼容。
- [ ] 暂存上述文件，提交 `feat: persist local chat history`。

### C2 · 多轮模型流、附件边界与取消

**Files:** 创建 server/chat/service.py、tests/test_chat_stream.py。修改 server/chat/routes.py、server/chat/repository.py。

**Interfaces:** service.build_chat_messages(completed_turns: list[dict], text: str, sources: list[dict]) -> list[dict[str,str]]，只取最后十个成功轮次；生成入口 POST /api/chat/sessions/{id}/stream，负载 request_id、text、sources。新增 repository.create_turn、finish_turn、get_turn_by_request，签名沿用现有 repository 的 db_path 优先风格，返回设计规定的轮次字段。

- [ ] 写测试断言第二轮含第一轮消息，11 轮历史仅取末十轮，failed/cancelled 排除。模拟模型检查仅本轮附材料、后续不附原片段，并检查数据库不存在附件原文。
- [ ] 写同 request_id 再次提交返回 409 和已有轮次 ID 的用例，模型调用计数断言为 1。覆盖模型异常、总超时、输出超限、客户端取消、成功持久化后发送 completed、断流后详情回查。
- [ ] 执行 `uv run pytest tests/test_chat_stream.py -q` 确认缺失行为失败，再实现服务与路由。复用 model_deltas、event、GenerationResponse 和 app.state.model_stream；初始化与释放共用 generation_busy。文本使用 text，文件名称只用于本地历史。
- [ ] 断开流时以受屏蔽的清理保存终止状态。模型失败先写失败再发 error；数据库提交失败时避免发 completed，且确保释放名额。新增对应故障注入用例。
- [ ] 执行 `uv run pytest tests/test_chat_history.py tests/test_chat_stream.py -q` 全通过，提交 `feat: stream bounded multi-turn chat`。

### C3 · 对话页面和资料确认

**Files:** 创建 web/src/features/chat/ChatPage.tsx、web/src/features/chat/ChatPage.test.tsx、web/src/features/chat/api.ts。修改 web/src/App.tsx、web/src/features/workspace/navigation.ts，按需复用 BriefPages 的安全正文展示。

**Interfaces:** ChatPage({preview}: {preview:boolean})。消费 sessions 接口、ConfirmedSource、readBriefEvents；前端为每次显式发送生成 request_id。started.id 指向轮次，completed 后重新读取详情。

- [ ] 写界面测试，断言历史加载、新会话、正文增量、停止、失败草稿保留和断流后状态查询。使用已完成且生成提示包含资料内容的回答，检查下一轮发送前显示上下文说明。
- [ ] 执行 `pnpm --dir web exec vitest run src/features/chat/ChatPage.test.tsx` 确认待实现行为失败。实现会话列表、标题编辑、输入和资料选择。历史显示失败、取消的状态，重试创建新 request_id。
- [ ] 会话切换或离开时有运行中请求则弹出确认，取消离开保留页面，确认离开才中止。中文输入法确认不触发快捷发送，始终保留显式发送按钮。来源选择变化使旧资料确认失效。
- [ ] 执行同一前端测试，要求全通过。浏览器用键盘完成一轮选材确认及发送，375px 和 1440px 检查输入框、会话列表和正文。预览模式请求计数必须为 0。
- [ ] 提交 `feat: add contextual chat workspace`。

### C4 · Prompt 模板管理与复用

**Files:** 创建 server/storage/migrations/004_prompts.sql、server/prompts/routes.py、server/prompts/repository.py、tests/test_prompts.py、web/src/features/prompts/PromptPage.tsx、web/src/features/prompts/PromptPage.test.tsx。修改 server/app.py、web/src/App.tsx、web/src/features/workspace/navigation.ts、web/src/features/chat/ChatPage.tsx。

**Interfaces:** /api/prompts 的 GET、POST，/api/prompts/{id} 的 PATCH、DELETE。字段 name 1–120 字符、content 1–4,000 字符、tags 最多 10 个且每个 1–30 字符，空白和重复标签规范化。PromptPage({preview})；对话选择模板后填入草稿，由用户编辑并确认发送。

- [ ] 后端用例断言 CRUD、标签与名称搜索、非法长度、模板修改后历史 user_text 不变、删除后已发送对话仍可查。前端用例断言修改脏草稿前确认，拒绝覆盖时原内容保留。
- [ ] 分别运行 `uv run pytest tests/test_prompts.py -q` 与 `pnpm --dir web exec vitest run src/features/prompts/PromptPage.test.tsx`，确认红灯来自尚缺行为。
- [ ] 实现模板存储、路由和界面，模板作为消息草稿带入，使用模板本身不会自动发送。激活 Prompt 菜单，预览使用示例。
- [ ] 执行 `uv run pytest -q`、`pnpm --dir web exec vitest run`、`pnpm --dir web build`。再用真实模型与合成资料验证两轮对话、模板草稿、取消、保存设置后新轮次生效、重启回查，记录真实执行结果至 docs/testing/2026-11-23-chat-prompts-acceptance.md。
- [ ] 提交 `feat: manage reusable prompt templates`。真实端点不可用时保留云端验收待完成状态。

## 交付与后续

C1—C4 完成后形成独立功能版本。GitHub、聚合消息、工作流和其他资产各自使用独立计划，待连接授权与工作流细节确定后进入实施，避免在本计划预建未使用的调度器或插件系统。
