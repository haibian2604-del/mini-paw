# mini-paw

mini-paw 是为个人 Mac 设计的本地 Web 工作站，用来整理文档、生成可回查来源的 AI 简报，以及跟进求职进度。源文件、简报历史和求职记录保存在本机。AI 生成时，只将当次确认的材料片段发送给配置的云模型。

## 开发进度

当前仓库包含产品需求、架构和开发计划，应用即将进入 v0.1 实现阶段。

| 版本 | 计划功能 |
| --- | --- |
| v0.1 · 文档资料与 AI 简报 | 选择本机 PDF 或 Markdown，确认材料片段，流式生成简报，核对来源并保存 Markdown。 |
| v0.2 · 求职管理与提醒 | 管理岗位、投递记录和简历版本，设置面试与跟进提醒，到期事项在工作台显示。 |

## 技术栈

- **前端**：React、TypeScript、Vite、shadcn/ui、Tailwind CSS，使用 pnpm 管理依赖。
- **后端**：Python、FastAPI、SQLite，使用 uv 管理环境和依赖。
- **模型**：服务端连接一个可配置的 OpenAI 兼容端点。

## 项目文档

- [产品需求（PRD）](docs/product/mini-paw-prd.md) · [产品路线图](docs/product/mini-paw-roadmap.md)
- [系统架构与 API](docs/architecture/mini-paw-system-architecture.md) · [v0.1 详细设计](docs/superpowers/specs/2026-11-22-mini-paw-design.md)
- [v0.1 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v01.md) · [v0.2 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v02.md)
- [协作指南](AGENT.md)
