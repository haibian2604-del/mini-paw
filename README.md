<p align="center"><img src="web/public/logo.svg" alt="mini-paw" width="80"></p>

# mini-paw

**在 Mac 上整理本地资料、与 AI 对话，并生成可回查来源的简报。**

mini-paw 是面向个人的本地 Web 工作站。资料原件和工作记录保存在本机，使用云模型时，由你确认本轮发送哪些资料片段。

[快速开始](#快速开始) · [配置模型](#配置模型) · [系统架构](#系统架构) · [数据与备份](#数据与备份) · [开发与验证](#开发与验证)

## 可以做什么

| 入口 | 用途 |
| --- | --- |
| 工作台 | 查看资料库概况和近期活动，快速进入对话、Agent、资料导入或随记。 |
| AI 助手 | 用 Chat 讨论问题，或在 Agent 中选择角色与 Skills，查看并确认计划后执行。 |
| 文档资料 | 整理 PDF 和 Markdown，确认片段后生成简报，从历史回查引用、下载 Markdown 或带入 AI 助手。PDF 需要可提取的文字层。 |
| 随记 | 本地记录和管理笔记。 |
| 设置 | 管理模型接口与场景默认分配，查看本地目录并导出备份。 |

## 快速开始

### 先体验界面

准备 Node.js 20.19+（20.x）或 22.12+，以及 pnpm。在仓库根目录运行：

```bash
pnpm --dir web install --frozen-lockfile
pnpm --dir web dev
```

打开 [示例预览](http://127.0.0.1:5173/?preview=1)。示例资料、生成与下载在浏览器内运行，无需后端或 API Key。刷新会清空本轮示例记录。

### 启动本机工作站

完整运行还需要 Python 3.11 或更新版本和 uv。以下命令使用固定目录，重启时可继续使用同一批数据。

```bash
git clone https://github.com/haibian2604-del/mini-paw.git
cd mini-paw

uv sync --locked
pnpm --dir web install --frozen-lockfile
pnpm --dir web build

export MINI_PAW_SOURCE_DIR="$HOME/Documents/mini-paw-materials"
export MINI_PAW_DATA_DIR="$HOME/Library/Application Support/mini-paw/data"
mkdir -p "$MINI_PAW_SOURCE_DIR" "$MINI_PAW_DATA_DIR"

uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000
```

1. 打开 [本机工作站](http://127.0.0.1:8000/)，在「设置 → 模型与接口」保存模型配置。
2. 将一份 Markdown 或带文字层的 PDF 放入材料目录，在「文档资料」中预览并归档。
3. 从「简报历史」新建简报，预览并确认要使用的片段。生成后打开详情核对引用，或下载 Markdown。

已有工作区时，可把两个目录变量改为实际使用的路径。材料目录须已存在。

## 配置模型

「设置 → 模型与接口」支持 OpenAI 兼容的 Chat Completions 接口。填写 API 基础地址、API Key 和 Model ID，测试连接后保存。「获取模型列表」需要服务商支持 `GET /models`，也可以手填 Model ID。连接测试发送固定文字，可能产生少量模型用量。

「场景默认分配」可分别设置简报和 AI 助手的默认模型。Chat 也可为后续消息选择模型，切换后已有对话仍可能作为上下文发送。保存过的密钥不会回显，同源配置留空可保留已有密钥，变更服务协议、域名或端口时需重新填写。

也可通过服务端环境变量配置基础模型：

| 环境变量 | 用途 |
| --- | --- |
| `MINI_PAW_MODEL_BASE_URL` | API 基础地址，常以 `/v1` 结尾 |
| `MINI_PAW_MODEL_ID` | 服务商提供的 Model ID |
| `MINI_PAW_MODEL_API_KEY` | 服务端密钥 |

页面已保存的配置优先。缺少模型配置时，仍可整理资料和查看历史。

## 系统架构

```mermaid
flowchart LR
    subgraph Mac["个人 Mac"]
        UI["浏览器工作台"] -->|"HTTP / SSE"| API["FastAPI 本机服务"]
        API -->|"只读访问"| Files["PDF / Markdown 材料目录"]
        API -->|"读写记录"| DB[("SQLite 与本机模型配置")]
    end
    API -->|"请求含本轮确认片段"| Model["配置的云模型"]
```

生成简报时，先在浏览器预览并确认片段，再由本机服务调用模型并流式返回正文。完成后，正文与来源记录保存在本机，可从历史回查并下载 Markdown。

[交互式架构图（下载 HTML 后用浏览器打开）](docs/architecture/mini-paw-architecture.html) · [Archify 源文件](docs/architecture/mini-paw.architecture.json)

## 数据与备份

- **材料目录**由服务只读访问。使用云模型时，请求会包含对应操作的输入及当次确认的资料片段。Chat 也可能携带对话历史。
- **应用数据目录**保存 SQLite 数据和模型配置。配置文件可能含未加密 API Key，应按敏感文件保管。
- **备份与恢复**可从「设置 → 本地工作区」导出备份快照。也可停止服务后复制整个数据目录，恢复时用副本作为 `MINI_PAW_DATA_DIR` 启动。材料原件需要单独备份，恢复后继续指向对应材料目录。

## 开发与验证

后端为 Python、FastAPI、SQLite，前端为 React、TypeScript、Vite、Tailwind CSS 和 shadcn/ui。

需要前端热更新时，保持后端在 `8000` 运行，另开终端执行 `pnpm --dir web dev`，打开 [Vite 开发入口](http://127.0.0.1:5173/)。

```bash
uv run pytest
pnpm --dir web exec vitest run
pnpm --dir web build
```

Agent 支持从角色管理绑定 Skills。导入的 Skill 文件夹根目录应包含 `SKILL.md`。附带脚本和资源保存在本机，可通过 ZIP 导出。Agent 使用 `SKILL.md` 正文，附带文件不会自动执行或发送。

## 项目文档

- [产品需求](docs/product/mini-paw-prd.md) · [路线图](docs/product/mini-paw-roadmap.md)
- [系统架构与 API](docs/architecture/mini-paw-system-architecture.md) · [协作指南](AGENT.md)
- [Agent DeepEval 评测](evals/README.md)
- [功能收敛方案](docs/superpowers/plans/2026-12-01-mini-paw-feature-consolidation.md) · [旧模块数据与备份记录](docs/testing/2026-12-01-consolidation-inventory.md)
