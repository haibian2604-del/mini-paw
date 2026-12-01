# 文档文件夹与 Agent 工作目录开发计划

> 目录层级、资料页布局及 Agent 范围以[一级资料库计划](2026-12-01-flat-document-library.md)为准。

> 实施时使用 superpowers:executing-plans 或 superpowers:subagent-driven-development，按阶段交付。

**目标**　用文件夹组织 PDF 与 Markdown，让 Agent 在用户指定的工作目录内选材并提出文件变更。

**架构**　SQLite 保存文件夹树、文档关系、任务范围和文件变更。目录由资料库管理，文档 UUID 独立于目录位置。本机原文件由现有资料适配层读取，Agent 生成和修改的文件版本由应用管理，未来可沿用相同标识迁到 PostgreSQL 和私有 Blob。

**技术栈**　Python、FastAPI、SQLite、uv，React、TypeScript、shadcn/ui、Tailwind CSS、pnpm。

**依据**　[PRD](../../product/mini-paw-prd.md#文档文件夹与-agent-工作目录) · [Agent 流程](2026-11-24-ai-assistant-chat-task.md) · [Vercel 部署方案](2026-11-27-vercel-deployment.md)

## 产品流程

1. 「文档资料」提供文件夹树、面包屑、文件夹新建、改名、移动及文件归类。现有资料初次出现在根目录，支持导入到当前目录。移除文件夹仅限空目录。
2. 新建 Agent 任务选择工作目录，可预填上次选择。默认搜索直接文件，用户可打开「包含子文件夹」。系统按目标在本机推荐片段，用户可查看、增减，再点击「确认资料并生成计划」。计划仍由用户审阅后执行。
3. 任务固定目录 ID、显示路径、是否包含子目录和本次资料版本。切换目录须重新规划。历史显示当时的目录、资料名称和文件变更状态。
4. Agent 提出新建 Markdown、修改 Markdown、移入回收站三种操作。用户先看待变更清单、完整目标路径及差异，再勾选并确认提交。PDF 支持读取及回收。

## 数据与接口

| 所属 | 字段与规则 |
| --- | --- |
| 文件夹 | id、parent_id、name。固定根 ID，同父目录名称唯一，移动时防止循环 |
| 文档 | 保留 documents.id、relative_path 及现有引用，新增 folder_id、display_name、active_version_id、trashed_at。同目录显示名唯一，异目录可同名 |
| 任务 | 固定 folder_id、路径快照、include_descendants 与已确认文档 ID、片段标识和版本指纹。任务历史保留资料名称与版本信息 |
| 文件变更 | 绑定任务 ID，记录操作类型、目标文档 ID 或新文件名、原版本指纹、候选版本、待确认或已提交状态、幂等键 |

| 接口 | 契约 |
| --- | --- |
| GET/POST /api/document-folders | 查询树与创建目录 |
| PATCH/DELETE /api/document-folders/{id} | 改名、移动与移除空目录 |
| /api/documents 与 /api/sources/import | 增加目录筛选及目标目录，兼容旧调用 |
| POST /api/tasks/workspace/suggest | 接收 folder_id、include_descendants、goal，返回可预览的片段、文档 ID 和版本指纹 |
| Agent 规划与执行接口 | 规划新增目录与确认引用；执行读取同一任务范围，复核文档版本和可访问性 |
| GET /api/tasks/{id}/file-changes | 查询待确认操作、预览差异、批次状态 |
| POST /api/tasks/{id}/file-changes/apply | 提交所选操作与幂等键 |
| POST /api/documents/{id}/restore | 恢复资料，可指定新目录或新名称处理冲突 |

## 读取与写入规则

- 推荐在本机基于文件名、标题及现有提取片段做关键词匹配。首版沿用最多 4 份、每份最多 4,000 字符。无匹配时支持从该目录手选，空目录提示先导入。云模型仅收到本次确认的片段。目录外、不可读及回收站文件均排除。
- 规划与执行由后端按 ID 和片段指纹复读校验。资料改动、移出范围或进入回收站时提示重新确认和规划。刷新后按保存的引用重新确认同一批片段。历史无目录任务继续走原资料确认路径。
- 写操作由服务端根据稳定 ID 解析目标，限制在任务目录范围内。修改和移除仅针对本次已确认的文档，新建默认落在任务目录。修改 Markdown 要求用户已确认完整正文；只确认了片段时，可提出新建草稿。所有变更都经显式确认。
- 本机原文件保留。Agent 修改生成应用管理的新版本，确认后切换资料库当前版本。移入回收站隐藏该资料，确认页明确说明 Finder 原件保留。刷新扫描尊重回收站状态。恢复使用原 ID，恢复位置不可用或重名时允许用户改位置或名称。
- 写入前复检目录、同名冲突和原版本，使用服务端生成的存储键并复用目录边界与符号链接防护。先写入候选版本，再在单个 SQLite 事务更新有效版本、回收状态与操作记录。任一冲突让所选批次保持待处理，重复提交返回原结果。

## 开发任务

### Task 1 · 资料库文件夹

**文件**　新增 server/documents/folders.py 与下一编号迁移，当前拟为 025_document_folders.sql。修改 server/documents/catalog.py、routes.py、server/app.py、web/src/features/documents/DocumentsPage.tsx。

- [ ] 实现文件夹和归类接口、根目录回填、目录树及导入目标选择。保留既有档案 ID、标签、岗位与简历引用。
- [ ] 验证同名、父子循环、空目录移除、历史数据迁移、未归档资料扫描和分类。运行 uv run pytest 和前端构建，通过后提交。

### Task 2 · Agent 工作目录和资料确认

**文件**　修改 server/tasks/routes.py、repository.py、service.py 及 web/src/features/tasks/TaskPage.tsx、taskFlow.ts、api.ts，复用 SourcePicker 的预览。

- [ ] 接入目录选择、范围建议、外发确认和任务快照。先验证未确认时无模型请求，再验证确认片段进入规划和执行。
- [ ] 测试跨目录同名、子目录开关、目录外 ID、片段上限、版本变动和重启回查。运行 uv run pytest tests/test_tasks.py tests/test_sources.py、Agent 前端测试与构建，通过后提交。

### Task 3 · 文件变更确认与回收恢复

**文件**　新增 server/documents/versions.py、server/tasks/file_changes.py 与对应测试。修改资料读取入口、Agent 页面和文档页面。

- [ ] 接入结构化变更建议、差异预览、勾选确认、幂等提交和恢复。统一资料预览、选材和原生简报的活跃版本读取，保留已有简历快照。
- [ ] 测试越界、无效类型、仅片段修改、同名冲突、并发冲突、重复提交和批次中断。覆盖确认前无文件变更、取消保留原状态及恢复原 ID。跑后端回归、前端测试和构建，通过后提交。

### Task 4 · 整体验收与迁移

- [ ] 用合成目录树走完分类、默认选材、外发确认、执行、差异对比、回收与恢复。核对 Chat、简报、归档、标签、岗位和简历旧引用。
- [ ] 将托管版本与回收状态纳入本机备份恢复，演练 Vercel 迁移所需的 ID、目录和版本映射。
- [ ] 运行 uv run pytest、pnpm --dir web exec vitest run、pnpm --dir web build。记录假模型、真实模型与浏览器的验收证据，完成后提交报告。
