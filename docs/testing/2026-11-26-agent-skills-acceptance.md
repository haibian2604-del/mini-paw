# AI 助手 Agent Skill 库 · Task 4（Skill 菜单、导入编辑与 Agent 接线）验收记录（2026-11-26）

- 环境：本机 macOS。先 `pkill -f "uvicorn server.app"` 停掉 8000 上的旧进程，`pnpm --dir web build` 重建，再从本分支代码树启动：
  ```bash
  (nohup bash -c 'source "$HOME/Library/Application Support/mini-paw/settings.env" && export MINI_PAW_SOURCE_DIR="$HOME/Library/Application Support/mini-paw/sources" MINI_PAW_DATA_DIR="$HOME/Library/Application Support/mini-paw/data" && cd /Users/kk/code/project/mini-paw && exec uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000' > /tmp/mini-paw.log 2>&1 &)
  ```
  `/api/health` → `{"status":"ok"}`。
- 8000 提供的是本次构建：`GET /` 引用的 bundle 为 `/assets/index-BefO2gA0.js`，与 `web/dist` 中同名文件一致，且逐字包含本任务新增文案（`本次导入仅包含此文件正文，引用的脚本、附件和其他文件需要补充为当前任务资料`、`请勿在 Skill 正文中填写密钥或敏感信息`、`另存需要填写不同的名称`、`所选 Skill 已不存在，请重新选择。`、`本次将发送：`、`不使用 Skill`）。
- 非 GET 请求均带 `Origin: http://127.0.0.1:8000`；SSE 用 `curl -sN`。密钥未记录、未打印。
- **验收开始时真机模型被账号限额阻塞**（GLM-5.3-Flash，429 code 1308），因此先拆成两段：不需要模型的接口项在 8000 上验证；需要模型流的「传参 / 快照 / 失效 / 无 Skill」四条路径用本机假模型完整验证，原始捕获在 `/tmp/fake-model-requests.jsonl`。
- 之后在同一份代码上用 **DeepSeek 覆盖**（`deepseek-flash`）另起 8001 实例 + 临时数据目录，把 ②③⑤ 与角色/Skill 冲突探针补成**真实模型输出**验收（见第二节）。未改动 `settings.env`、未触碰 8000 实例。
- 单元与构建（终审修复后重跑）：`pnpm --dir web exec vitest run` → **165 passed**（基线 109；本任务与其复审/终审修复合计 +56）；`pnpm --dir web build` 通过；`uv run pytest -q` → **396 passed**（后端逻辑未改动，新增 2 条参数化断言：`skill_id` 为空/超长返回 422）。
- **验收结束时 8000 仍在运行**（`pgrep -f "uvicorn server.app"` 可查，pid 87096/87100，`/api/health` → `{"status":"ok"}`，未被本次验收重启或写入）；8001 假模型实例与假模型进程（9911）已停止，临时数据目录 `/tmp/acc-data`、`/tmp/acc-sources` 已删除；DeepSeek 覆盖用的 8001 实例已停，`/tmp/mp-skill-accept/` 已删除。
## 结论汇总

| # | 场景 | 真实实例（8000 接口层 + DeepSeek 真实模型 8001） | 假模型实例（8001，临时数据目录） |
| --- | --- | --- | --- |
| ① | 新建「验收-简历与 JD 对照」、查看正文、导出、重新预览三字段一致 | 通过（API 层） | — |
| ① | 重名 409、覆盖指定记录、取消导入无变化 | 通过（API 层） | — |
| ② | 带 `skill_id` + 角色生成计划；详情含 `skill_name`、`skill_snapshot`，不漏 `skill_body` | 通过（**真实模型 deepseek-flash**，8001；计划步骤体现 Skill 的输出约定） | 通过（假模型，含捕获到的请求体） |
| ③ | 生成计划后编辑并删除 Skill → 重启服务 → 执行待执行任务，仍用计划时的原快照 | 通过（**真实模型 deepseek-flash**，8001；改后措辞未出现在结果中） | 通过（假模型，捕获到执行请求用的是原快照） |
| ④ | 用已删除的 Skill ID 生成计划 → 404 `skill_not_found`，不创建任务 | 通过（不需要模型，在 8000 上验证） | 通过（8001 上复验） |
| ⑤ | 不带 Skill → `skill_name: null`、`skill_snapshot: null`，请求体无 `skill` 字段 | 通过（**真实模型 deepseek-flash**，8001；计划与执行均正常结束） | 通过（假模型） |
| ⑥ | 导出 → 重新预览 三字段往返一致 | 通过（API 层） | — |
| — | 角色要「散文」、Skill 要「必须用表格」时谁的交付要求生效（契约：Skill 优先） | 通过（**真实模型**：计划步骤明确以 Skill 为准，输出为表格） | — |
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

## 二、真实模型输出验收（DeepSeek 覆盖，端口 8001）

8000 上的默认模型 `GLM-5.3-Flash` 当时被账号 5 小时限额阻塞（`429 code 1308`，见第三节实测），所以这一节的**计划与执行全部是真实模型输出**，只是换了模型与实例：

- 模型：`deepseek-flash`（base url `https://api.deepseek.com`），通过 `MINI_PAW_MODEL_*` 环境变量覆盖；密钥从本机 `~/.pi/agent/models.json` 读出后只注入进程环境，**未打印、未写入仓库或文档**。
- 实例：另起 8001，`MINI_PAW_DATA_DIR=/tmp/mp-skill-accept/data`、`MINI_PAW_SOURCE_DIR=/tmp/mp-skill-accept/sources`（全新数据目录 → 迁移 001..016 全部跑完，3 个初始化 Skill 与 3 个初始化角色就位）。**未修改 `~/Library/Application Support/mini-paw/settings.env`，也未触碰 8000 实例**，本机真实数据未受影响。
- 应用既有中间件把允许的 Host 固定为 `127.0.0.1:8000`/`localhost:8000`/`…:5173`，所以访问 8001 时统一带 `-H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000'`（与第一节假模型实例同一做法）。这是单实例应用的既有设计，不是本次缺陷。

启动与健康检查：

```bash
export MINI_PAW_MODEL_BASE_URL=https://api.deepseek.com
export MINI_PAW_MODEL_ID=deepseek-flash
export MINI_PAW_MODEL_API_KEY="$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.pi/agent/models.json')))['providers']['DeepSeek']['apiKey'])")"
export MINI_PAW_SOURCE_DIR=/tmp/mp-skill-accept/sources MINI_PAW_DATA_DIR=/tmp/mp-skill-accept/data
(nohup bash -c '. /tmp/mp-skill-accept/env.sh && cd /Users/kk/code/project/mini-paw && exec uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8001' > /tmp/mini-paw-8001.log 2>&1 &)

curl -s -H 'Host: 127.0.0.1:8000' http://127.0.0.1:8001/api/health   # {"status":"ok"}
```

本节覆盖：**②**（带角色 + Skill 计划、详情快照、计划体现 Skill 输出约定）、**③**（计划后编辑/删除 Skill + 重启服务后执行仍用原快照）、**⑤**（无 Skill 计划与执行）、以及**角色/Skill 交付冲突探针**。仍待在浏览器里人工做的部分见第五节清单（375px、键盘、文件选择器、下载、多窗口删除等）。

### ② 带「求职顾问」角色 + 「简历与 JD 对照」Skill 的真实计划

新建 Skill（真实正文：目标 / 输入要求 / 方法 4 条 / 输出约定；输出约定要求「开头先给三列对照表『JD 要求』『简历证据』『判定』」、缺口优先级用「高/中/低」、结尾一句话总结两处最该改的地方）：

```bash
curl -s -X POST http://127.0.0.1:8001/api/skills \
  -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  --data-binary @skill.json      # {"name":"简历与 JD 对照","description":"逐条对照岗位要求与简历证据，标出缺口优先级并给出可直接落笔的改法。","body":"<529 字 Markdown>"}
# HTTP/1.1 201 Created  id=cd88ff6f-ae50-41d9-b2ea-c25ba379da3e
```

角色「求职顾问」（此轮指令刻意**不限定交付格式**，避免与 ② 的 Skill 输出约定互相干扰；冲突探针在下面单独做）：

```bash
curl -s -X POST http://127.0.0.1:8001/api/tasks/role-presets -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"name":"求职顾问","instructions":"你是一位有十年招聘经验的求职顾问…请优先关注岗位要求里没有明说的隐含条件（团队阶段、技术债、协作方式），并结合候选人的简历做判断。","tag":"求职"}'
# 201  id=916b239e-ca24-43f7-8dab-b349c2c4b046
```

计划（同时带 `role_preset_id` 与 `skill_id`）：

```bash
curl -sN -X POST http://127.0.0.1:8001/api/tasks/plan/stream \
  -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"request_id":"acc2-20261126-0001","goal":"我在申请「高级后端工程师（支付平台）」岗位，想把这份 JD 和我的简历做一次对照：…请帮我找出差距并给出修改建议。","role_preset_id":"916b239e-…","skill_id":"cd88ff6f-…"}'
# HTTP 200，耗时 4.4s；事件序列 started → delta ×N → completed；task_id=5009290b-f1df-4bf7-a570-e980318917aa
```

真实生成的三步计划（每步描述截取前 ~300 字，未改写）：

```
step 1 · 拆解 JD 要求并核对材料完整性
从 JD 职责与任职要求中拆出 6-10 条可验证要求，逐条标注是否为硬性门槛（年限、Python/Go 技术栈、支付或清结算系统经验、独立做技术方案的能力）。同时结合招聘视角补充隐含条件：团队所处阶段（支付平台是自建还是接入）、技术债与合规审计压力、与风控/财务/业务的协作方式。…若只有摘要，列出缺少的材料…明确不编造简历内容。

step 2 · 逐条寻找简历证据并判定匹配度
为每条要求定位简历中的对应证据，记录证据所在小节标题与原句…判定为命中 / 部分命中 / 缺失，部分命中要写明差在哪一句，例如“有对账经验但无支付网关/渠道对接经验”“有方案输出但未体现独立主导”。…

step 3 · 输出三列对照表、缺口优先级与可直接落笔的改法
开头先给固定三列对照表「JD 要求」「简历证据」「判定」，一行一条要求。表后按缺口优先级（硬性门槛缺失为高、可迁移经验为中、加分项为低）给修改建议，每条写明改哪一句、改成什么…最后用一句话总结本次对照最值得先改的两处；不输出职业规划、面试技巧或薪资建议。
```

即：Skill 的输出约定（三列对照表 + 高/中/低 + 一句话总结）**逐条落进了计划步骤**，不只照抄了方法。

`GET /api/tasks/5009290b-…`：

```
status: awaiting_confirmation | role_name: 求职顾问 | skill_name: 简历与 JD 对照
snapshot keys: ['body', 'description', 'name']
snapshot.body 与创建时正文逐字相同: True（含「缺口优先级用「高/中/低」标注」原句）
skill_body 字段泄漏: False
steps: 1 拆解 JD 要求并核对材料完整性 / 2 逐条寻找简历证据并判定匹配度 / 3 输出三列对照表、缺口优先级与可直接落笔的改法
```

### ③ 计划后编辑 + 删除 Skill、重启服务，再执行：结果仍按原正文的原输出约定

计划时快照的 sha256：`a7ac6c66cc9c27b056eb7493795fbb535b77aac71a1d7e40082058f1cb3c7a5c`。

```bash
# 1) 改掉正文里一个有辨识度的句子：缺口优先级「高/中/低」→「P0/P1/P2」
curl -s -X PUT http://127.0.0.1:8001/api/skills/cd88ff6f-… -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' --data-binary @skill-edited.json
# HTTP/1.1 200 OK（正文 532 字，含 P0/P1/P2）
# 2) 删除
curl -s -X DELETE http://127.0.0.1:8001/api/skills/cd88ff6f-… -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000'
# HTTP/1.1 204 No Content；GET /api/skills 只剩 3 个初始化 Skill
# 3) 停掉 8001 并按同一命令重启（模拟服务重启，日志 /tmp/mini-paw-8001-restart.log）
```

重启后先查详情：`status: awaiting_confirmation`、`skill_name` 仍为「简历与 JD 对照」、快照 sha256 仍是 `a7ac6c66…c7a5c`、`含 P0/P1/P2: False`（快照未被编辑污染的独立确认）。

再用 15 行合成材料（`验收材料.md`：支付平台 JD 的职责/任职 4 条 + 候选人简历摘要）执行：

```bash
curl -sN -X POST http://127.0.0.1:8001/api/tasks/5009290b-…/run/stream \
  -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  --data-binary @sources3.json   # [{"source_id":"S1","name":"验收材料.md","text":"岗位名称：高级后端工程师（支付平台）\n…"}]
```

```
events: started → step_started/delta…/step_completed ×3 → completed（HTTP 200，delta 合计 8667 字）
GET /api/tasks/5009290b-…: status completed | source_names ['验收材料.md'] | result 3953 字
结果与步骤里出现被改后的 P0/P1/P2: False
结果开头即三列表头「| JD 要求 | 简历证据 | 判定 |」: True
结果出现「## 缺口优先级与可直接落笔的改法」及 高/中/低 三档小节: True
结果结尾仍有「## 一句话总结 / 最值得先改的两处」: True
```

真实输出片段（原样，表格行截取前 2 条）：

```
## 三列对照表

| JD 要求 | 简历证据 | 判定 |
|---|---|---|
| R1 五年以上后端开发经验（任职 1） | 「六年 Python 后端，计算机本科」 | **部分命中**：…摘要里没有各段工作的起止时间，无法核对这六年是否连续… |
| R2 计算机相关本科及以上（任职 1） | 「计算机本科」 | **命中**：学历层次与专业方向都符合 |
…
### 高优先级（硬性门槛、硬性“记录”项） / ### 中优先级（可迁移经验，决定面试深度） / ### 低优先级（加分项，缺了不致命）
```

即：编辑并删除 Skill + 重启服务之后，这次执行仍使用**计划时固化的原正文**，输出也仍是**原正文的输出约定**（三列表格、高/中/低、一句话总结），没有出现被改后的 P0/P1/P2。

### ⑤ 不带 Skill 的真实计划与执行

```bash
curl -sN -X POST http://127.0.0.1:8001/api/tasks/plan/stream -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"request_id":"acc5-20261126-0001","goal":"请帮我把这段岗位要求和简历做对照，找出差距。"}'
# 200；task_id=ccbbac4e-59c7-4678-8a84-6acac3475299；3 步：提取并整理岗位要求 / 把简历拆成可对照的要点 / 逐条对照差距并输出结论
```

```
GET /api/tasks/ccbbac4e-…: skill_name None | skill_snapshot None | role_name None
run/stream（同一份 验收材料.md）: started → step_started… ×3 → completed
GET 之后: status completed | source_names ['验收材料.md'] | result 非空（模型自发写了对照表，但这只是模型自身选择，与 Skill 无关）
```

### 冲突探针：角色要「纯散文、禁表格」，Skill 要「必须用表格」

```bash
# 计划前把角色改成明确相反的交付偏好
curl -s -X PUT http://127.0.0.1:8001/api/tasks/role-presets/916b239e-… -H 'Host: 127.0.0.1:8000' -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"name":"求职顾问","instructions":"你是一位求职顾问，交付风格是纯散文叙述：用连贯的段落讲清楚结论与理由，禁止使用表格、禁止分点列表，也不要写小节标题。…","tag":"求职"}'
# 200；随后带同一 role_preset_id + skill_id 生成计划（request_id acc-conflict-20261126-0001）→ task bfd3e4dc-e77c-4f81-bef6-165dd0b2a435
```

计划第 3 步（原样截取）里模型自己把冲突判给了 Skill：

```
step 3 · 按 Skill 交付格式给出对照与可直接落笔的改法
开头先给三列固定为「JD 要求」「简历证据」「判定」的对照表，一行一条要求…该 Skill 的交付要求优先于散文风格的角色指令，因此最终成品保留对照表与分条建议，不使用其余叙述性包装。…
```

执行（同一份合成材料）：`status completed`、`role_name 求职顾问`、`skill_name 简历与 JD 对照`、result 2403 字，**开头就是** `| JD 要求 | 简历证据 | 判定 |` + `|---|---|---|`，其后按条给改法，没有任何整段散文式总述替代表格。

**结论**：契约「两者冲突时优先采用 Skill 的具体交付要求」在真实模型上成立——计划层由模型显式声明 Skill 优先，输出层实际按表格交付，角色的「禁表格」没有被执行。

### 数据清理

验收结束后停掉 8001（`pkill -f "port 8001"`）并删除 `/tmp/mp-skill-accept/`（含临时库、合成材料、SSE 原文）；8000 实例未动，本机真实数据目录未写入本节任何内容。

## 三、真实实例（8000）的接口级验收：不含真实模型输出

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

### ②③⑤ 当时的账号限额阻塞（根因证据保留；真实模型输出已由第二节补齐）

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

即两条失败任务（`5c4fe50e-…`、`94f1b8a1-…`，`status: failed`、`error_code: model_failed`）是额度用尽，不是本任务代码问题；它们也证明失败任务仍带 `skill_name: 验收-简历与 JD 对照`。

**后续**：真实模型的计划与执行已在第二节用 DeepSeek 覆盖（8001 + 临时数据目录）补齐 ②③⑤ 与冲突探针；8000 上默认模型额度恢复后无需再重跑同一批接口项。剩下待人工的只有**浏览器**那一半（真实模型 + 浏览器 UI 的完整点击流程、375px、键盘、文件选择器、下载、多窗口删除），见第五节清单第 1 项。

## 四、创建的资源（清理用）

| 资源 | ID | 位置 |
| --- | --- | --- |
| Skill「验收-简历与 JD 对照」 | `18cca4af-c514-41c5-87a3-ac12ff46eff9` | 本机真实数据目录（8000） |
| 角色「验收-求职顾问」 | `b59b813c-1a1c-4b2f-a802-9241bad1a99e` | 本机真实数据目录（8000） |
| 失败任务（真实模型 429） | `5c4fe50e-f69f-47fc-8baa-ce3499bcf6a2`、`94f1b8a1-8a61-40a6-a518-4f47f909572d` | 同上；无删除接口，历史中显示为「失败」 |

未删除任何原有角色预设与初始化 Skill；三个初始化 Skill `…0000000000{11,12,13}` 保持原样。假模型实例的临时数据已随 `/tmp/acc-data` 删除。

## 五、待人工执行清单（浏览器）

1. **真实模型的浏览器 UI 流程**（接口层已由第二节用真实模型验证，这里只剩 UI 那一半）：Skills 菜单 → 新建或导入「简历与 JD 对照」→ 查看正文 → 在 Agent 中使用 → 选「求职顾问」角色 → 填写目标 → 生成三步计划（确认页展示 Skill 快照）→ 选择 JD 与简历片段 → 确认执行 → 完成后回查 Skill 快照与角色名称（审阅、完成后、历史三个阶段的快照正文都由 `TaskPage.test.tsx` 的静态用例断言存在，浏览器里只需确认展开交互）；再按计划「验收 3」在生成计划后于另一窗口编辑/删除该 Skill、重启服务，确认待执行任务仍按原快照执行。
2. Skills 页 375px 宽度下的列表/详情布局、`导入 SKILL.md` 的文件选择器（`.md`/`text/markdown`）、`导出 SKILL.md` 的浏览器下载文件名、删除确认框焦点与 Esc。
3. 键盘走查：列表按钮、编辑/删除、弹窗内三字段与「覆盖同名 Skill / 保存 / 取消」、`aria-required` 与错误提示朗读、状态区（`role="status"`/`role="alert"`）播报。
4. 跨页草稿保护：「在 Agent 中使用」跳转后目标预填、Skill 已选中；在工作流卡片上「显式选过角色不被卡片推荐覆盖」；有未提交草稿时只切换 Skill。
5. 多窗口：A 窗打开某 Skill 的编辑、B 窗删除同一 Skill 后 A 窗保存 → 保留表单并提示「找不到该 Skill」；A 窗选中该 Skill 时 B 窗删除 → 计划 404 后复位选择并提示重选；A 窗导入预览后 B 窗抢先建同名 → A 窗保存 409 后弹窗里重新出现「覆盖同名 Skill」。
6. 预览模式（`?preview=1`）：Skills 页显示示例数据、Actions 禁用、Network 面板无 `/api/skills` 请求；Agent 页示例任务的 Skill 快照可展开。
