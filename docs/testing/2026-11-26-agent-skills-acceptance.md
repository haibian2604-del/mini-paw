# AI 助手 Agent Skill 库 · Task 4（Skill 菜单、导入编辑与 Agent 接线）验收记录（2026-11-26）

- 环境：本机 macOS。先 `pkill -f "uvicorn server.app"` 停掉 8000 上的旧进程，`pnpm --dir web build` 重建，再从本分支代码树启动：
  ```bash
  (nohup bash -c 'source "$HOME/Library/Application Support/mini-paw/settings.env" && export MINI_PAW_SOURCE_DIR="$HOME/Library/Application Support/mini-paw/sources" MINI_PAW_DATA_DIR="$HOME/Library/Application Support/mini-paw/data" && cd /Users/kk/code/project/mini-paw && exec uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000' > /tmp/mini-paw.log 2>&1 &)
  ```
  `/api/health` → `{"status":"ok"}`。
- 8000 提供的是本次构建：`GET /` 引用的 bundle 为 `/assets/index-BefO2gA0.js`，与 `web/dist` 中同名文件一致，且逐字包含本任务新增文案（`本次导入仅包含此文件正文，引用的脚本、附件和其他文件需要补充为当前任务资料`、`请勿在 Skill 正文中填写密钥或敏感信息`、`另存需要填写不同的名称`、`所选 Skill 已不存在，请重新选择。`、`本次将发送：`、`不使用 Skill`）。
- 非 GET 请求均带 `Origin: http://127.0.0.1:8000`；SSE 用 `curl -sN`。密钥未记录、未打印。
- **真机模型调用本次被账号限额阻塞**，因此把验收拆成两段（见下）：真实模型部分只完成不需要模型的接口项；需要模型流的部分用本机假模型（同一服务端代码、`app.state.model_stream` 走 OpenAI 兼容协议）完整验证「传参 / 快照 / 失效 / 无 Skill」四条路径，并保留原始捕获到 `/tmp/fake-model-requests.jsonl`。
- 单元与构建：`pnpm --dir web exec vitest run` → **161 passed**（基线 109；本任务与其复审修复合计 +52）；`pnpm --dir web build` 通过；`uv run pytest -q` → **394 passed**（后端未改动）。
- **验收结束时 8000 仍在运行**（`pgrep -f "uvicorn server.app"` 可查，pid 87096/87100）；8001 假模型实例与假模型进程（9911）已停止，临时数据目录 `/tmp/acc-data`、`/tmp/acc-sources` 已删除。
## 结论汇总

| # | 场景 | 真实实例（8000，仅接口级） | 假模型实例（8001，临时数据目录） |
| --- | --- | --- | --- |
| ① | 新建「验收-简历与 JD 对照」、查看正文、导出、重新预览三字段一致 | 通过（API 层） | — |
| ① | 重名 409、覆盖指定记录、取消导入无变化 | 通过（API 层） | — |
| ② | 带 `skill_id` + 角色生成计划；详情含 `skill_name`、`skill_snapshot`，不漏 `skill_body` | **未完成：模型限额 429** | 通过（假模型，含捕获到的请求体） |
| ③ | 生成计划后编辑并删除 Skill → 重启服务 → 执行待执行任务，仍用计划时的原快照 | **未完成：模型限额 429** | 通过（假模型，捕获到执行请求用的是原快照） |
| ④ | 用已删除的 Skill ID 生成计划 → 404 `skill_not_found`，不创建任务 | 通过（不需要模型，在 8000 上验证） | 通过（8001 上复验） |
| ⑤ | 不带 Skill → `skill_name: null`、`skill_snapshot: null`，请求体无 `skill` 字段 | **未完成：模型限额 429** | 通过（假模型） |
| ⑥ | 导出 → 重新预览 三字段往返一致 | 通过（API 层） | — |
| — | 浏览器交互（375px、键盘、文件选择、下载、跨页草稿保护、多窗口删除） | 待人工执行（见文末清单） | — |

## 一、假模型传参验证

假模型是一个只在本机 9911 端口运行的 OpenAI 兼容流式服务（脚本在 `/tmp/fake_model.py`，不入库）：记录每次请求体，并按 system prompt 判断返回计划 JSON 或执行正文。第二个 mini-paw 实例跑到 8001、使用临时数据目录，避免污染本机真实数据；服务端的 Host/Origin 校验固定为 `127.0.0.1:8000`，因此 curl 带 `Host: 127.0.0.1:8000` 头访问 8001（未改动服务端代码）。

### ② 带 Skill 与角色的计划：快照落库、请求体带角色指令与 Skill 正文

```bash
curl -sN -X POST http://127.0.0.1:8001/api/tasks/plan/stream \
  -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"request_id":"<uuid>","goal":"验收-岗位比对：…","skill_id":"00000000-0000-4000-8000-000000000013","role_preset_id":"27047c0e-11ac-4f2a-8007-f8a4075f97dc"}'
```

实际事件序列：`started → delta ×2 → completed`（HTTP 200）。计划正文：

```
[{"title": "对照岗位要求与简历证据", "description": "逐条列出岗位 JD 的硬性要求，并在简历里找到对应证据或缺口。"},
 {"title": "给出可核实的修改建议", "description": "针对每处缺口写出可核实、可执行的简历修改建议。"}]
```

`GET /api/tasks/{id}`（`cache-control: no-store`）关键字段：

```
status: awaiting_confirmation | role_name: 验收-求职顾问 | skill_name: 岗位 JD 与简历定制优化
snapshot keys: ['body', 'description', 'name'] | snapshot name: 岗位 JD 与简历定制优化
no skill_body leak: True
steps: [(1, '对照岗位要求与简历证据'), (2, '给出可核实的修改建议')]
```

假模型捕获到的计划请求（`/tmp/fake-model-requests.jsonl` 第 1 条）：

```
system : 你是本机工作台的任务规划助手…（末尾追加角色与 Skill 规则：「两者冲突时优先采用 Skill 的具体交付要求」→ True）
user payload keys: ['goal', 'role_instructions', 'skill']
skill.name: 岗位 JD 与简历定制优化 | skill.description: 对照岗位要求，提炼亮点并定位缺口。
skill.body head: # 岗位 JD 与简历定制优化 / ## 目标 / 逐条比对岗位要求与简历证据…
```

### ③ 生成计划后编辑 + 删除 Skill，重启服务再执行：仍用计划时的快照

1. 计划时快照的 sha256：`e0e0b8a400834fc39b0c75b025cc9972633d945f9e648c8f93a9f2e4589c615a`
2. `PUT /api/skills/00000000-…-013` 改名「岗位 JD 与简历定制优化（已改）」、正文改为「编辑后的正文…」→ `HTTP/1.1 200 OK`。
3. `DELETE /api/skills/00000000-…-013` → `HTTP/1.1 204 No Content`（响应体 0 字节）。
4. 停掉 8001 进程并按同一命令重启（模拟服务重启）。
5. `GET /api/tasks/{id}`：`status: awaiting_confirmation`，`snapshot unchanged: True`，sha256 仍为 `e0e0b8…615a`，`contains edited body: False`。
6. 用合成资料执行（不读取真实文件）：

```bash
curl -sN -X POST http://127.0.0.1:8001/api/tasks/<id>/run/stream \
  -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"sources":[{"source_id":"S1","name":"验收材料.md","text":"岗位要求：三年 Python 经验、熟悉 FastAPI；简历：两年 Python、SQLite 与 React 项目经验。"}]}'
```

事件序列：`started → step_started → delta ×2 → step_completed → step_started → delta ×2 → step_completed → completed`（HTTP 200）。执行完成后 `final status: completed`、`source_names: ['验收材料.md']`、`snapshot still original: True`。

假模型捕获到的执行请求（step 1）：

```
user payload keys: ['goal', 'plan', 'previous_outputs', 'role_instructions', 'skill', 'sources', 'step']
skill.name: 岗位 JD 与简历定制优化
skill.body contains edited text: False
skill.body contains original goal line: True
sources: [('验收材料.md', '岗位要求：三年 Python 经验、熟悉 F…')]
run request carries role instructions: True
```

即：计划后对 Skill 的编辑与删除、以及服务重启，都不影响待执行任务的指令；执行仍读到计划时固化的名字与正文。

### ④ 失效 Skill：404 `skill_not_found`，且不创建任务

```bash
curl -s -D - -X POST http://127.0.0.1:8001/api/tasks/plan/stream \
  -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"request_id":"<uuid>","goal":"验收-失效 Skill…","skill_id":"00000000-0000-4000-8000-000000000013"}'
```

```
HTTP/1.1 404 Not Found
{"error":{"code":"skill_not_found","message":"所选 Skill 已不存在，请重新选择。"}}
task count before/after: 1 / 1
rejected request_id absent from history: True
```

同一行为在真实实例（8000）上不需要模型即可验证：

```bash
curl -s -D - -X POST http://127.0.0.1:8000/api/tasks/plan/stream \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"request_id":"42b24922-5f81-4910-8f4d-7c376083723c","goal":"验收-失效 Skill：应返回 404 且不创建任务。","skill_id":"11111111-1111-4111-8111-111111111111"}'
```

```
HTTP/1.1 404 Not Found
{"error":{"code":"skill_not_found","message":"所选 Skill 已不存在，请重新选择。"}}
count: 6（before 6 / after 6）
rejected request_id absent: True
```
（验收前 8000 已有 4 条历史任务；本任务两次真实模型计划失败后为 6 条，条数不变即未因失效 Skill 新增任务。）

### ⑤ 不带 Skill：`skill_name: null`，请求体无 Skill 字段

```bash
curl -sN -X POST http://127.0.0.1:8001/api/tasks/plan/stream … -d '{"request_id":"<uuid>","goal":"验收-不带 Skill 的计划：只发送目标。"}'
```

```
HTTP 200
skill_name: None | skill_snapshot: None | role_name: None
payload keys without skill: ['goal'] | has skill: False
system prompt without skill rule: True（也没有 role_instructions 规则）
```

## 二、真实实例（8000）的接口级验收：不含真实模型输出

### ① 新建 / 查看 / 导出 / 重新预览 / 重名 / 覆盖 / 取消（真实实例 8000，不需要模型）

```bash
curl -s -D - -o /tmp/create.json -X POST http://127.0.0.1:8000/api/skills \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"name":"验收-简历与 JD 对照","description":"对照岗位要求与简历证据，提炼亮点与缺口。","body":"# 简历与 JD 对照\n\n## 方法\n\n1. 拆解岗位 JD 的关键要求。\n2. 在简历中逐条找对应证据。\n3. 给出可核实的修改建议。"}'
```

```
HTTP/1.1 201 Created
cache-control: no-store
{"id":"18cca4af-c514-41c5-87a3-ac12ff46eff9","name":"验收-简历与 JD 对照","description":"对照岗位要求与简历证据，提炼亮点与缺口。","body":"# 简历与 JD 对照…","created_at":"2026-11-26T08:07:46.840845+00:00","updated_at":"…"}
```

`GET /api/skills/18cca4af-…` → `HTTP/1.1 200 OK`、`cache-control: no-store`，三字段与创建时一致。

`GET /api/skills/18cca4af-…/export`：

```
HTTP/1.1 200 OK
content-disposition: attachment; filename="SKILL.md"
content-type: text/markdown; charset=utf-8
---
name: 验收-简历与 JD 对照
description: 对照岗位要求与简历证据，提炼亮点与缺口。
---

# 简历与 JD 对照
…
```

把该文件原样送 `POST /api/skills/import/preview`（⑥ 往返）：

```
HTTP/1.1 200 OK
{"skill":{…},"warnings":[],"conflict":{"id":"18cca4af-c514-41c5-87a3-ac12ff46eff9","name":"验收-简历与 JD 对照"}}
round-trip equal: True {'name': True, 'description': True, 'body': True}
```

重名再建：

```
HTTP/1.1 409 Conflict
{"error":{"code":"skill_exists","message":"Skill 名称已存在。"}}
```

覆盖：把改动过的 SKILL.md（含不支持的 `license` 键）再次预览，得 `warnings: ["已忽略头部中不支持的键「license」。"]`、`conflict` 指向同一 ID；随后 `PUT /api/skills/18cca4af-…` → `HTTP/1.1 200 OK`、`cache-control: no-store`，`created_at` 不变、`updated_at` 更新，记录 ID 未变（即「覆盖用户明确选择的目标」）。

取消：预览第三份草稿后不发任何写入，再取 `GET /api/skills` → 该记录 `description`/`body` 仍是覆盖后的内容、`count: 1`、`total skills: 4`（3 个初始化 Skill + 本次新建）。

### ②③⑤ 真实模型计划与执行：本次未完成（账号限额，本节的真实模型输出缺失）

真实模型配置为云端 `GLM-5.3-Flash`。两次 `POST /api/tasks/plan/stream`（分别带和不带 `skill_id` + `role_preset_id`）都在 `started` 之后立刻收到：

```
event: error
data: {"id":"5c4fe50e-f69f-47fc-8baa-ce3499bcf6a2","code":"model_failed","message":"模型生成失败，请检查模型配置后重试。"}
```

直接按配置文件里的同源参数调用模型确认根因（密钥未打印）：

```
GLM-5.3-Flash -> HTTP 429 {"error":{"code":"1308","message":"已达到 5 小时的使用上限。您的限额将在 2026-11-26 19:35:45 重置。"}}
glm-5.4      -> HTTP 429 {"error":{"code":"1308","message":"已达到 5 小时的使用上限。…"}}
```

即两条失败任务（`5c4fe50e-…`、`94f1b8a1-…`，`status: failed`、`error_code: model_failed`）是额度用尽，不是本任务代码问题；它们也证明失败任务仍带 `skill_name: 验收-简历与 JD 对照`。真实模型的计划、执行、以及计划的第 3 项「真实模型浏览器验收」需在限额重置后重跑（见待人工清单第 1 项）。

## 三、创建的资源（清理用）

| 资源 | ID | 位置 |
| --- | --- | --- |
| Skill「验收-简历与 JD 对照」 | `18cca4af-c514-41c5-87a3-ac12ff46eff9` | 本机真实数据目录（8000） |
| 角色「验收-求职顾问」 | `b59b813c-1a1c-4b2f-a802-9241bad1a99e` | 本机真实数据目录（8000） |
| 失败任务（真实模型 429） | `5c4fe50e-f69f-47fc-8baa-ce3499bcf6a2`、`94f1b8a1-8a61-40a6-a518-4f47f909572d` | 同上；无删除接口，历史中显示为「失败」 |

未删除任何原有角色预设与初始化 Skill；三个初始化 Skill `…0000000000{11,12,13}` 保持原样。假模型实例的临时数据已随 `/tmp/acc-data` 删除。

## 四、待人工执行清单（浏览器）

1. **真实模型浏览器流程**（限额重置后）：Skills 菜单 → 新建或导入「简历与 JD 对照」→ 查看正文 → 在 Agent 中使用 → 选「求职顾问」角色 → 填写目标 → 生成最多三步计划 → 选择 JD 与简历片段 → 确认执行 → 完成后回查 Skill 正文与角色名称；再按计划「验收 3」在生成计划后于另一窗口编辑/删除该 Skill、重启服务，确认待执行任务仍按原快照执行（真实输出文本应体现 Skill 的方法与输出约定）。
2. Skills 页 375px 宽度下的列表/详情布局、`导入 SKILL.md` 的文件选择器（`.md`/`text/markdown`）、`导出 SKILL.md` 的浏览器下载文件名、删除确认框焦点与 Esc。
3. 键盘走查：列表按钮、编辑/删除、弹窗内三字段与「覆盖同名 Skill / 保存 / 取消」、`aria-required` 与错误提示朗读、状态区（`role="status"`/`role="alert"`）播报。
4. 跨页草稿保护：「在 Agent 中使用」跳转后目标预填、Skill 已选中；在工作流卡片上「显式选过角色不被卡片推荐覆盖」；有未提交草稿时只切换 Skill。
5. 多窗口：A 窗打开某 Skill 的编辑、B 窗删除同一 Skill 后 A 窗保存 → 保留表单并提示「找不到该 Skill」；A 窗选中该 Skill 时 B 窗删除 → 计划 404 后复位选择并提示重选。
6. 预览模式（`?preview=1`）：Skills 页显示示例数据、Actions 禁用、Network 面板无 `/api/skills` 请求；Agent 页示例任务的 Skill 快照可展开。
