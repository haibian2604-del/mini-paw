# AI 助手 · Chat 与 Task 开发计划

状态为产品范围已确认。日期为 2026-11-24。产品范围见 [PRD](../../product/mini-paw-prd.md)，现有聊天行为见 [AI 对话与 Prompt 模板设计](../specs/2026-11-23-chat-prompts-design.md)。

## 入口与产品边界

侧栏「AI 对话」改名为「AI 助手」。点击进入现有 Chat，页头使用两个并列入口 Chat 和 Task。Chat 继续使用原有会话、历史、模型选择、流式回答、停止、资料片段确认和 Prompt 模板。此前的 `#/chat` 链接继续使用。Task 使用 `#/task`，刷新或浏览器前进后退保持所选页签，两者在侧栏使用同一选中项。

Task 是按目标执行的 Agent。首版流程为「输入目标与确认材料 → 生成可审阅步骤 → 用户开始执行 → 按步骤报告进展 → 交付结果」。第一个验收场景是从用户选定的材料整理结论和行动清单。每个步骤使用目标、确认材料与此前步骤的输出。首版执行范围为模型分析和文本产出，延续此前对 Skills 的预设步骤及提示词编排定位。Shell、第三方写操作、自动发消息和通用工具接入另作需求评审。

Task 在页面打开期间运行。停止、导航离开导致断连或服务重启后，任务详情能查回已记录的状态和完成步骤。重新执行需由用户发起并重新确认材料，历史结果保留。

## 状态和接口草案

- Task 独立于 Chat 历史。任务存储目标、状态、模型标识、步骤标题及结果、最终结果和时间。确认的原始资料片段只随执行请求使用，任务历史保留文件名以供回查。
- 状态为 `planning`、`awaiting_confirmation`、`running`、`completed`、`failed`、`cancelled`。模型生成 1–3 个文本步骤，后端校验数量、标题和描述。审阅后的计划固定，执行始终针对持久化的这份计划。过期或模型配置被移除时返回可理解的错误。
- `POST /api/tasks/plan/stream` 接收 `request_id`、`goal` 和可选 `model_profile_id`，流式生成计划。计划阶段只发送任务目标，页面明确说明。已有请求 ID 返回原任务标识。
- `GET /api/tasks` 返回任务列表，`GET /api/tasks/{id}` 返回任务、步骤状态和结果。 `POST /api/tasks/{id}/run/stream` 接收已确认的 `sources`，仅对 `awaiting_confirmation` 状态原子启动一次。复用现有资料名、数量与长度约束。
- 沿用 `started`、`delta`、`completed`、`error` 的 SSE 基础约定，新增 `step_started` 和 `step_completed`，负载含从 1 开始的 `step_index`。整体完成后持久化，再发终止事件。各模型调用复用现有 90 秒和输出限制，步骤按顺序运行，整个任务期间占用同一个生成名额。最后一步应生成面向用户的完整交付结果。
- Task 复用 Chat 的模型配置解析、资料确认和通用生成保护。计划与运行阶段各自获取模型配置快照，执行前展示实际模型。服务启动时将遗留 planning、running 标为 interrupted 失败。请求断开后由流清理完成取消和生成名额释放。

## 开发任务

### T1 · 导航与模式切换

涉及 `web/src/features/workspace/navigation.ts`、`web/src/App.tsx`。增加 Task 页面入口，侧栏归属到原 Chat 路由，页签分别链接 `#/chat`、`#/task`。用可访问的导航链接表示当前页，沿用路由焦点规则。补页面测试或浏览器验收，覆盖旧 Chat 链接、默认 Chat、Task 直达、前进后退与现有聊天回归。独立提交。

### T2 · 任务记录与计划审阅

新增 `server/tasks/routes.py`、`server/tasks/repository.py`、`server/tasks/service.py`、`tests/test_tasks.py` 和下一连续编号 SQL 迁移，修改 `server/app.py`。先写测试，覆盖历史升级、计划结构不合法、重复请求 ID 与重启中断。实现计划流和查询接口。断言任务状态到达 awaiting_confirmation 时只持久化待审阅计划，尚未调用步骤。运行 `uv run pytest tests/test_tasks.py -q` 后提交。

### T3 · 执行、进度和停止

继续使用 T2 模块。先写测试验证同一任务仅启动一次、按序执行、每步能读到前一步输出、失败后停止后续步骤、原始材料不写库、取消释放生成名额，以及 Chat 正在生成时 Task 返回 409。实现执行流、步骤状态和结果持久化。上游内容按资料处理，模型输出仅作文本使用。运行 `uv run pytest -q` 后提交。

### T4 · Task 页面与整体验收

新增 `web/src/features/tasks/TaskPage.tsx`、`web/src/features/tasks/api.ts` 及对应测试。提供目标输入、计划审阅、确认材料、执行进度、停止、历史与结果。预览模式使用示例数据且请求计数为零。验证一个真实任务从输入到产出并重启回查，验证运行失败后可重新发起。使用测试材料跑完整过程，记录模型联调状态。运行 `pnpm --dir web exec vitest run`、`pnpm --dir web build` 后提交。

## 已确认的首版范围

1. 一级菜单使用「AI 助手」，点击默认进入 Chat，并以独立链接打开 Task。
2. Task 首版先做用户确认计划后执行的资料整理 Agent，执行范围限于已确认材料与文本产出。
3. Task 首版采用页面内执行。退出或服务关闭时可回查中断状态，后台持续运行与恢复在后续设计。
