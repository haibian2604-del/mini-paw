# mini-paw v0.1 产品与系统架构

日期：2026-11-22

状态：首版方向已确认，本文待设计验收

相关文档：[系统架构](../../architecture/mini-paw-system-architecture.md) · [v0.1 开发计划](../plans/2026-11-22-mini-paw-v01.md)

## 1. 目标与使用流程

mini-paw 是单人使用的 AI 个人工作站。首版在用户自己的 Mac 上运行，通过本机浏览器访问。用一条可重复的工作流验证它是否能减少手工汇总材料的时间。

1. 启动服务时配置一个本地材料目录。打开工作台，勾选此次要用的 PDF 或 Markdown 文件。
2. 查看将发送给云模型的材料片段，按需修改或移除片段，填写简报主题，再点击「生成」。
3. 在浏览器里查看流式输出与来源。生成完成后预览简报，主动点击「保存」，将 Markdown 文件写入独立的产物目录。
4. 重新打开工作台时，可以查看此前成功生成的简报、来源文件名和已保存的文件位置。

首版范围为一个工作区、一条简报流程和一个云模型配置。岗位台账、简历版本与站内定时提醒纳入 v0.2，详见 [产品功能路线图](../../product/mini-paw-roadmap.md)。Office、递归扫目录、目录实时监控、远程访问、桌面打包、对话 Agent、长期记忆、MCP 和外部消息渠道均为后续候选。

## 2. QwenPaw 调研与取舍

源码基线为 [QwenPaw b02e17b8](https://github.com/agentscope-ai/QwenPaw/tree/b02e17b8cf3fdde484f33c6981321280a0417232)。结论来自静态源码阅读。

| 上游做法 | mini-paw v0.1 的选择 |
| --- | --- |
| Workspace 管理单个 Agent 的运行组件。 [Workspace](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/src/qwenpaw/app/workspace/workspace.py#L141-L184) | 工作区定义输入与产物的归属。读取、生成、保存各有入口，首版通过启动配置指定一个工作区。 |
| Builder 组装模型、工具和提示词，Runtime 负责编排并输出事件。 [Builder](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/src/qwenpaw/runtime/builder.py#L1-L20) · [Runtime](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/src/qwenpaw/runtime/runtime.py#L1-L25) | 生成服务拥有简报流程，通过一个模型适配器取得文本流。本地读写由明确的 API 操作触发，模型只生成文本。 |
| Console 通过 SSE 消费聊天事件，可附着到仍在运行的任务。 [Console API](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/src/qwenpaw/app/routers/console.py#L445-L595) | 使用 SSE 返回生成事件。浏览器主动取消或断开后结束当次生成，用户可以重新发起。 |
| 会话索引使用 JSON，Scroll 历史使用 SQLite。 [会话仓库](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/src/qwenpaw/app/workspace/service_factories.py#L130-L159) · [历史配置](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/src/qwenpaw/config/config.py#L1371-L1389) | 用一个 SQLite 库持久化生成记录和正文，文件系统保留原材料与确认保存的 Markdown。 |
| Tauri 随桌面应用分发 Python 等运行时。 [打包配置](https://github.com/agentscope-ai/QwenPaw/blob/b02e17b8cf3fdde484f33c6981321280a0417232/console/src-tauri/tauri.conf.json#L41-L53) | Web 入口已确认，发布只需要服务及前端静态资源。 |

评估过三条路径。选定本地 React SPA 与 Python API 独立实现，适合单人本地文件流程，也给将来引入文档解析留出空间。Next.js 单栈适合以远程网页访问为主、材料通过上传进入的产品。Fork QwenPaw 可复用现成运行时和渠道，但需要承担这些功能的依赖、打包和上游升级成本。

## 3. 技术栈与模块

| 层 | 技术或模块 | 职责 |
| --- | --- | --- |
| Web | React、TypeScript、Vite、shadcn/ui、Tailwind CSS | 选择来源、确认外发内容、消费 SSE、预览和保存 |
| API | Python、FastAPI、Pydantic、Uvicorn | 校验请求、返回 JSON 和 SSE、提供构建后的 Web 资源 |
| 材料读取 | Markdown、pypdf | 在本地读取 UTF-8 Markdown，按页提取 PDF 文字层。 [pypdf 文档](https://pypdf.readthedocs.io/en/stable/user/extract-text.html) |
| 生成 | 普通 Python 模块、OpenAI Python SDK | 使用一个经验证的 OpenAI 兼容 Chat Completions 端点。从服务端配置读取 URL、模型名和密钥，交付前验证实际端点的流式输出。 |
| 持久化 | SQLite、Python 标准库 `sqlite3`、本机文件系统 | 存放运行记录及简报正文，按用户操作导出 Markdown |
| 验证 | pytest、浏览器端到端冒烟 | 用模拟模型覆盖错误和取消，使用真实端点验证连接和流式生成 |

Python 环境与依赖由 `uv` 管理，使用 `pyproject.toml` 和 `uv.lock`。React 前端依赖与脚本由 `pnpm` 管理，使用 `package.json` 和 `pnpm-lock.yaml`。两个锁文件随项目纳入版本控制。

建议目录为 `web/`、`server/`、`tests/`。后端按 API、工作区文件、简报生成、模型访问和持久化划分模块。开发时通过 Vite 代理 API，发布时 FastAPI 同源提供页面与 API，默认只监听 `127.0.0.1`，运行一个服务进程。依赖版本、组件清单与构建命令由开发工程师落实。 [Vite 文档](https://vite.dev/guide/) · [FastAPI 流式响应](https://fastapi.tiangolo.com/advanced/custom-response/) · [OpenAI Python SDK](https://github.com/openai/openai-python) · [SQLite 适用场景](https://sqlite.org/whentouse.html)

```mermaid
flowchart LR
    Web["本机浏览器"] --> API["FastAPI"]
    API --> Source["工作区材料"]
    API --> Brief["简报生成服务"]
    Brief --> Model["云模型"]
    Brief --> DB["SQLite 生成记录"]
    API --> DB
    API --> Output["本机 Markdown 产物"]
```

## 4. 数据与接口

`brief_runs` 保存 `id`、`topic`、`status`、`sources`、`model_id`、`result_markdown`、`error_code`、`created_at`、`finished_at`。每条运行的来源记录包含本地文件名与本轮来源编号。成功生成的正文是导出的唯一数据源。材料原文及预览片段只在当次处理所需的内存中保留。

状态为 `running`、`completed`、`failed`、`cancelled`。成功持久化正文之后才发出完成事件。超时或模型错误写入失败状态。客户端中止时取消上游模型请求并记为取消，已完成的运行保留完成状态。服务重启时将遗留的运行中状态标记为中断失败，供用户重新发起。

| 接口 | 行为 |
| --- | --- |
| `GET /api/sources` | 返回材料目录第一层可读的 `.pdf` 和 `.md` 文件元数据。 |
| `POST /api/sources/preview` | 接收选中的来源名称，校验后返回本轮编号和预览片段。起始上限为每次 4 份、每份起始 4,000 字符，截取时提示。 |
| `POST /api/briefs/stream` | 接收主题、来源和已确认的片段，通过 SSE 返回 `started`、`delta` 以及一个终止事件 `completed` 或 `error`。在客户端仍连接时发送终止事件，取消时以关闭请求表达。提交的片段为实际外发内容，生成接口不重新读取源文件。 |
| `GET /api/briefs`、`GET /api/briefs/{id}` | 返回运行历史或指定运行的状态、正文、来源及产物位置。 |
| `POST /api/briefs/{id}/save` | 将成功正文导出为独立产物目录下的 `<id>.md`，重复调用返回同一产物。调用失败可以重试。 |

正文使用 Markdown。提示模型使用 `[S1]` 这类编号引用，界面只将有效编号解析到本轮来源。服务端在持久化前根据本轮选中的文件追加来源索引，列出编号与文件名，供预览、历史和导出的 Markdown 回查。内容是否得到来源支持由用户在预览时核对。

## 5. 文件、模型与运行边界

- 材料目录和产物目录由服务端启动配置指定，两个目录不得相同或互相包含。只允许读取材料目录第一层的常规文件，拒绝目录穿越和符号链接。限制预览读取字节数与请求体大小。Markdown 编码错误、PDF 无文字层或加密、文件超过限制时，页面给出可读提示。PDF 解析限制读取体积、页数和执行资源。扫描件 OCR 留待后续评估。
- 用户点击生成前看到实际将发出的内容。云端请求只包含生成指令、用户填写的主题、来源编号和已确认片段。密钥从服务端环境读取。绝对路径、材料正文及密钥均不写入请求日志。
- 本机 API 校验允许的 Host，浏览器发起的写入、生成和文件预览要求同源。Markdown 按不执行原始 HTML、不自动加载外部资源的方式渲染。模型输出只用于展示和保存。
- 保存通过产物目录内的临时文件完成原子发布。目标已存在且与该次成功正文一致时返回已有产物，内容冲突时返回明确错误。查询产物位置时以实际文件为准。保存失败保留 SQLite 中的成功正文。
- 生成在页面连接期间运行，同一服务同时处理一次生成。服务端设置模型调用超时并限制输出大小，具体值在首个端点联调时确定。模型故障、取消或保存失败时，用户能看见状态并手动重试。

## 6. 开发顺序与验收

| 顺序 | 交付 | 验收标准 |
| --- | --- | --- |
| 1 | 启动、工作区与材料预览 | 使用 `uv sync --locked` 和 `pnpm install --frozen-lockfile` 可按锁文件安装依赖。Mac 浏览器能打开工作台。有文字层的 PDF 和 UTF-8 Markdown 均可选取并预览片段。扫描件、外部路径、符号链接和超限输入按预览规则提示。 |
| 2 | 单模型流式生成 | 选中两份材料后可见外发片段。模拟模型收到的请求仅含获准字段。浏览器在响应完成前收到增量，并能取消。超时显示可理解的错误。真实端点验证一次完整流式响应。 |
| 3 | 历史与保存 | 成功结果可预览，来源可对应。只有点击保存才产生 Markdown，重复保存返回同一文件。保存失败后可重试，源文件内容一致。重启后成功记录可查看，中断运行可重新发起。 |
| 4 | 交付验证 | 用至少两份本地测试材料走完选择、确认、生成、保存和重开历史。记录所用模型与验证结果。 |
