# AI 助手 Agent 角色预设 · Task 3（Agent 页面与角色管理）验收记录（2026-11-25）

- 环境：本机 macOS。先 `pkill -f "uvicorn server.app"` 停掉旧进程（pid 24700/24704，旧代码），`pnpm --dir web build` 重建，再从本分支代码树启动：`uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000`（环境变量来自 `~/Library/Application Support/mini-paw/settings.env`，密钥未记录）。`/api/health` → `{"status":"ok"}`。
- 服务端资源校验：`GET /` 返回的 bundle `/assets/index-CpuRnWb_.js` 与 `web/dist` 中的文件逐字节相同，且包含本任务新增文案（`管理角色`、`不使用角色预设`、`所选角色已删除，请重新选择。`、角色外发说明、密钥提示）以及 `label:\`Agent\`` / `name:\`Agent\``（压缩器使用反引号字符串）。即 8000 端口提供的是本次构建。
- **验收结束时服务仍在运行**（③ 中重启过一次，当前 pid 50357/50363，`pgrep -f "uvicorn server.app"` 可查），未停止。
- 所有 POST/PUT/DELETE 携带 `Origin: http://127.0.0.1:8000`；SSE 用 `curl -sN`。真实模型为已配置的云端模型（`GLM-5.3-Flash`），②③⑥ 的流式请求为模型实际输出。合成资料不读取真实文件。
- 单元与构建：`pnpm --dir web exec vitest run` → **108 passed**（基线 93 + 15）；`pnpm --dir web build` 通过；`uv run pytest -q` → **280 passed**（后端未改动）。

## 结论汇总

| # | 场景 | 结论 |
| --- | --- | --- |
| ① | 新建预设「验收-求职顾问」并确认持久化 | 通过（API 层） |
| ② | 带 `role_preset_id` 生成计划；详情含 `role_name`、无 `role_instructions` | 通过（API 层） |
| ③ | 编辑并删除预设 → 重启服务 → 执行待执行任务；角色仍为原名，输出体现原角色 | 通过（API 层） |
| ④ | 用已删除的 ID 生成计划 → 404 `role_preset_not_found`，不创建任务 | 通过 |
| ⑤ | 重名 409、空白/超长/非法 ID 422、未知 ID 404 | 通过 |
| ⑥ | 不带角色生成计划 → `role_name: null` | 通过（API 层） |
| — | 浏览器交互（页签、下拉框、管理弹窗、375px、键盘、焦点、预览零请求） | 待人工执行（见文末清单） |

> 说明：本次验收只覆盖 HTTP 契约与服务端行为。页面交互（Agent 页签、角色下拉、管理弹窗的新建/编辑/删除、错误时保留输入、「重新发起」复位、预览零请求）由 Vitest 的控制器用例与静态渲染断言覆盖，见 `web/src/features/tasks/*.test.*`；浏览器内的实际操作列入「待人工执行清单」。

## ① 新建预设并确认持久化 — 通过

```bash
curl -s -D - -o /tmp/acc-preset-out.json -X POST http://127.0.0.1:8000/api/tasks/role-presets \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"name":"验收-求职顾问","instructions":"你是求职顾问。请逐条比对岗位要求与简历证据：先列出匹配亮点，再指出证据缺口，最后给出可核实、可执行的简历修改建议。每条建议注明依据。使用简体中文，分点输出。"}'
```

实际输出（响应头节选 + 正文）：

```
HTTP/1.1 201 Created
cache-control: no-store
{"id":"08c3996b-b25c-471b-a96e-980d3cd0c7aa","name":"验收-求职顾问","instructions":"你是求职顾问。…",
 "created_at":"2026-11-25T11:52:23.805618+00:00","updated_at":"2026-11-25T11:52:23.805618+00:00"}
```

`GET /api/tasks/role-presets` → `HTTP/1.1 200 OK`、`cache-control: no-store`，`{"items":[…]}` 共 1 项，位于第 0 位（最新在前），键为 `created_at,id,instructions,name,updated_at`。验收前该表为空（0 项）。

## ② 带角色生成计划 — 通过

```bash
curl -sN -X POST http://127.0.0.1:8000/api/tasks/plan/stream -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' \
  -d '{"request_id":"<uuid>","goal":"验收-岗位比对：第一步基于资料中的岗位要求与简历，列出匹配亮点和证据缺口；第二步给出三条可核实的简历修改建议。","role_preset_id":"08c3996b-b25c-471b-a96e-980d3cd0c7aa"}'
```

实际输出事件：`started ×1 → delta ×196 → completed ×1`（7569 字节）。`started` 的 `id` 为 `ca44ff2a-9964-4aae-b092-f47c16bd96b0`。模型计划正文（拼接 delta，节选）：

```
{"steps": [{"title": "逐条比对岗位要求与简历，输出匹配亮点与证据缺口",
  "description": "以求职顾问视角，将用户资料中的岗位要求拆解为逐条条目，与简历内容一一对照：先分点列出每条匹配亮点及对应的简历证据…；再分点指出证据缺口…"},
 {"title": "给出三条可核实的简历修改建议",
  "description": "基于第一步识别的亮点与缺口，提出三条具体、可执行、可核实的简历修改建议；每条建议注明依据（对应哪一条岗位要求或哪一处证据缺口）…"}]}
```

`GET /api/tasks/ca44ff2a-…`：

```
status=awaiting_confirmation  role_name='验收-求职顾问'  model_id='GLM-5.3-Flash'  model_profile_id='default'  source_names=[]  error_code=None
has role_instructions key: False
keys: created_at,error_code,finished_at,goal,id,model_id,model_profile_id,request_id,result,role_name,source_names,started_at,status,steps
step 1 pending | 逐条比对岗位要求与简历，输出匹配亮点与证据缺口
step 2 pending | 给出三条可核实的简历修改建议
```

## ③ 编辑、删除预设 → 重启 → 执行：快照一致 — 通过

```bash
curl -X PUT http://127.0.0.1:8000/api/tasks/role-presets/08c3996b-… -H 'Origin: …' -H 'Content-Type: application/json' \
  -d '{"name":"验收-求职顾问-已改名","instructions":"你是代码审计员，只审查 Python 代码的安全问题，忽略其他内容。"}'   # → HTTP 200，返回 name='验收-求职顾问-已改名'
curl -X DELETE http://127.0.0.1:8000/api/tasks/role-presets/08c3996b-… -H 'Origin: …'                                       # → HTTP/1.1 204 No Content，cache-control: no-store，正文 0 字节
curl http://127.0.0.1:8000/api/tasks/role-presets                                                                           # → {"items":[]}
```

删除后、重启前，任务 `ca44ff2a-…` 仍为 `{'status': 'awaiting_confirmation', 'role_name': '验收-求职顾问'}`。随后 `pkill -f "uvicorn server.app"` 并以同一命令重启，`/api/health` 2 秒后返回 ok；重启后回读仍为 `{'status': 'awaiting_confirmation', 'role_name': '验收-求职顾问'}`。

执行（不带 `model_profile_id`，与页面「历史打开 → 默认模型」一致；请求体存于 `/tmp/acc-run.json`）：

```bash
curl -sN -X POST http://127.0.0.1:8000/api/tasks/ca44ff2a-…/run/stream -H 'Origin: …' -H 'Content-Type: application/json' \
  -d '{"sources":[{"source_id":"S1","name":"验收材料.md","text":"岗位要求（合成）：1. 三年以上 Python 后端开发经验；2. 熟悉 FastAPI 与 SQLite；3. 有开源项目或技术博客。简历（合成）：李某，2021 年至今在某公司做后端，主要语言 Java，2024 年起用 Python 写数据脚本；维护过两个 FastAPI 内部小工具；没有技术博客，GitHub 有两个个人仓库。"}]}'
```

实际输出事件顺序：`started → step_started:1 → delta… → step_completed:1 → step_started:2 → delta… → step_completed:2 → completed`（共 1411 个 delta 帧，53212 字节）。回查 `GET /api/tasks/ca44ff2a-…`：

```
{'status': 'completed', 'role_name': '验收-求职顾问', 'model_id': 'GLM-5.3-Flash', 'source_names': ['验收材料.md'], 'error_code': None}
has role_instructions key: False        started 11:53:04Z → finished 11:53:34Z（约 30 秒）
step 1 completed | 逐条比对岗位要求与简历，输出匹配亮点与证据缺口 | 输出 941 字
step 2 completed | 给出三条可核实的简历修改建议               | 输出 1689 字（= result）
```

输出是否体现原角色（而非改后的「代码审计员」）：两步输出与结果中，「岗位」「简历」「建议」均出现；「审计」「安全」出现 0 次。步 1 按「匹配亮点（每条附简历证据）/ 证据缺口」分节，例如：

```
## 二、证据缺口
1. **“三年以上 Python 后端开发经验”证据不足（缺口最大）** … 主力语言为 Java，Python 仅用于 2024 年起的数据脚本，时长约一年…
3. **SQLite 完全无证据** — 岗位要求熟悉 SQLite，简历中未出现任何与 SQLite 或其他数据库相关的内容，属于完全空白项。
```

步 2 的三条建议均按角色的「每条建议注明依据」组织（依据 / 具体写法 / 可提供的佐证），例如：

```
### 建议二：补齐 SQLite 及数据层工作证据
- **依据**：岗位要求 2“熟悉 FastAPI 与 SQLite”，对应证据缺口 3（SQLite 完全空白）。
- **具体写法**：在项目描述中明确写入数据层内容，例如“使用 SQLite 为 XX 工具设计数据存储…”
- **可提供的佐证**：建表 DDL 或数据模型图、GitHub commit 提交记录…
```

结论：预设被编辑并删除、服务重启后，任务仍以创建时的角色名称与指令执行（`role_name` 为原名，输出结构与原指令一致，改后的指令没有任何痕迹）。

## ④ 用已删除的 ID 生成计划 — 通过

```bash
curl -s -X POST http://127.0.0.1:8000/api/tasks/plan/stream -H 'Origin: …' -H 'Content-Type: application/json' \
  -d '{"request_id":"<uuid>","goal":"验收-失效角色：不应创建任务。","role_preset_id":"08c3996b-b25c-471b-a96e-980d3cd0c7aa"}'
```

实际输出：

```
HTTP/1.1 404 Not Found        content-type: application/json（不是 SSE，正文无 event 行）
{"error":{"code":"role_preset_not_found","message":"所选角色预设已不存在，请重新选择。"}}
```

任务数前后均为 5，未创建任务。页面对应行为（复位为「不使用角色预设」、重新读取列表、提示「所选角色已删除，请重新选择。」、不创建任务）由 `taskFlow.test.ts` 的 `a deleted selection resets to the default…` 覆盖；页面提示语按约定使用固定文案，而非服务端消息。

## ⑤ 错误码 — 通过

| 请求 | 实际结果 |
| --- | --- |
| `POST` 重名 `{"name":"验收-重名检查","instructions":"另一段指令。"}` | `HTTP 409` `{"code":"role_preset_exists","message":"角色名称已存在。"}` |
| `POST` 空白名称 `{"name":"   ","instructions":"指令"}` | `HTTP 422` `{"code":"invalid_request","message":"请求参数不合法"}` |
| `POST` 空白指令 `{"name":"验收-空白指令","instructions":"  \n "}` | `HTTP 422` 同上 |
| `POST` 名称 61 字 | `HTTP 422` 同上 |
| `POST` 指令 4001 字 | `HTTP 422` 同上 |
| `PUT /role-presets/not-a-uuid` | `HTTP 422` `{"error":{"code":"http_422","message":"角色标识不合法"}}` |
| `PUT` 改为自身原名（`验收-重名检查`） | `HTTP 200`（允许保留原名） |
| `PUT` 未知 UUID | `HTTP 404` `{"error":{"code":"http_404","message":"找不到该角色预设"}}` |
| `DELETE` 已删除的 `08c3996b-…` | `HTTP 404` 同上 |

页面侧对应：重名显示服务端文案「角色名称已存在。」；空白与超长由页面先行拦截（输入框 `maxLength` 60 / 4000，去空白后必填提示「名称和指令都必填。」），所以用户通常不会看到通用的「请求参数不合法」。

## ⑥ 不带角色生成计划 — 通过

```bash
curl -sN -X POST http://127.0.0.1:8000/api/tasks/plan/stream -H 'Origin: …' -H 'Content-Type: application/json' \
  -d '{"request_id":"8999597c-ccc6-4bfb-a64f-02ab384f69e1","goal":"验收-无角色：用一句话说明本机资料片段何时发送给模型。"}'
```

实际输出：`started ×1 → delta ×59 → completed ×1`。`GET /api/tasks/9d60ef9b-d7fd-4d92-8fec-8e1db0c9cbe6` → `{'status': 'awaiting_confirmation', 'role_name': None, 'model_id': 'GLM-5.3-Flash', 'error_code': None}`，1 步，无 `role_instructions` 键。列表接口回读：

```
9d60ef9b-… awaiting_confirmation None             | 验收-无角色：…
ca44ff2a-… completed           '验收-求职顾问'   | 验收-岗位比对：…
ee9c69bd-… awaiting_confirmation None             | （2026-11-24 的旧任务）
0227c98a-… cancelled           None
52648ff8-… failed              None
1631b69b-… completed           None
```

旧任务的 `role_name` 均为 `null`。

## 本次验收产生的数据（可清理）

- 预设 `08c3996b-b25c-471b-a96e-980d3cd0c7aa`「验收-求职顾问」— 已在 ③ 中删除，无需清理。
- 预设 `7a589125-24a9-4ac6-9e6c-45ff6fbb03a5`「验收-重名检查」— **仍存在**（⑤ 创建），可删除：`curl -X DELETE http://127.0.0.1:8000/api/tasks/role-presets/7a589125-24a9-4ac6-9e6c-45ff6fbb03a5 -H 'Origin: http://127.0.0.1:8000'`。
- 任务 `ca44ff2a-9964-4aae-b092-f47c16bd96b0`「验收-岗位比对…」，`completed`，2 步，`role_name` = 验收-求职顾问。
- 任务 `9d60ef9b-d7fd-4d92-8fec-8e1db0c9cbe6`「验收-无角色…」，`awaiting_confirmation`，1 步，未执行。

## 待人工执行清单（浏览器）

- [ ] 侧栏仍只有「AI 助手」一项，点击进入 `#/chat`（Chat 为入口）；页签显示 `Chat | Agent`，`Agent` 链接到 `#/task`，直达 `#/task` 可打开原任务页面。
- [ ] 从 `Chat` 页的推荐工作流卡片点击任一卡片，仍跳到 `#/task` 并把目标填入输入框（`TASK_GOAL_KEY` 交接未改动）。
- [ ] 新建任务：模型选择旁出现「角色预设」下拉（默认「不使用角色预设」）与「管理角色」按钮；不选角色可直接生成计划。
- [ ] 「管理角色」：新建「求职顾问」→ 保存后弹窗回到列表、出现「已保存角色「求职顾问」。」状态提示，关闭弹窗后下拉已选中该角色；生成计划 → 审阅页显示「角色 · 求职顾问」。
- [ ] 编辑一个未被选中的角色 → 下拉选中项不变；删除当前选中的角色（确认弹窗）→ 下拉回到「不使用角色预设」。
- [ ] 错误保留输入：名称填已存在的名称保存 → 弹窗内出现 `role=alert` 的「角色名称已存在。」，名称与指令原样保留；名称只输空格 → 「名称和指令都必填。」且不发请求。
- [ ] 列表读取失败：停掉服务后刷新页面 → 表单内出现 `role=alert` 的「无法读取角色预设。…」与「重试」；仍可不选角色生成计划（会提示模型/网络错误而非崩溃）；恢复服务点「重试」列表恢复。
- [ ] 失效角色：窗口 A 选中角色「X」，窗口 B 删除 X，窗口 A 生成计划 → 回到表单、目标保留、下拉复位为「不使用角色预设」、提示「所选角色已删除，请重新选择。」，历史中没有新任务。
- [ ] 生成计划期间与执行期间：「角色预设」下拉和「管理角色」按钮禁用。
- [ ] 点击「重新发起」「新建任务」「放弃」回到表单后，下拉为「不使用角色预设」。
- [ ] 结果页、执行中页、失败/停止页与「历史记录」抽屉中，带角色的任务显示「角色 · 名称」，旧任务不显示该行。
- [ ] 预览模式（`?preview=1#/task`）打开 DevTools Network：勾选 Preserve log 后刷新，无任何 `/api/…` 请求；页面显示示例任务的「角色 · 选购顾问」。
- [ ] 375px 宽度：头部控件换行后不溢出、不遮挡；管理弹窗宽度不超过视口（`max-w-[calc(100%-2rem)]`），内容可滚动。
- [ ] 键盘：Tab 到「角色预设」下拉可用方向键选择；「管理角色」用 Enter 打开，焦点进入弹窗（标题「管理角色」被朗读），Tab 循环停留在弹窗内，Esc 关闭后焦点回到「管理角色」；删除确认弹窗同理。
- [ ] 读屏/状态播报：保存成功、删除成功由 `role=status` 播报；保存失败与列表读取失败由 `role=alert` 播报；失效角色提示沿用页面的错误 Alert。
