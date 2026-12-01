# mini-paw

mini-paw 是为个人 Mac 设计的本地 Web 工作站，用来整理文档、生成可回查来源的 AI 简报，并通过 AI 助手（Chat / Agent）处理日常任务。源文件与业务记录保存在本机。AI 生成时，只将当次确认的材料片段发送给配置的云模型。

## 开发进度

v0.1 已实现资料预览与确认、模型流式生成和停止、生成历史、来源回查及浏览器下载。已使用 GLM-5.3-Flash 验证真实云模型完整流程。v0.2 已交付求职管理与提醒，2026-12-01 功能收敛后该模块下线（数据保留）。当前导航为工作台、AI 助手、文档资料、随记、设置五个入口。

| 版本 | 功能 |
| --- | --- |
| v0.1 · 文档资料与 AI 简报 | 选择本机 PDF 或 Markdown，确认材料片段，流式生成简报，核对来源并下载 Markdown。 |
| v0.2 · 求职管理与提醒（已下线） | 管理岗位、投递记录和简历版本，设置面试与跟进提醒。本期下线，数据保留，可经备份恢复。 |
| 当前 · 功能收敛 | 五入口导航；Chat 与 Agent 统一为 AI 助手；简报历史并入文档资料；详见 [功能收敛方案](docs/superpowers/plans/2026-12-01-mini-paw-feature-consolidation.md)。 |

## 独立预览前端

执行 `pnpm --dir web install --frozen-lockfile` 和 `pnpm --dir web dev`，打开 [页面预览](http://127.0.0.1:5173/?preview=1)。示例资料、生成和下载在浏览器内运行。刷新页面会清空本轮示例记录。

## 启动工作台

在项目根目录执行以下命令。材料和应用数据目录可换成本机路径，材料目录须已存在。

```bash
uv sync --locked
pnpm --dir web install --frozen-lockfile
pnpm --dir web build

mini_paw_workspace=$(mktemp -d)
mkdir "$mini_paw_workspace/source"
export MINI_PAW_SOURCE_DIR="$mini_paw_workspace/source"
export MINI_PAW_DATA_DIR="$mini_paw_workspace/data"
uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000
```

打开 [本机工作台](http://127.0.0.1:8000/)。开发前端时，保持后端运行，在另一个终端执行 `pnpm --dir web dev`，打开 [Vite 开发入口](http://127.0.0.1:5173/)。

## 模型配置

打开「设置」可编辑 API 基础地址、模型名称和 API Key，点击「保存配置」后供后续生成使用，并在重启后保留。密钥不回显，留空保留现值；更换服务域名、协议或端口时需要重新输入对应密钥。进行中的生成保持原配置。模型须支持 OpenAI 兼容 Chat Completions。

设置页可通过「新增模型」额外保存多个 Chat 模型，配置下拉框可切换要编辑的模型。Chat 顶部选择的模型用于随后发送的消息；切换模型后，当前会话历史仍可作为上下文发送。简报与 Agent 使用默认模型。额外配置保存在应用数据目录的 `chat-models.json`，文件权限为 `0600`，备份时需按敏感文件保管。

填写 API 基础地址和 API Key 后可点「获取模型列表」，可勾选多个模型后点击「添加所选模型」，也可单选后填入当前编辑的模型名称。批量添加会跳过重复项。已保存的同源密钥可留空复用。如果服务商未开放 `GET /models`，可手动填写模型名称。

「测试连接」使用当前表单发送固定文字，不携带业务材料、不保存配置，最多等待 15 秒，可能产生少量模型用量。生成业务继续使用流式响应。

页面配置保存在应用数据目录的 `model-settings.json`，文件权限为 `0600`，包含未加密密钥。不要提交或公开此文件，备份时按敏感文件保管。保存失败保持原配置；文件损坏时服务会明确报错，修复或移走该配置文件后可恢复环境变量配置。设置页中的材料和数据目录仅供查看，目录切换仍通过启动配置完成。

首次启动也可通过环境变量设置以下三项，页面保存配置优先于环境变量：

- `MINI_PAW_MODEL_BASE_URL` 指向 API 基础地址，通常以 `/v1` 结尾。
- `MINI_PAW_MODEL_ID` 为模型名称。
- `MINI_PAW_MODEL_API_KEY` 为服务端密钥。

模型配置缺失时仍可预览资料和查询历史，生成操作会显示配置提示。启动时先读取环境，再读取已保存的页面配置。本机若已将配置保存在 `~/Library/Application Support/mini-paw/settings.env`，可使用以下命令加载并启动服务。

```bash
set -a
source "$HOME/Library/Application Support/mini-paw/settings.env"
set +a
uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000
```

生成整轮上限为 90 秒，正文最多 32,000 字符，一次运行一个生成任务。离开生成页会取消当前请求，已完成简报保留在数据库中。

## 数据备份与回查

关闭服务后，将 `MINI_PAW_DATA_DIR` 整个目录复制到备份位置。恢复时使用该副本作为应用数据目录，材料目录继续指向原材料。备份包含历史正文、来源文件名、已下线模块的个人记录、`resumes/` 内的简历快照，以及可能含密钥的 `model-settings.json`。配置文件恢复后保持仅当前系统用户可读写（0600）。版本升级前，服务自动在数据目录的 `backups/<时间与唯一标识>/` 保存升级前数据库及已有快照。恢复时先停止服务，将备份中的数据库和 resumes 目录一起复制到新的数据目录，再以该目录启动服务。保留原目录便于检查。

浏览器下载文件的位置由浏览器决定。删除下载副本后可从历史重新下载，正文取自数据库中已完成的记录。

## 验证

```bash
uv run pytest
pnpm --dir web exec vitest run
pnpm --dir web build
```

实际操作时，选择一份带文字层的 PDF 与一份 Markdown，编辑并确认片段，生成后核对来源与下载内容。重启服务后，从简报历史重新下载并比较文件内容。开发验证记录见 [v0.1 生成与历史验证](docs/testing/2026-11-22-v01-generation.md)。

## 已下线模块与数据恢复

2026-12-01 功能收敛下线了以下模块（**保留数据，非删除**）：知识专栏 / 收藏、AI 日报、GitHub 个人区 / 热榜 / 仓库跟踪、求职管理与简历版本入口、变更与消息流 / 通用工作区提醒。

- 访问旧链接（如 `#/jobs`、`#/daily`）会显示「功能已下线」提示并引导返回工作台，记录并未删除。
- 专用 API 已停止服务；数据库迁移、表与历史记录 ID 全部保留。
- 通过设置页「导出备份」或数据目录整目录复制，可在隔离环境用备份恢复旧数据查看；备份含数据库、模型配置与简历快照。下线前基线备份与盘点见 [收敛前盘点与备份记录](docs/testing/2026-12-01-consolidation-inventory.md)。

[v0.2 开发验证记录](docs/testing/2026-11-23-v02-acceptance.md) 保留作为历史验收记录。

## 技术栈

- **前端**：React、TypeScript、Vite、shadcn/ui、Tailwind CSS，使用 pnpm 管理依赖。
- **后端**：Python、FastAPI、SQLite，使用 uv 管理环境和依赖。
- **模型**：服务端支持多个 OpenAI 兼容配置。Chat 按消息选择模型，简报和 Agent 使用默认配置。

## 项目文档

- [产品需求（PRD）](docs/product/mini-paw-prd.md) · [产品路线图](docs/product/mini-paw-roadmap.md)
- [系统架构与 API](docs/architecture/mini-paw-system-architecture.md) · [v0.1 详细设计](docs/superpowers/specs/2026-11-22-mini-paw-design.md)
- [v0.1 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v01.md) · [v0.2 开发计划](docs/superpowers/plans/2026-11-22-mini-paw-v02.md)
- [协作指南](AGENT.md)

### Skill 文件夹

在 Skills / 工作流页面选择“导入 Skill 文件夹”，文件夹根目录需包含带名称和用途说明的 SKILL.md。脚本和资源按相对路径保存在本机，最多 500 个文件、总计 10 MiB。详情页可以查看附带文件列表，通过“导出完整 Skill”下载 ZIP。Agent 目前使用 SKILL.md 正文，附带文件不会自动发送或执行。
