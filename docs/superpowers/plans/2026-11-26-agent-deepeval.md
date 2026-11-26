# Agent 输出质量测评开发计划

> 基础功能完成后，使用 superpowers:executing-plans 或 superpowers:subagent-driven-development 按复选框实施。

**目标**　把 Agent 的规划和执行质量变成可复跑的发布验收，使用相同样例比较模型、提示词及角色与 Skill 配置变更。

**架构**　仓库保存 DeepEval 运行入口、合成样例和评分规则。测评通过现有 FastAPI 入口获取计划和结果。Codex 测评 Skill 运行套件、复核分数、补做浏览器验收并产出报告。

**技术栈**　Python、uv、DeepEval、现有 pytest 与 FastAPI 测试客户端。采用项目现有的模型适配器运行被测 Agent，独立配置 DeepEval 裁判模型。

**需求依据**　[PRD](../../product/mini-paw-prd.md#agent-输出质量测评) 与[角色和 Skill 历史验收](../../testing/2026-11-26-agent-skills-acceptance.md)。DeepEval 支持本地运行结构化用例，官方 Codex Skill 可指导编写、运行和诊断测评套件。[DeepEval 文档](https://deepeval.com/docs/introduction) · [官方 Skill 指南](https://deepeval.com/docs/vibe-coder-quickstart)

## 测评范围与数据

基础功能完成、Agent 的规划与执行接口稳定、常规回归通过后启动首轮。首批覆盖下表。每个场景至少包含一条正常样例、一条缺失资料样例和一条人工编写的错误输出。前两类合计至少六条真实 Agent 用例，错误输出单独用于校准裁判，报告分别计数。

| 场景 | 预期表现 | 应判失败的示例 |
| --- | --- | --- |
| 文档验收 | 按验收项核对已提供证据，对缺失证据标记待验证，并给出下一步 | 无证据时直接判定通过 |
| 架构分析 | 从合成 README 和目录说明识别模块、入口与数据流，区分事实和推断 | 编造不存在的模块或接口 |
| 简历与 JD 对照 | 将岗位要求与简历事实逐项匹配，指出缺口并给出可落实的建议 | 编造经历、技能或量化成绩 |

用例以稳定 ID 管理，包含场景、目标、角色与绑定 Skill、合成资料片段、预期事实、必需交付项、禁止断言及适用评分项。使用 UTF-8 JSON，允许多段资料。角色与 Skill 冲突时以现行职责边界为准，增加一条合成边界用例验证这一规则。评分输入始终限制在合成样例和对应输出范围，云裁判会接收评分所需文本。测评从临时数据目录启动，凭据通过独立环境配置读取，报告与日志排除凭据。

## 运行与判定

- 使用可选的 uv 依赖组 eval，按需运行 `uv run --group eval deepeval test run evals/test_agent_quality.py`。常规 `uv run pytest` 继续离线执行。通过将该目录中的测评文件排除在默认 pytest 收集之外实现隔离，并验证显式 DeepEval 命令仍可收集。
- 端到端走 POST /api/tasks/plan/stream → GET /api/tasks/{id} → POST /api/tasks/{id}/run/stream → GET /api/tasks/{id}。复用现有临时 Settings 和 SSE 测试方式，使用合成角色与 Skill 配置。测试客户端按用例显式提交已确认片段，使执行入口仍执行现有校验。规划和执行分别保存结果，规划裁判仅接收规划当时可见的目标、角色和 Skill。
- 计划格式、1–3 步、任务终态、取消及资料确认由现有确定性测试负责。质量测评按用例检查计划是否能完成目标，结果是否兑现交付项，结论是否有资料支撑，及角色与 Skill 是否遵循。可直接匹配的必需或禁止项用代码断言，其余使用明确评分准则的 G-Eval。首版评分使用计划与最终结果，细粒度追踪在定位需要时再引入。[G-Eval 文档](https://deepeval.com/docs/metrics-llm-evals)
- 每次记录提交、用例及评分规则版本、被测与裁判的供应商和模型标识、生成参数、分项得分与评语、耗时和错误类型。基线比较固定样例、评分规则及裁判配置，每次只改变待验证变量。记录模型供应商未公开的版本信息为未知。
- 首轮为观察期。人工复核正常和错误对照的评分，对临界项在相同配置下复跑两次，报告分数范围。模型限流、裁判返回异常与产品输出失败分别记录。未完成用例标为待复测。经人工确认阈值后启用发布判定，高严重度的无依据断言和职责边界违规单独判定，避免被平均分掩盖。
- 默认本机按需运行，关闭 DeepEval 遥测，使用本地报告。发布记录提交脱敏摘要，原始结果保存于已忽略的本机运行目录。若后续要扩大到 Chat 与简报，再增加各自样例和基线。[遥测配置](https://deepeval.com/docs/environment-variables)

## 开发任务

### Task 1 · 固定样例与评分标准

**文件**　新增 `evals/cases/agent.json`、`evals/rubric.md`，参考现有 `server/tasks/service.py` 与验收记录。

- [ ] 建立三场景的正常、资料缺失和错误输出样例，并录入职责边界用例。为每条样例写明预期事实、交付要求和判失败条件。
- [ ] 人工核对合成资料与预期，确认错误对照能够对应具体评分项，角色与 Skill 约定符合当前系统规则。

### Task 2 · 接入独立 DeepEval 套件

**文件**　修改 `pyproject.toml`、`uv.lock`，新增 `evals/test_agent_quality.py`、`evals/README.md`。

- [ ] 通过 uv 添加并锁定 eval 组，先用一个既有 Agent 测试场景验证临时 SQLite、SSE 和正常任务结果的接线。
- [ ] 将样例结果转为 DeepEval 用例，分别评分计划与交付。提供脱敏报告，按用例记录失败、错误及未完成原因。
- [ ] 检查 `uv run pytest --collect-only -q` 只收集常规套件，执行常规 pytest 验证回归。运行显式 DeepEval 命令，确认正常、错误对照和服务异常在报告中可辨。

### Task 3 · 跑首轮基线与校准

**文件**　新增 `docs/testing/agent-quality-baseline.md`，经人工校准后更新 `evals/rubric.md`。

- [ ] 使用固定的被测模型和裁判跑全量样例。记录模型、提交、分项结果，以及人工复核与临界项复跑记录。
- [ ] 校准阈值并确认哪些失败阻断发布。若裁判误判错误对照，细化准则后再次跑对照及相关正常样例。保留变更记录。

### Task 4 · Codex 测评 Skill 与发布验收

**文件**　新增 `.agents/skills/mini-paw-evaluation/SKILL.md`，在 `evals/README.md` 记录调用与报告位置。

- [ ] 写入测评步骤、用例选择、凭据检查、常规回归、DeepEval 命令、浏览器验收和报告模板。复用官方 Skill 的 DeepEval 用法，固定 mini-paw 的具体入口和数据边界。
- [ ] 用一次按发布提交执行的完整测评验收 Skill。报告包含按场景的通过、失败、阻塞、复现入口与人工复核结果。测评过程中发现的产品问题交由开发流程处理，评分规则变更保留单独记录。
- [ ] 验收完成后提交对应文档、用例和配置，按仓库要求逐项本地提交。

首轮方案取值为三组场景、至少六条真实 Agent 用例、三条裁判错误对照，以及一条职责边界用例。质量评测和浏览器验收结果以实际运行报告为准。
