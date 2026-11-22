# mini-paw

mini-paw 是为个人 Mac 设计的本地 Web 工作站，用来整理文档、生成可回查来源的 AI 简报，以及跟进求职进度。源文件、简报历史和求职记录保存在本机。AI 生成时，只将当次确认的材料片段发送给配置的云模型。

## 开发进度

v0.1 已建立本机工作台、健康检查与 SQLite 初始化，支持 PDF 和 Markdown 预览及片段确认。A4 将提供简报的浏览器下载。

| 版本 | 计划功能 |
| --- | --- |
| v0.1 · 文档资料与 AI 简报 | 选择本机 PDF 或 Markdown，确认材料片段，流式生成简报，核对来源并下载 Markdown。 |
| v0.2 · 求职管理与提醒 | 管理岗位、投递记录和简历版本，设置面试与跟进提醒，到期事项在工作台显示。 |

## 独立预览前端

执行 `pnpm --dir web install --frozen-lockfile` 和 `pnpm --dir web dev`，打开 [页面预览](http://127.0.0.1:5173/?preview=1)。示例资料、生成和下载在浏览器内运行。刷新页面会清空本轮示例记录。

## 启动工作台

在项目根目录执行以下命令。三个目录可换成本机路径，材料目录须已存在。

```bash
uv sync --locked
pnpm --dir web install --frozen-lockfile
pnpm --dir web build

mini_paw_workspace=$(mktemp -d)
mkdir "$mini_paw_workspace/source"
export MINI_PAW_SOURCE_DIR="$mini_paw_workspace/source"
export MINI_PAW_DATA_DIR="$mini_paw_workspace/data"
export MINI_PAW_OUTPUT_DIR="$mini_paw_workspace/output"
uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000
```

打开 [本机工作台](http://127.0.0.1:8000/)。开发前端时，保持后端运行，在另一个终端执行 `pnpm --dir web dev`，打开 [Vite 开发入口](http://127.0.0.1:5173/)。

## 技术栈

- **前端**：React、TypeScript、Vite、shadcn/ui、Tailwind CSS，使用 pnpm 管理依赖。
- **后端**：Python、FastAPI、SQLite，使用 uv 管理环境和依赖。
- **模型**：服务端连接一个可配置的 OpenAI 兼容端点。

## 项目文档

- [产品需求（PRD）](docs/product/mini-paw-prd.md) · [产品路线图](docs/product/mini-paw-roadmap.md)
- [系统架构与 API](docs/architecture/mini-paw-system-architecture.md) · [v0.1 详细设计](docs/superpowers/specs/2026-11-22-mini-paw-design.md)
- [v0.1 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v01.md) · [v0.2 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v02.md)
- [协作指南](AGENT.md)
