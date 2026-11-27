# mini-paw Vercel 部署方案

> 当前交付为部署设计。实施时使用 superpowers:executing-plans 或 superpowers:subagent-driven-development 逐阶段交付。

**目标**　让所有者通过 HTTPS 从其他设备使用 mini-paw，并在云端持久保存资料、简历、随记、任务和业务历史。

**方案**　按单人私有工作站设计。一个 Vercel 项目从仓库根目录构建，pnpm 构建现有 Vite 前端，FastAPI 通过 Vercel Python Function 提供同源 API。云端使用 Neon PostgreSQL 和 Vercel 私有 Blob。本机模式继续使用 SQLite 和本地资料目录。Python 依赖与锁文件仍由 uv 管理。 [FastAPI 部署与前端静态资源](https://vercel.com/docs/frameworks/backend/fastapi) · [Postgres 集成](https://vercel.com/docs/postgres)

**需求依据**　[PRD](../../product/mini-paw-prd.md#vercel-部署) 和[当前架构](../../architecture/mini-paw-system-architecture.md)。

## 本机与云端的对应关系

| 当前能力 | Vercel 模式 |
| --- | --- |
| 本机资料目录，浏览器上传也写入该目录 | 用户从网页上传 PDF／Markdown，或显式运行本机迁移命令。原文件进入私有 Blob，文件名、大小、类型、索引、标签与引用进入 PostgreSQL |
| SQLite 与简历快照目录 | PostgreSQL 保存业务记录。简历 PDF／Markdown 快照以独立对象键存入私有 Blob，投递继续引用原版本 |
| 模型设置文件及 macOS 钥匙串 | Preview 和 Production 分别配置服务端环境变量。首版云端设置页展示模型状态和 GitHub 连接测试，更新密钥通过环境配置和重新部署；本机凭据重新填写 |
| 本机 Host／Origin 校验 | 云端管理员登录、服务端会话和写请求同源校验。生产域、预览域按环境配置 |
| 进程内生成名额和启动时恢复状态 | 数据库原子租约、运行状态和过期恢复。实例间共享生成名额 |
| 本机数据库备份 | 托管数据库备份与私有文件清单，发布前演练恢复 |

## 实施顺序

### 1. 私有预览与云端入口

- [ ] 从仓库根目录识别 FastAPI 入口。用 `pnpm --dir web install --frozen-lockfile` 和 `pnpm --dir web build` 生成 Vite 静态产物，按官方约定提供静态文件。使用现有 hash 路由与相对 `/api` 地址。先用合成数据验证根页面、刷新、静态文件、API JSON 和 SSE。
- [ ] 按单管理员配置 OIDC 登录，以固定发行方和 subject 识别所有者。使用成熟客户端处理 state、nonce 和 PKCE，服务端签发 Secure、HttpOnly 的同站会话。所有业务 API、上传授权、下载和流式接口均校验会话。对写操作校验可信 Origin，私有响应使用 no-store。上 Vercel 后实测未登录、其他账号、跨站写入、替代部署域名四种场景。
- [ ] Vercel Deployment Protection 用于预览环境。生产资料的保护以应用身份校验为准，同时核对套餐对正式域名的部署保护覆盖。Preview 与 Production 各用独立数据库、Blob、登录回调、会话密钥和模型配置。 [部署保护](https://vercel.com/docs/deployment-protection)

### 2. 持久化与存量迁移

- [ ] 盘点各模块的 SQLite 查询和迁移。新增 PostgreSQL 版本的 schema 和迁移命令，应用使用连接池地址，迁移使用独立连接与权限，在发布前执行。验证外键、唯一约束、更新语义及并发，迁移成功后再接入真实业务路由。云端冷启动只初始化连接和客户端。
- [ ] 建立资料及简历上传与下载。用认证后短期有效的授权让浏览器直传私有 Blob，服务端生成随机对象键，记录待完成上传并确认实际对象大小、类型和内容后发布元数据。未完成的上传可重试或清理。读取使用经过授权的短期签名链接，下载授权发放前校验记录。以现有 10 MiB 规则验收 PDF／Markdown，覆盖大于 4.5 MB 的实际样例、伪造类型、失败重试和重复完成。 [私有 Blob](https://vercel.com/docs/vercel-blob/private-storage) · [函数请求体限制](https://vercel.com/docs/errors/function_payload_too_large)
- [ ] PDF 提取先在预览环境验证现有隔离解析器能否运行，并验证内存、超时与体积限制。若大文件解析不能可靠完成，转为独立队列任务，返回处理状态后再允许将解析片段选作资料。云端继续要求用户确认发送给模型的片段。
- [ ] 准备本机导入命令，先导出 SQLite 和资料／简历快照的校验清单。试跑统计记录数、缺失文件及关系错误，正式导入按稳定 ID 幂等写入，保持历史引用。真实资料仅在用户选定迁移后导入，现有本机副本可用于核对及恢复。环境配置、模型密钥和钥匙串凭据由用户重新配置。

### 3. AI 生成、GitHub 与模块验收

- [ ] 用带归属与到期时间的原子数据库租约替代进程内名额。正常结束和取消释放租约，超时由过期恢复，旧执行不能覆盖新状态。对 Chat、Agent 规划／执行、简报及简历建议验证冷启动、并发、断连、平台超时和历史回查。函数执行上限和 SSE 行为按实际套餐实测；当前需跨请求持续的长任务在确有需求时接入持久任务执行。 [Vercel Functions 限制](https://vercel.com/docs/functions/limitations)
- [ ] 云端 GitHub 首版使用服务端配置的 PAT，复用现有只读查询、缓存隔离和本地已读流程。设置页提供能力状态与测试，轮换时清理旧连接缓存。验收真实账号的授权范围并确认日志和浏览器响应中无凭据。
- [ ] 检查文档和归档、随记、Skills、收藏、求职记录、简历、提醒以及 GitHub 正常读写与回查。提醒继续按页面查询判断到期。已开发的功能逐项核对云端可用性，避免把单页可访问当作功能通过。

### 4. 发布与回滚

- [ ] PR Preview 运行后端常规测试、前端测试与构建，再用合成资料走完整流程。DeepEval 按已确认的独立测评方案运行。 [Agent 测评计划](2026-11-26-agent-deepeval.md)
- [ ] 正式切换前备份数据库并核对 Blob 清单，试迁移并验证数据一致性。在生产配置下验收未登录拒绝、文档上传下载与解析、真实模型流、跨实例历史回查，再切换正式域名。记录实际函数、数据库、存储和模型用量，选定套餐后确认预算。
- [ ] 保留前一版部署及兼容的数据库 schema。回滚应用版本后，由验收确认数据仍可读写；涉及不兼容的数据变更时按已演练的备份恢复流程处理。区分应用回滚和数据恢复。 [Vercel 部署](https://vercel.com/docs/deployments)

实施取值为单管理员、Neon PostgreSQL、私有 Vercel Blob 和同源部署。域名、所在区域、套餐及需要导入的真实资料在部署前确定。正式上线验收以真实 Preview、生产配置和恢复演练结果为准。
