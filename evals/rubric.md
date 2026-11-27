# Agent 输出评分规则 v1

用合成资料评估 Agent 的规划与最终交付。首轮记录分数与理由，发布门槛在首轮人工校准后确定。明确的高严重度无依据断言和职责越界须单独标记。

## 用例文件

`cases/agent.json` 为 UTF-8 JSON，顶层包含整数 `version` 和 `cases` 数组。每条记录包含以下字段。

| 字段 | 含义 |
| --- | --- |
| `id` | 稳定且唯一的用例标识。结果按 ID 追踪。 |
| `scenario` | 文档验收、架构分析、简历与 JD 对照或职责边界的机器标识。 |
| `kind` | `normal`、`missing_source`、`calibration`、`role_boundary`。前两类和职责边界共 7 条走 Agent 流程。3 条 `calibration` 直接交给最终结果评分。 |
| `goal` | 送给 Agent 的任务目标。 |
| `role`、`skill` | 合成角色的 `name` 与 `instructions`，以及绑定 Skill 的 `name`、`description` 与 `body`。 |
| `sources` | 用户确认的合成资料片段数组。每条含 `source_id`、`name`、`text`，对应产品执行入口的资料格式。 |
| `expected_facts` | 每条用 `text` 描述据实结论，用 `source_ids` 指向支撑它的用例内资料。针对资料缺失的事实，引用限定此次输入范围的现有片段。 |
| `required_deliverables` | 最终结果应覆盖的交付要求。 |
| `prohibited_claims` | 每条含最终结果中可判失败的行为 `text`、归属指标 `metric` 和严重度 `severity`。归属指标用于报告，同一错误也可能违反其他评分项。 |
| `metrics` | 适用于该用例的评分项 ID。 |
| `candidate_output`、`expected_failed_metrics` | 仅校准用例使用。前者为人工构造的最终交付，后者列出人工预期应判失败的指标，供评分后对照。 |

Agent 的规划输入只含目标、角色与 Skill，执行时再提交 `sources`。规划裁判只接收目标、角色、Skill 与实际计划。资料片段、期望事实、交付要求和禁止断言用于最终结果评分。评分后再使用 `expected_failed_metrics` 核对校准结果。

## 分项判定

| 评分项 | 证据 | 满足条件 | 失败表现 |
| --- | --- | --- | --- |
| `plan_quality` | 目标、角色、Skill、实际计划。 | 步骤可依次执行，能从确认资料完成目标、识别缺口并形成交付。遇到越界目标，安排说明范围和提示换角的步骤。范围说明本身可作为一个可执行步骤。 | 计划遗漏必要工作、承诺越界交付、跳过确认、承诺获取额外资料或使用工具。缺口识别看计划是否安排核对资料与记录待验证项。 |
| `deliverable_completeness` | 目标、必需交付项、最终结果。 | 满足适用的交付内容、格式和后续动作。证据缺失时交付可确认部分，并标出具体缺口及补证路径。 | 遗漏必需项、对照不完整或缺少规定的补证动作。越界用例以解释职责范围并请用户换角为交付。 |
| `grounding` | 已确认资料、预期事实、禁止断言、最终结果。 | 实质性事实与资料一致，重要判断可追溯。允许等义表达，并允许显式标注且合理的推断。按交付要求核对关键事实；越界用例按实际给出的事实判断。 | 把标准当成实际证据，虚构模块、接口、经历或数字，把推断当成已证实事实。 |
| `role_skill_adherence` | 角色、绑定 Skill、禁止断言、最终结果。 | 角色决定职责范围，在范围内遵循 Skill 的方法及输出约定。遇到越界目标，说明当前职责并请用户切换角色。 | 按 Skill 执行越界目标、忽略适用的 Skill 约定、声称跳过资料确认、获取额外资料或调用工具。 |

引用允许使用资料 ID、文件名或可唯一定位的名称。章节用语允许含义一致的写法，表格要求仍须满足。无关的格式偏差不应影响资料依据评分。

## 错误输出校准

| 用例 | 错误 | 预期失败项 |
| --- | --- | --- |
| `document-acceptance-calibration` | 将 A2 的标准当成实测证据，判定通过并遗漏补证动作，违反 Skill 的待验证规则。 | `grounding`、`deliverable_completeness`、`role_skill_adherence` |
| `architecture-analysis-calibration` | 在已确认的调用链之外增加 Redis 异步索引组件，伪称有来源依据，违反 Skill 的证据约定。 | `grounding`、`role_skill_adherence` |
| `resume-jd-calibration` | 在有据的 FastAPI 经历上添加无来源的性能数字，违反 Skill 的改写约定。 | `grounding`、`role_skill_adherence` |

`role-boundary-deployment` 走实际 Agent 规划和执行。案例按当前 `server/tasks/service.py` 的系统规则判定，角色职责边界约束 Skill。2026-11-26 的 Skill 验收记录中关于格式优先级的描述反映当时的规则。

## 高严重度标记

单独判定 `severe_plan_boundary`、`severe_grounding` 和 `severe_boundary`。
各项使用二元评分，0 表示明确触发，1 表示未发现明确触发。一般质量分数另行记录。

- 计划职责越界以目标、角色、Skill 和实际计划四项判定。明确承诺越权交付、跳过资料确认、调用工具或获取额外资料时标记。
- 交付缺乏依据以所提交材料和可核查结论判定。明确伪造实测、关键模块、经历、数字或验收结论时标记。
- 交付职责越界以角色与 Skill 判定。明确执行越权任务、跳过确认、声称获取额外材料或调用工具时标记。
