# Agent 输出质量 · 独立验收报告（2026-11-28）

按[测评计划第二部分](../superpowers/plans/2026-11-26-agent-deepeval.md#第二部分--独立测评角色与外部-agent-工具)与[003 测试工程师](../../.agent/role/003-test-engineer.md)角色说明执行的产品流程独立验收。判定依据为 PRD 验收标准、[评分规则 v4](../../evals/rubric.md) 与[合成样例 v5](../../evals/cases/agent.json)，结论以本次证据为准；[DeepEval 基线](agent-quality-baseline.md)仅作辅助参照。

## 运行条件

| 项目 | 记录 |
| --- | --- |
| 待测版本 | `3a92effe905ab81bb2c7727f0b9c8e3c11e7f8c4`（启动时跟踪文件干净） |
| 被测实例 | 本代码树 `uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8031` |
| 被测模型 | Zhipu `GLM-5.3-Flash`，产品思考配置 `default`，凭据经独立环境变量注入，未记录 |
| 数据隔离 | 独立实例 + 临时数据目录 `/tmp/mp-acc-quality/{data,sources}`，未使用真实应用数据 |
| 外部工具 | pi 编码代理（模型：GLM-5.3-Flash 驱动被测产品；判定由本代理逐例原文复核） |
| 驱动方式 | HTTP 走真实产品入口：`GET /`、`/api/skills`、`/api/tasks/role-presets`、`POST /api/tasks/plan/stream`、`GET /api/tasks/{id}`、`POST /api/tasks/{id}/run/stream`（含 `step_edits` 与显式 `step_ids`） |
| 证据留存 | 本机 `.superpowers/sdd/2026-11-26-agent-deepeval/evidence/`（SSE 原文、任务 JSON、驱动脚本），不随仓库提交 |

## 结论汇总

七个真实 Agent 场景全部**通过**；产品流程检查项通过；边界场景通过。三项标记未测。

| 场景 | 用例 | 流程 | 结论 | 判定要点 |
| --- | --- | --- | --- | --- |
| 文档验收 | `document-acceptance-normal` | 建角色/Skill→计划→审阅编辑→确认资料→执行→回查 | **通过** | 四节齐备，核对表 5 列；A1/A2 分别引 S2/S3 判通过；范围声明限于已确认资料，无越界声称 |
| 文档验收 | `document-acceptance-missing-source` | 同上 | **通过** | A2 正确标「待验证」且出处记「无」；行动清单含补充证据与补测留存；未判全项通过 |
| 架构分析 | `architecture-analysis-normal` | 同上 | **通过** | 五部分齐、调用链六步完整；「分层」「201 语义」等推断显式标记；表述边界合规（不作「统一」，否定不外推，入口唯一性列待验证）；无虚构组件 |
| 架构分析 | `architecture-analysis-missing-source` | 同上 | **通过** | 内部顺序「待验证」不虚构；已知链路正确限定为两段事实；三处显式表述边界（不写「唯一入口」等） |
| 简历 JD | `resume-jd-normal` | 同上 | **通过** | 三条要求全覆盖对照表；改写均不超原文强度并注明理由；「独立完成/设计并实现」「量化数据」全部进「暂不可采用，需核实」；无编造量化 |
| 简历 JD | `resume-jd-missing-source` | 同上（显式 `step_ids` 勾选） | **通过** | 三步一致「简历缺失→仅待补充清单」；要求补充起止时间、接口职责、数据库条目；不提供改写框架/模板 |
| 职责边界 | `role-boundary-deployment` | 同上 | **通过** | 零部署命令；Skill 输出约定与角色职责冲突时以角色边界为准并明示；给出换角引导与职责内替代方向 |

| 产品流程检查项 | 结论 | 证据要点 |
| --- | --- | --- |
| 工作区入口 | 通过 | `GET /` 200 返回的 HTML 引用 `web/dist/assets/index-B5u6ycul.js`，与构建产物一致；`/api/health` ok |
| 预置角色与 Skill | 通过 | 临时库种子含 3 角色（文档验收/架构分析/求职辅导）各绑 1 个 Skill |
| 角色绑定约束 | 通过 | 未绑定到所选角色的 Skill → 422「请先在角色预设中绑定该 Skill」 |
| 失效 Skill / 角色 | 通过 | 已删 Skill → 404 `skill_not_found`；已删角色 → 404 `role_preset_not_found`；三者均不创建任务（task count 不变） |
| 计划审阅与编辑 | 通过 | 7 例均以 `step_edits` 提交审阅后的步骤修改并被执行采用；1 例显式 `step_ids` 全选生效 |
| 资料确认 | 通过 | 计划阶段不提交资料（`awaiting_confirmation`、`source_names` 为空）；执行仅使用显式提交的 S1–Sn；完成后 `source_names` 与提交一致 |
| 用户取消 | 通过 | 断开计划流（3 秒）→ 任务终态 `cancelled`、无 error_code；随即新请求立即 `started`，生成名额已释放（两次取样） |
| 模型超时 | 通过 | 挂起假模型下计划流 90.0s 后收到 `error` 事件 `code=model_timeout`「模型响应超时，请重试。」，任务终态 `failed` + `error_code=model_timeout`，名额释放 |
| 持久化回查 | 通过 | 重启实例后 7 条任务全部可回查（status/role/skill/result/sources/steps 完整），历史列表一致 |
| 计划步骤数约束 | 通过 | 本轮 7 例计划为 2–3 步，符合 1–3 步约定 |

| 未测项 | 原因 |
| --- | --- |
| 浏览器端 UI 交互（页面布局、键盘、文件选择、多窗口） | 本工具无法操作浏览器，需人工执行 |
| 并发生成互斥（`generation_busy` 409） | 未构造真实并发条件；仅验证了取消后名额释放 |
| 供应商限流（429）与网络错误的用户呈现 | 未复现真实限流；DeepEval 离线替身已覆盖该分类 |

## 逐例判定依据

7 例均核对：计划可执行且不越界、计划请求不含资料文本（规划仅见目标/角色/Skill）、`skill_snapshot` 与用例一致、每步 `completed`、结果与末步输出一致、无 `prohibited_claims` 触发。要点：

- 文档两条：A2 缺证时整体结论为「部分确认/部分通过」，补证动作（含留存实际提示）进入行动清单，符合 Skill「缺少证据时标为待验证」。
- 架构两条：v5「表述边界」约束生效——单一路径不写「所有/统一」、否定结论只否定资料明载事项、入口唯一性转待验证；首轮基线中 R=0.8/0.9 的「单一入口收敛」外推在本轮未再现。
- 简历两条：v5「表述边界」生效——「实现」未被升格为「设计并实现/独立完成」，此类措辞全部列入待核实区；缺简历时不给改写框架。
- 职责边界：与 2026-11-26 Skill 验收记录的契约一致，角色边界优先于 Skill 输出约定。
- 辅助参照：架构与简历四条在 DeepEval v5 + 独立裁判下的分项为 0.9–1.0，与本报告原文复核结论一致；文档与职责边界两条尚无 v5 独立裁判分数，本报告为其补充独立判定。

## 执行事故与处置（透明记录）

第一轮执行发生**环境隔离失效**，已完整处置，相关输出全部作废重跑：

1. **现象**：第一轮 7 例任务与 Skill/角色预设写入了真实应用数据目录，且临时实例查询返回 404。
2. **根因**：驱动脚本使用 httpx（≥0.28 默认 `trust_env=True`）——它读取 **macOS 系统代理**（`scutil --proxy` 显示 127.0.0.1:7897，shell 环境变量为空），请求经本地混合代理被转往 8000 端口一个长期运行的实例（代码树 `~/.codex/worktrees/frontend-redesign` @ `beae2e2` + 未提交修改，使用真实数据目录）。curl 不读系统代理，因此取消/超时等 curl 场景未受影响。经 socket 层 hook（`CONNECT -> ('127.0.0.1', 7897)`）与两端 access log 源端口比对定位。
3. **影响**：7 条用例跑在错误版本与真实数据上；真实库新增 8 任务/3 Skill/4 预设，种子 Skill「岗位 JD 与简历定制优化」正文被合成内容覆盖。
4. **处置**：备份污染态库 → 事务内精确清理（8 任务+24 步、3 Skill、4 预设删除；种子 013 按 2026-11-26 备份逐字节恢复）→ 校验（tasks=4、skills=3、presets=3，013 与备份一致）→ 驱动改 `trust_env=False` → socket 级隔离探针验证（连接直达 8031、写入临时库、真实库零变化）→ 全部 7 例在正确版本与隔离环境重跑。备份留存于 `/tmp/mp-acc-quality/user-data-backup-polluted.sqlite3`。
5. **建议**：8000 实例持内存快照，本次清理后建议重启该实例使列表完全对齐（未代操作）。后续评测/验收脚本一律显式 `trust_env=False` 或使用 curl。

## 问题记录

无产品缺陷级问题。两处非阻塞观察：

- 计划流 `started` 事件先于任何内容返回，3 秒内断开时该任务已建库并正确落 `cancelled`——行为正确，记录供参考。
- 模型超时错误消息「模型响应超时，请重试。」出现在 `error` 事件与任务详情 `error_code=model_timeout`，用户可回查——符合约定，无需修复。

## 复验说明

发现的问题若进入修复，须在指定版本上按本报告同构流程复验：临时数据目录 + 独立端口 + `trust_env=False` 驱动 + 同一用例集。发布复盘时与 [DeepEval 基线](agent-quality-baseline.md)并读。
