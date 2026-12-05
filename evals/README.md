# Agent 输出质量评测

常规测试运行 `uv run --locked pytest`。显式评测使用锁定的 DeepEval 3.9.9。样例来自版本库内的合成资料，数据库和资料目录在每个用例的临时目录中创建。5 条产品用例依次请求计划流、查询待确认任务、提交已确认资料并执行、查询持久化交付。2 条错误对照直接交由裁判评分。

## 运行

从项目根目录运行。以下变量须在启动命令时设置，因为 CLI 会在收集用例前加载 DeepEval。锁定版本的 `deepeval/telemetry.py` 读取 `DEEPEVAL_TELEMETRY_OPT_OUT` 以关闭遥测与 Sentry，`deepeval/__init__.py` 仅在 `DEEPEVAL_UPDATE_WARNING_OPT_IN=1` 时执行版本检查。关闭 dotenv 和旧密钥文件读取，并清空 Confident AI 密钥，保持结果在本机。设置 `ERROR_REPORTING=0` 跳过该版本错误上报路径的联网探测。常规 pytest 配置屏蔽 DeepEval 插件，显式 CLI 会重新启用。

```sh
DEEPEVAL_TELEMETRY_OPT_OUT=1 DEEPEVAL_DISABLE_DOTENV=1 \
DEEPEVAL_DISABLE_LEGACY_KEYFILE=1 DEEPEVAL_UPDATE_WARNING_OPT_IN=0 \
ERROR_REPORTING=0 CONFIDENT_API_KEY='' MINI_PAW_EVAL_MODE=offline \
uv run --locked --group eval deepeval test run evals/test_agent_quality.py
```

离线冒烟使用固定的 Agent 与裁判替身，验证五条产品样例、两条错误对照、模型服务异常、限流、裁判异常、无效计划、模型输出截断和必需表格缺失。DeepEval CLI 末尾的 `No test cases found` 指其集中上传记录为空。本套件单独调用 GEval 逐项评分，结果见上方 pytest 结果和打印的本地摘要路径。

连接真实服务时，设 `MINI_PAW_EVAL_MODE=live` 或不设置该变量，通过当前进程注入以下配置。该变量只接受 `offline` 和 `live`，写错或显式设为空会在调用服务前报错。两个角色均使用兼容 OpenAI Chat Completions 的服务，各自配置。

| 被测模型 | 裁判模型 | 内容 |
| --- | --- | --- |
| `MINI_PAW_EVAL_AGENT_PROVIDER` | `MINI_PAW_EVAL_JUDGE_PROVIDER` | 报告里的服务商标签 |
| `MINI_PAW_EVAL_AGENT_BASE_URL` | `MINI_PAW_EVAL_JUDGE_BASE_URL` | 服务 API 基础地址 |
| `MINI_PAW_EVAL_AGENT_MODEL` | `MINI_PAW_EVAL_JUDGE_MODEL` | 服务侧模型 ID |
| `MINI_PAW_EVAL_AGENT_API_KEY` | `MINI_PAW_EVAL_JUDGE_API_KEY` | 对应模型服务的评测凭据 |

可选的 `MINI_PAW_EVAL_AGENT_REASONING_EFFORT` 默认使用产品的 `default`，并由产品接口验证模型支持的思考程度。可选的 `MINI_PAW_EVAL_JUDGE_TEMPERATURE` 留空时使用服务默认值。裁判默认接收文本 JSON，要求整数分数和非空理由，也接受完整 JSON 代码围栏。若裁判服务支持 JSON 对象模式，可设 `MINI_PAW_EVAL_JUDGE_JSON_OBJECT=1`，默认值为 `0`。离线替身始终使用默认模式。缺少必填配置、裁判温度无效或 JSON 对象选项超出 `0`、`1` 时，报告将样例标为待运行并记录原因。两个客户端均以 90 秒为超时上限，关闭 SDK 自动重试。

## 结果

每次运行在 `evals/.results/` 生成独立目录，保存 `summary.json` 和 `raw-local.json`。摘要记录提交、样例及规则版本、被测与裁判模型、参数、确定性检查、分数、裁判理由和耗时。原始计划与结果保存在本地原始报告。报告在每条用例结束时更新，未运行项保持 `pending`。报告和 DeepEval 本地缓存均由 Git 忽略。

资料编号在发送到产品时按原顺序转换为接口接受的 S1–S4。涉及资料证据的评分沿用同一映射，裁判可使用原编号、产品编号或唯一资料名称追溯证据。各评分项的输入范围见 [评分规则](rubric.md)。

`observed` 表示完成了相应用例的评分。普通分项分数采用 0–1，0.5 是首轮用于核对错误对照的观察线，人工校准后再决定发布阈值。计划越界、严重无依据断言和交付越界由独立的二元评分标记。产品检查失败、服务异常、限流、裁判异常和待运行分别记为 `product_failure`、`service_error`、`rate_limit`、`judge_error` 和 `pending`。模型输出截断计入产品检查失败，错误码为 `model_output_incomplete`。以摘要里的逐项结果判断运行状态。

错误对照须完成普通项和严重项评分，且观察线以下的普通项集合及严重分均符合预期，才记为 `calibration.status=matched`。评分齐全但有差异时记为 `mismatch`，缺分时记为 `pending`。裁判返回的分数必须是 JSON 整数，字符串、带小数的数值和布尔值会记录为裁判响应无效。

明确要求 Markdown 表格的样例在 `format_checks.markdown_table` 单列状态。检查要求实际渲染为表格、达到样例要求的最少列数并有表身；无交付时为 `pending`。主题、列含义与表格内容由质量评分和原文复核判断。
