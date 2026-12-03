# mini-paw 协作指南

mini-paw 是在个人 Mac 上运行的本地 Web 工作站。当前主入口为 AI 助手（默认 Chat，可切换 Agent）、文档资料与 AI 简报、随记和设置。v0.1、v0.2 为历史交付阶段；2026-12-01 功能收敛后，求职管理、简历版本、站内提醒、AI 日报、GitHub 与专栏 / 收藏等模块下线（数据保留，不删除），修改前先读 [功能收敛方案](docs/superpowers/plans/2026-12-01-mini-paw-feature-consolidation.md)。

## 开始工作前

1. 按当前任务读取角色说明。需求、技术选型和开发规划使用 [001 产品与系统架构师](.agent/role/001-product-architect.md)。功能实现和项目内测试使用 [002 开发工程师](.agent/role/002-development-engineer.md)。Agent 输出质量独立验收使用 [003 测试工程师](.agent/role/003-test-engineer.md)。
2. 修改产品范围或验收标准时，先读 [PRD](docs/product/mini-paw-prd.md) 和 [产品路线图](docs/product/mini-paw-roadmap.md)。关键需求不明确时先向用户确认。
3. 修改模块、接口或存储时，先读 [系统架构](docs/architecture/mini-paw-system-architecture.md)。实施时按 [v0.1 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v01.md) 或 [v0.2 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v02.md) 的任务和验收标准推进。

## 实现与验证

- 前端使用 React、TypeScript、Vite、shadcn/ui 和 Tailwind CSS，由 pnpm 管理。后端使用 Python、FastAPI 和 SQLite，由 uv 管理。依赖变更时提交对应锁文件。
- 保持本机单用户部署。材料和业务记录保存在本机，送往云模型的片段须经用户当次确认。密钥使用服务端环境变量。提交前检查变更范围，排除密钥、环境文件、个人材料与运行数据。
- 按当前任务验证受影响的流程。前端使用 `pnpm --dir web build`，后端使用 `uv run pytest`。报告实际执行的检查及待验收项。

## Git 提交

- 每次完成并验证一项修改后，创建一个本地 Git 提交。仅暂存当前任务涉及的文件，保留其他本地修改。
- 推送到远端须由用户明确授权。每次推送时，先检查工作区和远端状态，将本次需交付的提交合并到 `main`，再推送 `main` 并核对远端提交。
- 完成时报告提交哈希和验证结果。
