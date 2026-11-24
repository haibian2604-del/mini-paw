# AI 助手 Task 页面与整体验收记录（2026-11-24）

- 环境：本机 macOS，服务从本分支代码树启动（`pkill -f "uvicorn server.app"` 停掉旧进程后重建 `pnpm --dir web build`，再以 `uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000` 启动，`/api/health` → `{"status":"ok"}`）。模型配置来自 `~/Library/Application Support/mini-paw/settings.env`（默认模型 `GLM-5.3-Flash`，密钥未记录）。
- 真实模型：①②③④ 的全部流式请求都打到已配置的真实云端模型，下文 delta/步骤输出均为模型实际输出。验收结束时服务仍在运行（pid 见 `pgrep -f "uvicorn server.app"`），未停止。
- 所有 POST 请求携带 `Origin: http://127.0.0.1:8000`（中间件校验）；SSE 用 `curl -sN`。合成资料片段（不读取真实文件，服务端对 Task 不复读文件）：`{"source_id":"S1","name":"验收材料.md","text":"验收材料（合成文本）：mini-paw 工作站本次验收覆盖三项内容。第一，资料片段须经用户确认后才发送给模型，原文保留在本机目录。第二，生成的简报与任务结果需带来源标记，并可从历史回查。第三，任务执行支持中途停止，已完成的步骤输出保留。验收结论：三项均通过，建议下周补充服务重启后的恢复验收。"}`（146 字，存于 `/tmp/acc-run1.json`，请求体为 `{"sources":[…]}`）。
- 结论汇总：API 层 4 项全部通过（④ 额外验证了 run 端点）；1 项环境观察（已保存的档案模型在本账号不可用，错误路径正确）；浏览器交互项列入文末「待人工执行清单」。
- 本次验收在真实库中产生的数据（可删除）：
  - 任务 `1631b69b-4463-4041-bd76-aa6528eb534c`（验收-分两步完成…，`completed`，2 步）
  - 任务 `0227c98a-64da-4779-8c1f-02cf9c32e6fb`（验收-停止测试…，`cancelled`，步 1 完成 / 步 2 失败）
  - 任务 `52648ff8-d4d8-4c89-ae08-01a44457450c`（验收-停止测试…，用档案 `glm-5.4` 规划，`failed` / `model_failed`，0 步）
  - 任务 `ee9c69bd-affc-4240-89ac-8dbbc6d8bd82`（验收-并发测试…，`awaiting_confirmation`，2 步，未执行）
  - 会话 `b07e2efd-ffb3-49c0-b28c-cd5da34e00f1`（验收-占用生成插槽-20261124，2 轮，用于 ④ 占用插槽）

## ① 输入目标 → 审阅两步计划 → 确认一份资料 → 执行完成并查看结果 — 通过（API 层）

规划（默认模型）：

```bash
curl -sN -X POST http://127.0.0.1:8000/api/tasks/plan/stream -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' \
  -d '{"request_id":"81ec01ca-2c16-4b80-bb96-784dc0102ccc","goal":"验收-分两步完成：第一步从验收材料中提炼三条验收要点，第二步基于要点写一段100字总结。"}'
```

实际输出（节选，`started` → `delta`×N → `completed`）：

```
event: started
data: {"id": "1631b69b-4463-4041-bd76-aa6528eb534c"}

event: delta
data: {"text": "[\n"}
…（模型逐 token 输出 JSON 数组）…
event: delta
data: {"text": " }\n]"}

event: completed
data: {"id": "1631b69b-4463-4041-bd76-aa6528eb534c"}
```

审阅（`GET /api/tasks/1631b69b-…`）：`status: awaiting_confirmation`、`model_id: GLM-5.3-Flash`、`source_names: []`，两步均 `pending`：

```
step 1 pending | 提炼验收要点 | 阅读验收材料，从中提炼出三条核心验收要点，确保要点覆盖质量、进度和交付物等关键方面。
step 2 pending | 撰写100字总结 | 基于提炼出的三条验收要点，撰写一段100字左右的总结，语言简洁、逻辑清晰，完整反映验收结论。
```

确认一份资料并执行（不带 `model_profile_id`，与页面「历史打开 → 默认模型」一致）：

```bash
curl -sN -X POST http://127.0.0.1:8000/api/tasks/1631b69b-…/run/stream -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' --data-binary @/tmp/acc-run1.json
```

实际输出事件顺序：`started → step_started:1 → delta×122 → step_completed:1 → step_started:2 → delta×81 → step_completed:2 → completed`（共 203 个 delta 帧，步 1 输出 206 字、步 2 输出 139 字）。回查 `GET /api/tasks/1631b69b-…`：

```json
{"status": "completed", "model_id": "GLM-5.3-Flash", "source_names": ["验收材料.md"], "error_code": null,
 "started_at": "2026-11-24T08:41:18.116031+00:00", "finished_at": "2026-11-24T08:41:26.407016+00:00"}
```

- 步 1 `[completed]` 输出：「**三条验收要点** 1. **质量要点（资料安全与确认机制）**：资料片段须经用户确认后方可发送给模型，且原文保留在本机目录… 2. **交付物要点（结果可溯源）**… 3. **进度要点（任务可控性）**…」
- 步 2 `[completed]` 输出 = 任务 `result`（最后一步即交付结果）：「**验收总结** 本次 mini-paw 工作站验收三项全部通过：资料片段经用户确认后才发送模型，原文留存本机，数据可控可溯；简报与任务结果带来源标记并支持历史回查，交付清晰可验证；任务支持中途停止且已完成步骤输出保留，过程可控、成果不丢失。建议下周补充服务重启后的恢复验收。」

要点与总结均取自合成资料片段的内容（未读取真实文件，库里只存 `source_names`，不存片段原文——由 `tests/test_tasks.py::test_sources_never_persisted` 自动覆盖）。结论：**通过**。界面上「审阅步骤 / 计划模型 / 开始执行 / 结果 Markdown 渲染」列入待人工清单。

## ② 执行中停止 → 回查 `cancelled` 与已完成步骤 — 通过（API 层）

规划（默认模型）得到任务 `0227c98a-64da-4779-8c1f-02cf9c32e6fb`（两步：「列出验收材料三条要点并逐一说明」「撰写300字验收总结」）。执行时用脚本跟随 SSE 输出，在读到 `step_started` 且 `step_index: 2` 的瞬间终止 curl（模拟点击「停止执行」断开连接）：

```
16:42:30 saw step_started:2 → terminating curl (client disconnect)
curl exit code: -15
event order: started → step_started:1 → step_completed:1 → step_started:2
deltas for step 1: 154 frames, 271 chars
```

断开后 2 秒回查 `GET /api/tasks/0227c98a-…`：

```json
{"status": "cancelled", "error_code": null, "model_id": "GLM-5.3-Flash", "source_names": ["验收材料.md"],
 "result": null, "finished_at": "2026-11-24T08:42:30.719987+00:00"}
```

- 步 1 `[completed]`「列出验收材料三条要点并逐一说明」：输出 271 字完整保留（三条要点各带一句说明）。
- 步 2 `[failed]`「撰写300字验收总结」：`finished_at` 同秒写入，输出为空。

结论：**通过**。停止后任务 `cancelled`、已完成步骤及输出保留、进行中步骤标记失败。浏览器「停止执行」按钮与状态展示列入待人工清单。

## ③ 服务重启后回查 ① — 通过

`pkill -f "uvicorn server.app"` → 用同一启动命令重启 → 2 秒后 `/api/health` ok。`GET /api/tasks/1631b69b-…` → `HTTP 200`，`status: completed`，两步 `[completed]`（输出 206 / 139 字），`result` 与重启前逐字一致（见 ①）。`GET /api/tasks/0227c98a-…` 仍为 `cancelled`（启动钩子 `interrupt_running` 只改写 `planning`/`running`，未触碰已结束任务）。`GET /api/tasks` 列出 3 条（此时 ④ 尚未执行），按 `created_at` 倒序，列表项不含 `steps`（与前端 `listTasks` 注释一致）。结论：**通过**。

## ④ Chat 生成期间发起 Task → 409 提示 — 通过（plan 与 run 两个端点）

新建会话 `验收-占用生成插槽-20261124`，发起长回答的 Chat 流（约 800 字，真实模型持续输出 13 秒后出现首个 delta）：

```bash
SID=$(curl -s -X POST http://127.0.0.1:8000/api/chat/sessions -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"title":"验收-占用生成插槽-20261124"}' | jq -r .id)
curl -sN -X POST "http://127.0.0.1:8000/api/chat/sessions/$SID/stream" -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' -d '{"request_id":"<uuid>","text":"请用约 800 字介绍…","sources":[]}' &
# 等 Chat 首个 delta 到达后：
curl -s -w 'HTTP %{http_code}\n' -X POST http://127.0.0.1:8000/api/tasks/plan/stream -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' -d '{"request_id":"<uuid>","goal":"验收-并发测试：应被 409 拒绝的计划。"}'
```

实际输出：

```
HTTP 409
{"error":{"code":"generation_busy","message":"已有生成正在进行，请稍后重试。"}}
```

Chat 流随后正常完成（`started → completed`，488 个 delta、824 字），插槽释放。再规划一个待执行任务 `ee9c69bd-affc-4240-89ac-8dbbc6d8bd82`（两步），发起第二条 Chat 流（约 600 字）并在其生成期间执行：

```
POST /api/tasks/ee9c69bd-…/run/stream → HTTP 409 {"error":{"code":"generation_busy","message":"已有生成正在进行，请稍后重试。"}}
```

第二条 Chat 流完成后回查：任务仍 `awaiting_confirmation`，两步 `pending`，`source_names: []`（被拒绝的执行没有改动任务）；会话两轮均 `completed`（824 / 669 字）。服务日志对应行：`POST /api/tasks/plan/stream HTTP/1.1 409 Conflict`、`POST /api/tasks/ee9c69bd-…/run/stream HTTP/1.1 409 Conflict`。结论：**通过**。页面上 409 文案（Alert「已有生成正在进行，请稍后重试。」且任务保持待确认）列入待人工清单。

## 环境观察：已保存的档案模型在本账号不可用（非本任务缺陷）

用设置页已保存的档案 `423fafa93b444b8883fa6a8ac74e4754`（`glm-5.4`，与默认模型同一 `open.bigmodel.cn`）规划时，真实服务返回 `started → error{"code":"model_failed","message":"模型生成失败，请检查模型配置后重试。"}`；回查任务 `52648ff8-d4d8-4c89-ae08-01a44457450c`：`status: failed`、`error_code: model_failed`、`model_id: glm-5.4`、0 步。说明：档案解析（`resolve_chat_model`，与 Chat 同一函数）与错误路径正确，`model_id` 记录了档案模型；失败原因在上游模型侧（该模型名/权限在当前账号不可用），与 Task 代码无关。前端对这条路径的处理（`phase → idle`、显示「失败」+ 服务端文案 + 「重新发起」、任务留在历史）由 `taskFlow.test.ts`「invalid plan…」用例覆盖；浏览器呈现列入待人工清单。档案不再由页面透传：它随计划请求存入任务，执行时由后端回退（迁移 006），由 `tests/test_tasks.py::test_history_run_falls_back_to_the_recorded_profile` 与 `taskFlow.test.ts`「run streams each step, leaves the profile to the task record and ends done」钉住（真实档案当前不可用，无法做真机验证）。

## 自动化验证

- `pnpm --dir web exec vitest run` → 17 个文件 75 个用例通过（Task 新增 18 个：`taskStream.test.ts` 3、`taskFlow.test.ts` 11、`TaskPage.test.tsx` 4）。
- `pnpm --dir web build`（`tsc --noEmit && vite build`）→ 退出码 0，产物 `web/dist/assets/index-D74E9Uf4.js` 即服务当前对外提供的版本。
- `uv run pytest -q` → 189 passed（含迁移 006 与执行档案回退）。

## 待人工执行清单（浏览器项）

- 用非默认档案规划任务 → 审阅页显示「计划模型 · 该档案的模型」→ 执行完成后 `GET /api/tasks/{id}` 的 `model_id` 应为实际执行模型；再用历史打开同一条待确认任务执行（页面不再传档案），`model_id` 应仍是该档案的模型，证明回退用的是任务上记录的档案。

准备：服务已在本分支运行于 `127.0.0.1:8000`（直接访问 `http://127.0.0.1:8000/#/task` 即为新构建），或 `pnpm --dir web dev` 后打开 `http://127.0.0.1:5173/#/task`。逐项勾选：

- [ ] 三态布局：无任务时「任务目标」输入框 + 「规划模型」下拉 + 「生成计划」+ 来源说明；规划中显示原始计划文本与「停止」；审阅态显示步骤列表（状态标签）、「计划模型 · <model_id>」、资料选择 `SourcePicker`（勾选 → 查看并确认片段 → 计数「已确认 N 份片段」）、「开始执行」（未确认片段时禁用）与「放弃」。
- [ ] 完整流程 ①：输入目标 → 生成计划 → 审阅 → 确认一份资料 → 开始执行：步骤逐个显示流式输出，当前步 `aria-current="step"`；完成后「结果」区以安全 Markdown 渲染（图片替换为占位、链接新标签打开）。
- [ ] 停止 ②：执行中点击「停止执行」→ 状态「已停止」、已完成步骤输出保留、出现「重新发起」；点击后回到目标表单且目标已预填，旧任务留在「历史任务」抽屉。
- [ ] 失败态：把模型配置改错后生成计划 → Alert 显示服务端文案、任务「失败」入历史、「重新发起」可用；改回配置。
- [ ] 历史抽屉：右上角「历史任务」展开，条目显示目标 + 状态标签（规划中/待确认/执行中/已完成/失败/已停止）+ 日期，当前任务 `aria-current`；点击待确认任务可继续「开始执行」（走默认模型）；点击已完成任务查看结果。
- [ ] 离开确认：规划中/执行中切换页签或侧栏 → 「停止当前任务？」弹层：「继续」留在原地流不断；「停止并离开」流停、路由切换；执行中点击历史任务 → 「停止并切换」。生成中刷新/关标签 → beforeunload 确认。
- [ ] 键盘：Tab 顺序 目标输入框 → 模型下拉 → 生成计划；历史抽屉 summary 可聚焦、Enter/空格展开；弹层焦点管理；目标框 Enter 换行（需点击按钮提交）。
- [ ] 375px：单列无横向溢出，长目标/长步骤标题 wrap-anywhere，历史抽屉不撑破，SourcePicker 表格可横向滚动。
- [ ] 1440px：内容列居中（max-w-4xl），历史抽屉悬浮右上，步骤卡片与结果区可读。
- [ ] 零请求：`http://127.0.0.1:8000/?preview=1#/task` 显示示例任务审阅态（「对比两款静音机箱并给出选购建议。」）、「审阅步骤」、禁用的「开始执行 / 放弃 / 新建任务」，Network 面板 0 个 `/api/*` 请求（含 `/api/settings`、`/api/sources`）。
- [ ] 409 文案：Chat 生成期间在 Task 页点「生成计划」或「开始执行」→ Alert「已有生成正在进行，请稍后重试。」，审阅态保持可重试。
