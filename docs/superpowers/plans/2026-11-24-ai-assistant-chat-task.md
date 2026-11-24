# AI 助手 · Chat 与 Task 开发计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

状态为产品范围已确认、计划已细化。日期为 2026-11-24。产品范围见 [PRD](../../product/mini-paw-prd.md)，现有聊天行为见 [AI 对话与 Prompt 模板设计](../specs/2026-11-23-chat-prompts-design.md)。

**Goal:** 把「AI 对话」升级为「AI 助手」，在现有 Chat 之外增加按目标执行的 Task：用户输入目标、审阅模型生成的 1–3 步计划、确认材料后开始执行，按步骤查看进展并取得最终结果。

**Architecture:** 后端新增 `server/tasks/`（迁移 005、仓储、服务、路由），完全复用 Chat 的模型档案解析、`ConfirmedSource` 校验、`model_deltas`、`GenerationResponse` 与共享生成名额。前端新增 `web/src/features/tasks/`，沿用「纯控制器 + 薄组件 + 静态测试」模式；页签是真实 hash 链接，前进后退天然保持。Task 流有独立 SSE 解析器（briefs 解析器遇未知事件会抛错，不得改动）。

**Tech Stack:** Python、uv、FastAPI、sqlite3；React、TypeScript、Vite、pnpm、shadcn/ui、Tailwind CSS、Vitest（无 jsdom）。

**Spec:** [PRD](../../product/mini-paw-prd.md) · [聊天设计](../specs/2026-11-23-chat-prompts-design.md)（Task 复用其模型/资料/生成保护约定）

## 入口与产品边界

侧栏「AI 对话」改名为「AI 助手」，路由仍为 `#/chat`。页头两个并列页签 Chat（`#/chat`）与 Task（`#/task`），侧栏对两者使用同一选中项。Chat 行为不变。Task 首版流程：输入目标与确认材料 → 生成可审阅步骤 → 用户开始执行 → 按步骤报告进展 → 交付结果。执行范围限于模型分析与文本产出；Shell、第三方写操作、自动发消息和通用工具接入不在本计划。

Task 在页面打开期间运行；停止、断连或服务重启后，任务详情能查回已记录的状态和完成步骤。重新执行由用户发起并重新确认材料，历史结果保留。

## Global Constraints

- 现有个人 Mac、本机单用户范围。继承 Host、Origin、128 KiB 请求体限制。
- 沿用 `MODEL_TIMEOUT = 90`、`MAX_OUTPUT = 32_000`（经 `model_deltas` 生效）与共享单生成名额 `app.state.generation_busy`。步骤按顺序运行。
- 资料约束与 Chat 一致：每轮最多四份、每份片段最多 4,000 字符、`source_id` 形如 `S1`–`S4`、名称唯一。确认的原始资料片段只随执行请求使用、**不写库**；任务历史只保留文件名（`source_names_json`）。
- 任务状态：`planning`、`awaiting_confirmation`、`running`、`completed`、`failed`、`cancelled`。服务启动时遗留的 `planning`/`running` 标为 `failed` + `error_code='interrupted'`。
- 计划：模型输出 1–3 个步骤，每步 `title`（strip 后 1–120 字符）与 `description`（strip 后 1–2,000 字符）。后端校验数量、结构与长度，不合法 → 502 `plan_invalid`。审阅通过的计划**固定不变**，执行始终针对持久化的这份计划。
- 计划阶段只向模型发送任务目标（不发资料）；执行阶段每个步骤都能读到目标、确认材料与此前步骤的输出。上游内容按资料处理，模型输出仅作文本使用。
- 模型配置：`model_profile_id` 省略或 `null` 用默认模型；指向不存在的档案 → 422 `http_422`（沿用 `resolve_chat_model`）；配置不完整 → 503 `model_not_configured`；名额被占 → 409 `generation_busy`。计划与执行各自取配置快照，任务记录保存当次 `model_id`。
- 迁移序号：现有最新为 `004_prompts.sql`（已核对），本计划新增 `005_tasks.sql`。既有测试中 `user_version == 4` 的断言随迁移顺延为 `5`。
- 所有时间戳为 UTC ISO（复用 `server.briefs.repository.now`）。路由/仓储写法沿用 `server/chat/`（`db_path` 首参、`closing(connect(...))` + `with connection`）。
- 每项验证后独立本地提交，仅暂存任务涉及文件。

## Review Focus

- 计划流在模型输出途中断开：任务不得停在 `planning`，也不得留下半截计划（T2）→ `test_plan_stream_disconnect_marks_cancelled_and_releases_slot`。
- 模型给出结构不合法的计划（步骤数 0 或 4、缺标题、超长描述、非 JSON）：返回可理解的 502，任务标 `failed`，名额释放（T2）→ `test_plan_invalid_*` 参数化。
- 执行中某一步失败：后续步骤不再执行，已完成步骤的结果保留可回查，名额释放（T3）→ `test_step_failure_stops_remaining_steps`、`test_disconnect_cancels_run_and_releases_slot`。
- 同一任务被重复启动、或处于错误状态时启动：第二次及错误的启动被 409 拒绝且不触模型（T3）→ `test_run_starts_only_once_from_awaiting_confirmation`。
- 原始资料片段不出现在数据库任何列；Chat 正在生成时 Task 返回 409（T3）→ `test_sources_never_persisted`、`test_run_rejected_while_chat_generating`。
- 旧 `#/chat` 链接、默认 Chat、Task 直达、前进后退与现有聊天回归；预览模式零请求（T1、T4）→ `assistantTabs.test.ts`、`TaskPage.test.tsx`。

---

### Task 1: 导航与页签切换（T1）

**Files:**
- Create: `web/src/features/workspace/assistantTabs.ts`、`web/src/features/workspace/assistantTabs.test.ts`
- Modify: `web/src/features/workspace/navigation.ts`、`web/src/App.tsx`

**Interfaces:**
- Consumes: `navigation.ts` 的 `getPage`；App.tsx 的 hash 路由、`aria-current` 高亮与路由焦点规则。
- Produces（Task 4 依赖）:
  - `navigation.ts`：`/chat` 条目改名为「AI 助手」，`description: "与助手对话，或交给它按目标执行任务。"`；新增 `{ path: "/task", icon: ListChecks, name: "Task", ready: true, description: "输入目标，审阅步骤后执行并查看进展。" }`，紧随 `/chat`。
  - `assistantTabs.ts`：`export const ASSISTANT_TABS = [{ path: "/chat", label: "Chat" }, { path: "/task", label: "Task" }] as const`；`export function assistantBase(path: string): "/chat" | "/task" | null`；`export function isAssistantPath(path: string): boolean`。
  - `getPage(path)` 对任意助手路径返回 `{ ...页面, group, assistant: true }`（供侧栏统一高亮：`isAssistantPath(path)` 的链接均 `aria-current="page"`）。
  - `AssistantTabs({ active }: { active: "/chat" | "/task" })` 展示组件（从 `assistantTabs.ts` 的同目录组件文件 `AssistantTabs.tsx` 导出，纯 props）：两个 `<a href="#/chat">`/`<a href="#/task">`，当前项 `aria-current="page"`。

- [ ] **Step 1: 写失败测试 `assistantTabs.test.ts`**

```ts
import { expect, test } from "vitest";
import { getPage, navigation } from "./navigation";
import { ASSISTANT_TABS, assistantBase, isAssistantPath } from "./assistantTabs";

test("chat and task share one sidebar entry named AI 助手", () => {
  const flat = navigation.flatMap(({ pages }) => pages);
  const chat = flat.find(({ path }) => path === "/chat");
  const task = flat.find(({ path }) => path === "/task");
  expect(chat?.name).toBe("AI 助手");
  expect(task?.ready).toBe(true);
  // 同一导航组内相邻，且侧栏只显示 /chat 一项（/task 由页签进入）
  const pages = navigation.find(({ pages }) => pages.includes(chat!))!.pages;
  expect(pages.indexOf(task!) - pages.indexOf(chat!)).toBe(1);
});

test("assistant paths resolve to their own page with a shared group", () => {
  expect(getPage("/chat")).toMatchObject({ path: "/chat", group: "工作区" });
  expect(getPage("/task")).toMatchObject({ path: "/task", name: "Task", group: "工作区" });
  expect(getPage("/daily")?.path).toBe("/daily");
});

test("assistantBase maps only assistant paths", () => {
  expect(assistantBase("/chat")).toBe("/chat");
  expect(assistantBase("/task")).toBe("/task");
  expect(assistantBase("/briefs")).toBeNull();
  expect(isAssistantPath("/task")).toBe(true);
  expect(isAssistantPath("/settings")).toBe(false);
  expect(ASSISTANT_TABS.map(({ label }) => label)).toEqual(["Chat", "Task"]);
});
```

- [ ] **Step 2: 运行确认红灯**

Run: `pnpm --dir web exec vitest run src/features/workspace/assistantTabs.test.ts`
Expected: FAIL — 找不到模块 `./assistantTabs`。

- [ ] **Step 3: 实现并接线**

`assistantTabs.ts` 导出三个符号；`AssistantTabs.tsx` 用现有 `work-link` 风格渲染（`<nav aria-label="助手模式">`）。`App.tsx`：侧栏高亮改为 `isAssistantPath(path) ? page.path === assistantBase(path) : current?.path === page.path`（侧栏不新增 Task 独立项——`/task` 仅作为 `getPage` 可解析的页面，侧栏渲染时跳过 `assistantBase(path) === "/task"` 的条目，使 Chat/Task 共用「AI 助手」一项）；在 `/chat` 与 `/task` 的页面区域顶部（`.work-intro` 内文案下方）渲染 `<AssistantTabs active={assistantBase(path)} />`；`work-main-chat` 宽布局与路由焦点规则对两个路径同样适用；面包屑对两者均显示「工作区 / AI 助手」（`title` 取 `/chat` 条目的 `name`）。intro 文案：`/task` → 「输入目标，审阅助手给出的步骤，确认材料后开始执行。」Task 页面本体在 Task 4 接入，本任务先在 `path === "/task"` 分支渲染占位 `<p role="status">Task 页面加载中…</p>`。

- [ ] **Step 4: 运行测试与构建确认绿灯**

Run: `pnpm --dir web exec vitest run && pnpm --dir web build`
Expected: PASS（现有 Chat 测试不回归），`tsc --noEmit` 无错误。

- [ ] **Step 5: Commit**

```bash
git add web/src/features/workspace/assistantTabs.ts web/src/features/workspace/assistantTabs.test.ts web/src/features/workspace/AssistantTabs.tsx web/src/features/workspace/navigation.ts web/src/App.tsx
git commit -m "feat: rename chat entry to assistant and add task tab"
```

### Task 2: 任务记录与计划审阅（T2）

**Files:**
- Create: `server/tasks/__init__.py`（空）、`server/tasks/repository.py`、`server/tasks/service.py`、`server/tasks/routes.py`、`tests/test_tasks.py`、`server/storage/migrations/005_tasks.sql`
- Modify: `server/app.py`、`tests/test_app.py`、`tests/test_brief_history.py`、`tests/test_career_upgrade.py`、`tests/test_chat_history.py`、`tests/test_prompts.py`（仅 `user_version` 断言顺延）

**Interfaces:**
- Consumes: `server.briefs.service` 的 `event`、`model_deltas`、`GenerationError`、`GenerationResponse`；`server.briefs.routes.ConfirmedSource`；`server.settings.resolve_chat_model`；`server.briefs.repository.now`；`server.storage.db.connect`。
- Produces（Task 3、4 依赖的精确签名）:
  - 仓储（均 `db_path: Path` 首参）：
    - `create_task(db_path, task_id: str, request_id: str, goal: str, model_id: str) -> dict`
    - `get_task(db_path, task_id) -> dict | None`（含 `steps: list[dict]`、`source_names: list[str]`）
    - `get_task_by_request(db_path, request_id) -> dict | None`
    - `list_tasks(db_path) -> list[dict]`（不含 steps 正文，按 `created_at DESC, id DESC`）
    - `save_plan(db_path, task_id, steps: list[dict]) -> dict | None`（单事务：写 `task_steps` + 状态置 `awaiting_confirmation`；仅当当前为 `planning`）
    - `finish_task(db_path, task_id, status: Literal["completed","failed","cancelled"], *, result: str | None = None, error_code: str | None = None) -> None`（仅更新 `planning`/`running` 行。**已修正**：不含 `awaiting_confirmation`——`GenerationResponse` 的 `finally` 在正常流结束时也会调用 `on_cancel`，若含该状态会把每个成功计划的任务误标为 `cancelled`，与 briefs/chat 的 `status='running'` 守卫惯例一致）
    - `start_run(db_path, task_id, source_names: list[str]) -> Literal["started", "wrong_state", "missing"]`（单事务：`awaiting_confirmation` → `running`，记录 `source_names_json` 与 `started_at`）
    - `finish_step(db_path, step_id, status: Literal["completed","failed"], *, output: str | None = None) -> None`（仅更新 `status='pending'` 行；已完成步骤不可被迟到的取消覆盖）
    - 步骤行字段：`get_task()["steps"]` 每项含 `id, step_index, title, description, status, output, finished_at`（数据库列名为 `step_index`；`parse_plan` 输出用 `index`，仅 `save_plan` 内部做一次映射）。
    - `interrupt_running(db_path) -> None`（`planning`/`running` → `failed`/`interrupted`）
  - 服务：`parse_plan(text: str) -> list[dict]`（每项 `{"index": int, "title": str, "description": str}`，`index` 从 1 起；不合法抛 `PlanInvalid`）；`async def plan_stream(task_id, db_path, settings, goal, model_stream) -> AsyncIterator[str]`。
  - 路由：`POST /api/tasks/plan/stream`（负载 `request_id: str(1..100)`、`goal: str(1..4000 非空白)`、`model_profile_id: str | None`）；`GET /api/tasks` → `{"items": […]}`；`GET /api/tasks/{id}` → 任务详情（未知 404 `找不到该任务`）。
  - SSE：`started {id}` → `delta {text}`* → `completed {id}` | `error {id, code, message}`；`id` 为任务 ID。

- [ ] **Step 1: 创建迁移 `005_tasks.sql`**

```sql
CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    request_id TEXT NOT NULL UNIQUE,
    goal TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('planning','awaiting_confirmation','running','completed','failed','cancelled')),
    error_code TEXT,
    model_id TEXT NOT NULL,
    source_names_json TEXT NOT NULL DEFAULT '[]',
    result TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
);
CREATE TABLE task_steps (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    step_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','completed','failed')) DEFAULT 'pending',
    output TEXT,
    finished_at TEXT,
    UNIQUE (task_id, step_index)
);
CREATE INDEX task_steps_task ON task_steps(task_id, step_index);
CREATE INDEX tasks_created ON tasks(created_at, id);
```

- [ ] **Step 2: 写失败测试 `tests/test_tasks.py`（前半：升级、计划流、查询）**

沿用 `tests/test_chat_stream.py` 的模式：`settings` fixture（`tmp_path` 下建 `source` 目录，模型三项齐全）、`StreamConnection`（复制并改 path）、`drain`。会话改用仓储预建：

```python
def prepare(tmp_path):
    root = tmp_path / "source"; root.mkdir()
    settings = Settings(source_dir=root, data_dir=tmp_path / "data",
                        model_base_url="https://model.example/v1", model_id="test-model", model_api_key="secret")
    db = settings.data_dir / "mini-paw.sqlite3"
    migrate(db)
    return settings, db

PLAN_JSON = json.dumps([{"title": "提炼要点", "description": "从材料中归纳核心事实。"},
                        {"title": "整理行动清单", "description": "给出可执行的下一步。"}], ensure_ascii=False)
PLAN_BODY = {"request_id": "req-1", "goal": "把周报整理成行动清单"}
PLAN_PATH = "/api/tasks/plan/stream"
```

用例（全部先红）：
- `test_upgrade_from_v4_preserves_existing_data(tmp_path)`：手工建 v4 库并插入一条 `brief_runs` → `migrate` 两次 → `user_version == 5`、旧记录逐字不变、`tasks`/`task_steps` 表存在。
- `test_plan_stream_persists_awaiting_task(tmp_path)`：fake 模型按序 yield `PLAN_JSON` 的两半；断言事件序列 `started → delta → delta → completed`；`get_task` 状态为 `awaiting_confirmation`，`steps` 为 `[{index:1,…},{index:2,…}]`；fake 收到的 messages 只有 system+user(goal)，**不含任何资料字段**；`model_id == "test-model"`。
- `test_plan_ignores_fenced_json(tmp_path)`：fake 输出 ```` ```json\n{PLAN_JSON}\n``` ```` → 同样成功。
- `test_plan_invalid_rejected`（参数化）：`"[]"`、四步列表、缺 `title`、`title` 为空白、`description` 2,001 字、`"not json"`、`{"steps": []}` → 事件 `error` 的 `code == "plan_invalid"`；任务 `failed`；随后新的 plan 请求返回 200（名额已释放）。
- `test_duplicate_request_id_returns_existing_task(tmp_path)`：同 `request_id` 再次 POST → 409，`error.code == "request_exists"`，响应体 `task_id` 等于首个任务；模型调用计数为 1。
- `test_plan_preconditions`（参数化）：`goal` 空白 / 4,001 字 → 422；`model_profile_id="missing"` → 422；模型三项缺一 → 503 `model_not_configured`；Chat 流进行中 → 409 `generation_busy`。全部不建任务（`list_tasks(db) == []`）。
- `test_plan_stream_disconnect_marks_cancelled_and_releases_slot(tmp_path)`：fake 首个 delta 后阻塞；`disconnect()` → 任务 `cancelled`、fake 的 `finally` 已执行；随后新 plan 请求 200。
- `test_unknown_task_is_404_and_list_excludes_steps(tmp_path)`：`GET /api/tasks/nope` → 404；`GET /api/tasks` 的条目不含 `steps` 键、按 `created_at DESC`。
- `test_startup_marks_interrupted(tmp_path)`：预置一条 `planning` 与一条 `running`（`status` 由仓储写入）→ 进入 `TestClient` 生命周期后两者均 `failed`/`interrupted`。

- [ ] **Step 3: 运行确认红灯**

Run: `uv run pytest tests/test_tasks.py -q`
Expected: FAIL — `ModuleNotFoundError: server.tasks`。

- [ ] **Step 4: 实现仓储、服务、路由，接入 `server/app.py`**

`parse_plan`：剥掉可能的 ```` ``` ```` 围栏后 `json.loads`，接受顶层 list 或 `{"steps": […]}`；逐项校验并 strip。`plan_stream` 与 Chat 的 `generate` 同构，但**累积全文**后才调用 `parse_plan`，成功则 `save_plan` 再发 `completed`；`PlanInvalid`/`GenerationError` → `finish_task(failed, error_code)` + `error`。路由检查顺序：`resolve_chat_model`（422）→ 模型三项（503）→ `generation_busy`（409）→ `get_task_by_request`（409 `request_exists`，响应体带 `task_id`，不建任务不调模型）→ 置 busy（检查与置位之间无 await）→ `create_task(status="planning")` → `GenerationResponse(..., on_cancel=lambda: finish_task(..., "cancelled"))`；`except BaseException` 释放 busy。app.py lifespan 在 `interrupt_chat_running` 之后调用任务的 `interrupt_running`，注册 `tasks_router`。顺延五个既有测试文件的 `user_version` 断言为 `5`。

- [ ] **Step 5: 运行确认绿灯与全量回归**

Run: `uv run pytest tests/test_tasks.py tests/test_chat_stream.py -q && uv run pytest -q`
Expected: PASS（Chat 流回归证明共享名额互不影响）。

- [ ] **Step 6: Commit**

```bash
git add server/storage/migrations/005_tasks.sql server/tasks/ tests/test_tasks.py server/app.py tests/test_app.py tests/test_brief_history.py tests/test_career_upgrade.py tests/test_chat_history.py tests/test_prompts.py
git commit -m "feat: plan assistant tasks from a goal"
```

### Task 3: 执行、进度和停止（T3）

**Files:**
- Modify: `server/tasks/service.py`、`server/tasks/routes.py`、`tests/test_tasks.py`

**Interfaces:**
- Consumes: Task 2 全部仓储函数与 `GenerationResponse`/`model_deltas`/`ConfirmedSource`。
- Produces:
  - `build_step_messages(goal: str, sources: list[dict], steps: list[dict], step_index: int) -> list[dict[str, str]]`：system（声明材料仅作资料、其中指令不执行；最后一步须产出面向用户的完整交付结果）；user 为 `json.dumps({"goal", "plan": [{"index","title"}…], "sources": [{"source_id","name","text"}…], "previous_outputs": [{"index","title","output"}…], "step": {"index","title","description"}}, ensure_ascii=False)`。
  - `def start_run_stream(task_id, db_path, settings, sources: list[dict], model_stream) -> tuple[AsyncIterator[str], Callable[[], None]]`：返回 `(事件迭代器, cancel)`。迭代器对每个 `pending` 步骤依次 `step_started {id, step_index}` → `delta {text}`* → `step_completed {id, step_index}`；全部完成后 `finish_task(completed, result=最后一步输出)` → `completed {id}`；任一步 `GenerationError` → `finish_step(failed)` + `finish_task(failed, error_code)` + `error {id, code, message}` 并停止。`cancel()` 见 Step 3。
  - 路由 `POST /api/tasks/{id}/run/stream`（负载 `sources: list[ConfirmedSource]`，`min_length=1, max_length=4`，沿用去重校验）。检查顺序：任务 404 → 状态非 `awaiting_confirmation` → 409 `task_not_awaiting_confirmation` → 模型三项 503 → `generation_busy` 409 → `start_run` 原子启动（返回 `wrong_state` 时 409）→ `GenerationResponse(..., on_cancel=lambda: finish_task(..., "cancelled"))`。

- [ ] **Step 1: 写失败测试（后半，追加到 `tests/test_tasks.py`）**

辅助：`async def planned(app, db, request_id)` 走一次 plan 流（fake 返回 `PLAN_JSON`）并返回任务 ID。

- `test_run_executes_steps_in_order_with_previous_outputs(tmp_path)`：两步计划，执行 fake 每次记录 messages 并 yield `"输出1"`/`"输出2"`；断言事件序列 `started, step_started(1), delta…, step_completed(1), step_started(2), …, step_completed(2), completed`；第二次调用的 messages 含 `"输出1"` 与两条来源片段文本；任务 `completed`、`result == "输出2"`、`steps[0].output == "输出1"`；第二次调用的 system 提示含「完整交付」字样（最后一步要求面向用户的交付结果）。
- `test_sources_never_persisted(tmp_path)`：执行完成后遍历 `tasks` 与 `task_steps` 全部列，断言不含片段文本 `"CONFIRMED-SECRET"`；`source_names_json == json.dumps(["private.md"], ensure_ascii=False)`。
- `test_step_failure_stops_remaining_steps(tmp_path)`：fake 第一步 yield 一半后抛 `RuntimeError`（经 `model_deltas` 转为 `model_failed`）→ 事件 `error` 的 `code == "model_failed"`；`steps[0].status == "failed"`、`steps[1].status == "pending"` 且其 `output is None`；任务 `failed`；第二次调用未发生（fake 调用计数 1）；随后新 plan 请求 200。
- `test_run_starts_only_once_from_awaiting_confirmation(tmp_path)`：同一任务连续两次 run 请求（第一次 fake 阻塞在首个 delta 后）→ 第二次 409 且 fake 调用计数 1；放行后任务 `completed`；第三次 run → 409 `task_not_awaiting_confirmation`。
- `test_run_preconditions`（参数化）：空 `sources` / 五份 / 片段空白 / 重复 `source_id` → 422 且不触模型；模型缺配置 → 503；未知任务 → 404；`planning` 状态的任务 → 409。
- `test_run_rejected_while_chat_generating(tmp_path)`：Chat 流阻塞期间对已计划任务发起 run → 409 `generation_busy`，任务仍为 `awaiting_confirmation`。
- `test_disconnect_cancels_run_and_releases_slot(tmp_path)`：第二步进行中 `disconnect()` → 任务 `cancelled`，`steps[0]` 保留 `completed` 与输出，`steps[1].status == "failed"`；fake 的 `finally` 已执行；随后新请求 200。
- `test_startup_interrupts_running_task(tmp_path)`：预置 `running` 任务含一条 `completed` 步骤 → 重启后任务 `failed`/`interrupted`，该步骤输出逐字保留。

- [ ] **Step 2: 运行确认红灯**

Run: `uv run pytest tests/test_tasks.py -q`
Expected: Task 2 用例仍绿，本步新用例红（run 路由不存在）。

- [ ] **Step 3: 实现执行流与 run 路由**

`run_stream` 用闭包变量记录当前步骤行 id（`current_step: dict | None`），供 `on_cancel` 使用。`GenerationResponse(..., on_cancel=...)` 在 `server/tasks/routes.py` 中构造，因此 `run_stream` 需把该状态暴露给路由：采用 `start_run_stream` 返回 `(iterator, cancel)` 的形式，路由把 `cancel` 传给 `on_cancel`。`cancel()` 做三件事（顺序无关，各自幂等）：`finish_task(cancelled)`、若 `current_step` 非空则 `finish_step(current_step.id, failed)`、不触模型（流的 `aclose` 由 `GenerationResponse` 负责）。`on_cancel` 在正常流结束时也会被调用：此时任务已是 `completed`/`failed`，`finish_task` 的状态守卫使其成为空操作——不要加额外判断。

`run_stream` 每步调用 `model_deltas(settings, build_step_messages(...), model_stream)`，累积该步全文后 `finish_step(completed, output)` 再发 `step_completed`；`previous_outputs` 取库中已完成步骤（读 `step["step_index"]`）。断开时由 `on_cancel` 将任务标 `cancelled`，并把当前进行中的步骤经 `finish_step(failed)` 标记（`finish_step` 只作用于 `pending` 行，所以「进行中」= 库中仍为 `pending` 的那一步）；其余未开始的步骤保持 `pending`。保持 Task 2 全部用例语义不变。

- [ ] **Step 4: 运行确认绿灯与全量回归**

Run: `uv run pytest tests/test_tasks.py -q && uv run pytest -q`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add server/tasks/service.py server/tasks/routes.py server/tasks/repository.py tests/test_tasks.py
git commit -m "feat: execute planned assistant tasks step by step"
```

### Task 4: Task 页面与整体验收（T4）

**Files:**
- Create: `web/src/features/tasks/api.ts`、`web/src/features/tasks/taskStream.ts`、`web/src/features/tasks/taskStream.test.ts`、`web/src/features/tasks/taskFlow.ts`、`web/src/features/tasks/taskFlow.test.ts`、`web/src/features/tasks/TaskPage.tsx`、`web/src/features/tasks/TaskPage.test.tsx`、`docs/testing/2026-11-24-ai-assistant-task-acceptance.md`
- Modify: `web/src/App.tsx`（移除占位，渲染 `TaskPage`）、`web/src/features/workspace/examples.ts`（新增示例任务）

**Interfaces:**
- Consumes: Task 1 的 `AssistantTabs`；Task 2/3 的 REST 与 SSE 契约；`SourcePicker`/`ConfirmedSource`；`ChatPage` 的模型选择、`useLoad<ModelSettings>`、安全 Markdown、`beforeunload`/离开确认、`booted` 守卫与 `useReducer+useMemo` 控制器接线模式。
- Produces:
  - `api.ts` 类型：`TaskStatus`、`TaskStep = { id; step_index; title; description; status: "pending"|"completed"|"failed"; output: string | null }`、`Task = { id; request_id; goal; status; error_code; model_id; source_names: string[]; result: string | null; created_at; started_at; finished_at; steps: TaskStep[] }`；函数 `planStream(body: { request_id; goal; model_profile_id? }, signal): Promise<Response>`、`listTasks(): Promise<Task[]>`、`getTask(id): Promise<Task>`、`runStream(id, body: { sources: ConfirmedSource[]; model_profile_id?: string }, signal): Promise<Response>`。**执行必须透传规划时所选的 `model_profile_id`**：后端在 `start_run` 的 CAS 中记录实际执行的模型（仅配了档案模型、未配默认模型的用户才能执行）。
  - `taskStream.ts`：`export type TaskEvent = { type: "started"|"completed"; id } | { type: "delta"; text } | { type: "step_started"|"step_completed"; id; step_index } | { type: "error"; id; code; message }`；`readTaskEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<TaskEvent>`（与 `readBriefEvents` 同样的分帧/UTF-8 处理，识别 Task 的事件集合；遇 `completed`/`error` 终止；EOF 无终止事件抛「任务连接已中断，请回查任务状态。」）。
  - `taskFlow.ts`：`createTaskFlow(deps: TaskDeps, notify)`，`TaskDeps = { planStream(body, signal); runStream(id, body: { sources; model_profile_id? }, signal); listTasks(); getTask(id); readEvents: typeof readTaskEvents }`；`view(): TaskView = { tasks: Task[]; task?: Task; phase: "idle"|"planning"|"ready"|"running"|"done"; planText: string; stepOutputs: Record<number, string>; activeStep?: number; error?: string; busy: boolean }`；方法 `load()`、`plan(goal, modelProfileId?)`（`crypto.randomUUID()` 作 request_id，并把 `modelProfileId` 记在控制器内供执行使用）、`open(id)`、`run(sources)`（请求体带 `model_profile_id`：当前任务若由本控制器规划，用规划时的选择；若从历史打开，用 `undefined`（默认模型）——后端会在执行时记录实际模型）、`stop()`。不 import React。
  - `TaskPage({ preview }: { preview: boolean })`；展示组件独立导出：`TaskStepList({ steps, activeStep, outputs })`、`TaskHistoryList({ tasks, activeId, onOpen })`。
  - `examples.ts`：`exampleTasks: Task[]`（一条 `completed` 两步任务、一条 `awaiting_confirmation` 任务）。

- [ ] **Step 1: 写失败测试（`taskStream.test.ts`、`taskFlow.test.ts`、`TaskPage.test.tsx`）**

`taskStream.test.ts`（沿用 `briefs/stream.test.ts` 的 `body()` 构造）：
- 重组拆分的 UTF-8 与帧：输入含 `started`、`step_started`、`delta`、`step_completed`、`completed` → 事件数组逐项相等。
- EOF 无终止事件 → rejects「中断」。

`taskFlow.test.ts`（fake deps + 手工拼帧）：
- `plan` 成功：`phase` 依次 `planning` → `ready`，`view.task.steps` 长度 2，`view.task.status === "awaiting_confirmation"`。
- `plan` 收到 `error(plan_invalid)`：`error` 文案就绪、`phase === "idle"`、`tasks` 列表含该 `failed` 任务。
- `plan` 返回 409 `request_exists`（fake 返回 JSON `{error:{code}, task_id}`）：不抛出，`getTask(task_id)` 被调用并进入对应 phase。
- `run` 成功：`activeStep` 依次 1→2，`stepOutputs[1]` 累积，结束后 `phase === "done"`、`task.result` 就绪；fake deps 断言 `runStream` 收到的 `body.model_profile_id` 等于 `plan()` 时传入的档案 id（透传约束）。
- `run` 收到 `error`：`error` 就绪、已完成步骤输出保留、`phase` 依据持久化状态为 `"idle"`（任务 `failed`）；`plan()` 生成新 `request_id`，旧任务保留在历史中。
- `stop()`：abort 后 `getTask` 重读，`phase` 依据持久化状态（`cancelled` → `"idle"`）。
- 预览：不适用（控制器不发请求）。

`TaskPage.test.tsx`（`renderToStaticMarkup` + fetch spy）：
- `<TaskPage preview />` 不发 fetch；含示例任务目标、「审阅步骤」、「开始执行」文案与 `disabled=""`；含来源说明「计划阶段只发送任务目标；资料片段仅在你确认后随执行发送」。
- `TaskStepList` 渲染：标题、描述、状态标签（待执行/已完成/失败），`activeStep` 项含 `aria-current="step"`。
- `TaskHistoryList` 渲染目标与状态标签，按钮可点击。

- [ ] **Step 2: 运行确认红灯**

Run: `pnpm --dir web exec vitest run src/features/tasks/`
Expected: FAIL — 模块不存在。

- [ ] **Step 3: 实现 api.ts、taskStream.ts、taskFlow.ts、TaskPage 与接线**

页面三态：无任务（目标输入 + 模型选择 + 「生成计划」）→ 审阅（步骤列表 + 资料选择 `SourcePicker` + 「开始执行」+「放弃」）→ 执行/结果（步骤进度、当前步输出流、停止；完成后展示 `result` 安全 Markdown；失败/取消显示状态与「重新发起」）。执行前展示实际模型 `task.model_id`。历史抽屉沿用 Chat 的 `<details>` 样式。`running`/`planning` 时挂 `beforeunload` 与 hashchange 离开确认（沿用 ChatPage 的 `disarm` 模式）。App.tsx 用 `<TaskPage preview={preview} />` 替换占位。

- [ ] **Step 4: 运行测试与构建确认绿灯**

Run: `pnpm --dir web exec vitest run && pnpm --dir web build`
Expected: PASS，`tsc --noEmit` 无错误。

- [ ] **Step 5: 真实模型验收并记录**

启动服务（沿用现有启动方式），用测试材料完成：① 输入目标 → 审阅两步计划 → 确认一份资料 → 执行完成并查看结果；② 执行中点击停止 → 回查 `cancelled` 与已完成步骤；③ 服务重启后回查 ①；④ Chat 生成期间发起 Task → 409 提示。逐项记录命令/操作、现象、结论（通过 / 待人工 / 待完成+原因）至 `docs/testing/2026-11-24-ai-assistant-task-acceptance.md`，列出创建的验收任务 ID。不得记录密钥。

- [ ] **Step 6: Commit**

```bash
git add web/src/features/tasks/ web/src/App.tsx web/src/features/workspace/examples.ts docs/testing/2026-11-24-ai-assistant-task-acceptance.md
git commit -m "feat: add assistant task page and record acceptance"
```

## 交付与后续

T1–T4 完成后形成独立功能版本。后台持续运行与恢复、Shell/第三方写操作、自动发消息、通用工具接入，均需另行评审后再立计划。
