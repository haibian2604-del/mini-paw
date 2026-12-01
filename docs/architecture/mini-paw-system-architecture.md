# mini-paw 系统架构

日期：2026-11-22

范围：v0.1 文档资料与 AI 简报，v0.2 求职管理与站内提醒

> 2026-12-01 功能收敛更新：当前范围为文档资料与 AI 简报、AI 助手（Chat / Agent）、随记、设置五个主入口。本文中求职（`/api/jobs`、`/api/resume-versions`、`/api/reminders` 等）、GitHub、日报、专栏、收藏相关路由与 `server/careers/`、`server/github/`、`server/daily/`、`server/trending/`、`server/articles/` 模块已下线（API 返回 404），对应数据库表与迁移保留、数据不删除；保留模块的数据表与迁移说明不受影响。

产品依据：[mini-paw PRD](../product/mini-paw-prd.md)

## 1. 运行方式与版本边界

应用以个人 Mac 上的浏览器为入口。React、TypeScript、Vite 前端由 pnpm 管理。Python、FastAPI、Pydantic、Uvicorn 后端由 uv 管理。开发时由 Vite 将 `/api` 代理到后端。发布时一个 FastAPI 进程监听 `127.0.0.1`，同源提供前端静态资源与业务接口。

前端使用 **shadcn/ui + Tailwind CSS**。按需引入的基础组件放在 `web/src/components/ui/`，主题颜色和焦点样式通过全局 CSS 变量维护，业务组件放在 `web/src/features/`。v0.1 使用表格、复选框、对话框与提示组件。v0.2 复用这些基础组件，并用日历与时间输入组成提醒表单。 [shadcn/ui Vite 接入文档](https://ui.shadcn.com/docs/installation/vite)

| 版本 | 可独立验收的成果 | 设计和开发依据 |
| --- | --- | --- |
| v0.1 | 在本地选两份 PDF 或 Markdown，确认外发片段，生成、下载并回查简报。 | [v0.1 详细设计](../superpowers/specs/2026-11-22-mini-paw-design.md) · [v0.1 开发计划](../superpowers/plans/2026-11-22-mini-paw-v01.md) |
| v0.2 | 登记岗位和投递版本，记录面试与跟进日期，到期后在工作台查看并处理提醒。 | [产品路线图](../product/mini-paw-roadmap.md) · [v0.2 开发计划](../superpowers/plans/2026-11-22-mini-paw-v02.md) |

## 2. 代码与数据边界

| 目录 | 所有权与依赖 |
| --- | --- |
| `web/src/features/` | 以资料、简报、求职、提醒组织页面与请求。首页组合各模块的查询结果。 |
| `server/app.py`、`server/config.py` | 组合路由、加载启动配置、执行数据库迁移，提供静态页面。 |
| `server/storage/` | SQLite 连接、事务和按版本执行的 SQL 迁移。业务查询放在各自模块内。 |
| `server/documents/` | 校验来源路径、预览 PDF 或 Markdown。v0.2 接入资料索引及标签。 |
| `server/briefs/` | 负责生成状态、引用和历史，通过模型适配器请求文本流。 |
| `server/models/` | 将单一配置的云模型输出转换为文本增量。简报与简历建议各自组装业务提示词。 |
| `server/careers/` | v0.2 实现岗位、简历、投递和提醒。提醒归属岗位，直接按到期时间查询。 |
| `tests/` | API、存储、文件和时间边界测试。浏览器冒烟覆盖每个阶段的完整用户流程。 |

材料目录为只读输入。应用数据目录保存 SQLite，以及 v0.2 的简历版本快照。启动配置校验材料与应用数据目录互不重叠。简报详情提供持久化的 Markdown 正文，由浏览器执行下载。用户打开一个页面时，浏览器只获业务标识与相对定位信息。模型密钥由服务端读取：页面保存的配置优先于环境变量，读取接口仅返回密钥是否配置。

SQLite 开启外键。启动时按编号应用迁移，迁移与版本更新处于同一事务。v0.1 创建简报记录表，v0.2 通过增量迁移新增业务表并保留简报历史。数据库写入使用短事务，生成和文件解析期间不持有写事务。数据库升级前保留可恢复的备份，简历快照目录随数据库一同备份。

## 3. v0.2 领域模型

| 实体 | 关键字段及约束 |
| --- | --- |
| `documents` | `id`、`relative_path`、`tags`。同一工作区内相对路径唯一。访问时检查源文件是否存在，失效时允许重新关联。 |
| `jobs` | `id`、`company`、`title`、`url`、`description`、`status`、`notes`。状态为 `to_apply`、`applied`、`interviewing`、`offer`、`closed`。 |
| `job_documents` | `job_id`、`document_id`。联合唯一，支持一个岗位关联多份资料。 |
| `resume_versions` | `id`、`label`、`snapshot_path`、`format`、`created_at`、可选 `parent_version_id`。登记时在应用数据目录保存独立副本，版本文件在创建后保持固定。 |
| `applications` | `id`、`job_id`、`resume_version_id`、`submitted_at`、`notes`。登记投递需选择版本，投递关联在同一事务写入，新增简历版本不修改历史记录。 |
| `reminders` | `id`、`job_id`、`kind`、`due_at`、可空 `completed_at`。类型为 `interview`、`follow_up`，以 `due_at <= now` 且未完成判断到期。 |

对仍被引用的记录使用外键限制。首版通过关闭岗位保留历程。简历快照先以唯一标识写入并验证，再发布数据库记录。文件写入失败时，页面不会出现可选的空版本。原资料随后修改、移动或移除时，已投递的快照仍可打开。

所有时间以带时区的 ISO 8601 在 API 传输，服务端归一化为 UTC。前端用系统本地时区格式化并显示时区。提醒查询按到期时间和标识稳定排序。页面初次打开、重新获得焦点及前台停留每满一分钟时刷新。关闭期间发生的到期事项在下次查询时显示，无需启动针对每条提醒的调度进程。

## 4. v0.2 API 合约

所有新增 API 沿用 `/api` 前缀、同源访问和结构化错误。资源不存在返回 `404`，输入不合法返回 `422`，与当前状态冲突返回 `409`。响应只暴露用户界面需要的业务字段、相对路径或受保护的资源地址。

| 接口 | 输入与结果 |
| --- | --- |
| `GET /api/documents`、`POST /api/documents`、`PATCH /api/documents/{id}` | 按文件名或标签查找，登记相对路径与标签，或改标签及重新关联路径。列表返回 `available` 指示文件是否仍可打开。 |
| `GET /api/jobs`、`POST /api/jobs`、`GET /api/jobs/{id}`、`PATCH /api/jobs/{id}` | 按状态筛选岗位。创建时提供公司和岗位名，默认 `to_apply`。详情显示关联资料、投递与提醒。更新时只接收岗位可编辑字段。 |
| `PUT /api/jobs/{id}/documents` | 接收 `document_ids`，校验存在后在同一事务替换该岗位的资料关联。 |
| `GET /api/resume-versions`、`POST /api/resume-versions`、`GET /api/resume-versions/{id}/file` | 列出版本。创建提供 `label` 与 `document_id`，或提供已确认的 Markdown 和 `parent_version_id`。文件接口基于版本标识读取快照。 |
| `POST /api/jobs/{id}/applications` | 接收 `resume_version_id`、`submitted_at`、可选 `notes`。创建投递并将 `to_apply` 状态推进为 `applied`，其他状态由用户操作。 |
| `GET /api/reminders`、`POST /api/jobs/{id}/reminders`、`PATCH /api/reminders/{id}` | 查询未完成提醒并返回每项的 `is_due`。创建提供 `kind` 与 `due_at`。修改用于改期或完成，重复完成保留首次完成时间。 |
| `POST /api/resume-suggestions/stream` | 接收 `resume_version_id`、`job_id`、`resume_excerpt` 和 `job_excerpt`。复用简报 SSE 的事件名，`started` 使用当次流的临时标识，`completed` 额外返回 `result_markdown`。只有用户确认后才通过简历版本接口提交最终 Markdown。 |

## 5. 验收门槛

- **v0.1 发布门槛**。本机浏览器使用一份有文字层的 PDF 和一份 Markdown 完成预览、确认、真实模型流式生成、浏览器下载和重启回查。测试覆盖文件访问边界、外发范围、失败、取消，以及重复下载的一致性。
- **v0.2 发布门槛**。先升级一份包含 v0.1 历史的数据库再跑验收。用简历 A 登记投递、更新原文件并创建简历 B，检查历史投递可回查简历 A。创建跨页面关闭时段到期的站内提醒，重新打开后可查看、改期和完成。简历建议需单独验证外发片段及确认另存。

## 设置页增量（2026-11-23）

`server/settings.py` 提供 `GET /api/settings`、`PUT /api/settings/model`、`POST /api/settings/model/test`。设置响应禁缓存，写入沿用本机 Host/Origin 校验。仅设置页按需读取材料/数据绝对目录，普通业务响应继续不暴露绝对路径。读取不包含密钥原文或片段。

数据目录的 `model-settings.json` 以 0600 临时文件写入并原子替换，读写统一限制 16384 字节，成功持久化后才发布新的 Settings 对象，无 await 的保存段在单进程事件循环串行运行。启动先解析环境变量，再载入页面配置；损坏文件明确报错，不静默回退。简报和简历建议在请求开始时捕获配置快照，保存仅影响后续请求。

连接测试使用独立客户端、固定文字、max_tokens=32、禁止重试及重定向，并以总 deadline 限制为 15 秒。错误输出经过分类，不回显上游正文。HTTPS 为默认要求，仅本机回环地址允许 HTTP；URL 必须同时通过客户端兼容性校验，拒绝内嵌凭据、查询与片段。切换服务来源时不复用旧密钥。当前文件密钥未加密，macOS 钥匙串仍可作为后续改进。
