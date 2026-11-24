# AIHOT Daily Implementation Plan

> 设计评审稿。按任务逐项验收和提交。本文件同时记录接入选型、首版边界与开发任务。

**Goal** · 用户从 mini-paw 阅读最新与近期往期 AI 日报，可回查 AIHOT 版面和第三方原文。

**Architecture** · FastAPI 使用现有 httpx 访问 AIHOT 官方 REST API，服务端按 HTTP 约定做短期内存缓存。React 在工作区增加独立日报页，与用户自己的简报和消息流各自保留入口。

**Tech Stack** · Python、FastAPI、httpx、pytest、React、TypeScript、Vite、shadcn/ui、Vitest。

**Spec** · [产品 PRD](../../product/mini-paw-prd.md) · [AIHOT 日报](https://aihot.news/daily) · [REST 接入](https://aihot.news/agent?tab=api) · [OpenAPI](https://aihot.news/openapi-v1.json) · [公开使用规则](https://aihot.news/terms)

## 接入对比与验证

| 方式 | 能力和适用位置 |
| --- | --- |
| REST API · 推荐 | 通过匿名 GET 取得结构化日报、按日详情和日期索引，保留来源、摘要、栏目和链接。现有 httpx 可直接调用。 [API 文档](https://aihot.news/agent?tab=api) |
| RSS | 日报 Feed 是头条导语与整期目录，保留最近 30 期，适合阅读器或只需订阅链接的功能。 [RSS 文档](https://aihot.news/agent?tab=rss) |
| MCP | 远程客户端可通过 aihot_get_daily 取得日报。适合以后把日报作为 AI 对话的一项工具，需要另行定义工具执行与上下文规则。 [MCP 文档](https://aihot.news/agent?tab=mcp) |
| Agent Skill | 面向 Codex 等支持 Agent Skills 的宿主，适合通过自然语言查询。 [Skill 文档](https://aihot.news/agent) |

2026-11-24 使用 ego-browser 阅读四种接入文档，核对日期页及 OpenAPI，并进行匿名请求。三个日报 JSON 接口均返回 200，按日期接口带同 URL 的 ETag 重检返回 304。观察到最新和索引的 max-age 为 60 秒，日期详情为 300 秒，三者均有 must-revalidate。实现读取响应指令，这些观察值用于测试夹具。OpenAPI 定义日报每天 08:00 按 Asia/Shanghai 出刊。 [OpenAPI](https://aihot.news/openapi-v1.json) · [日报页面](https://aihot.news/daily)

## Global Constraints

- 现有个人 Mac、本机单用户范围。匿名读取无需 AIHOT 账号、API Key 或云模型配置，使用正常的客户端 User-Agent，匿名统计标识可省略。
- 页面显示来源、AIHOT 当期链接和条目原文，保留源响应中的 attribution、canonical、权利或 notice 信息。AIHOT 公开规则约束缓存及再分发，首版采用按需读取和内存缓存。日报内容留在阅读流程中。 [AIHOT 公开使用规则](https://aihot.news/terms)
- 只请求固定主机 aihot.news 和三个官方日报路径，限制请求时长和响应体大小，日期经类型和范围校验。文本按普通文本展示，可点击链接仅接受有效 HTTP(S) URL。
- 当前方案为待确认的开发计划。站内阅读、同步时机和与模型的交互见文末决策。

## Review Focus

- 最新一期尚未更新时，页面显示上游实际出版日期，并标记为最近一期。
- 304 只与同路径、同查询的缓存正文配对；过期内容先重检。200 替换整期，条目撤回时随更新消失。
- 429 或 503 遵循 Retry-After。同一资源并发请求合并，暂时失败由页面显示重试状态。
- 无新闻、没有该期、上游出错各有独立结果。未知可选字段不妨碍阅读。
- 日报功能独立于模型、GitHub 和工作区资料。预览模式仅显示示例且请求计数为零。

---

### D1 · 服务端日报读取

**Files:** 创建 server/daily/client.py、server/daily/routes.py、tests/test_daily.py。修改 server/app.py。

**Interfaces:** `GET /api/ai-daily/latest`、`GET /api/ai-daily/archive`、`GET /api/ai-daily/issues/{date}`。分别映射上游 `/api/v1/dailies/latest`、`/api/v1/dailies?limit=30`、`/api/v1/dailies/{date}`。日报返回已校验的 `schemaVersion`、`report` 和可选 `notice`，索引返回 `schemaVersion`、`count`、`items`。日期采用 YYYY-MM-DD 与上海日历。统一错误结构沿用现有后端约定，非法日期为 422，指定日期缺刊为 404，上游不可用为 502 或 503，本地返回 Retry-After 时显示等待提示。

- [ ] 写 MockTransport 用例覆盖三个路由、错配日期、无新闻、HTTP/JSON 异常、超大响应、禁止重定向及危险原文 URL。断言日报只走固定上游请求，连接失败或无此期时使用现有错误结构。
- [ ] 运行 `uv run pytest tests/test_daily.py -q`，核对红灯来自待实现接口。
- [ ] 实现日报客户端与 FastAPI 路由。请求设置 10 秒总时限、最多 1 MiB 解压后正文。解析契约允许未知可选字段，过滤不能安全显示的链接。保留不含凭据的结构化出处。向本机浏览器提供 no-store 响应，由服务端负责上游缓存。
- [ ] 运行同一命令，核对通过后本地提交。

### D2 · 缓存、撤稿重检与按需同步

**Files:** 修改 server/daily/client.py、server/daily/routes.py、tests/test_daily.py。

**Interfaces:** 按完整上游 URL 保存 ETag、受支持的缓存指令、已校验响应与有效期。再验证只发原 URL 的 If-None-Match。请求合并使用客户端内存状态。

- [ ] 用固定时钟模拟 200 → 304 → 200 撤稿、并发访问、Retry-After 秒数与 HTTP 日期、超时、错误响应和日期切换。断言没有正文的 304 不被当成成功，300 秒到期后的日报先重检，替换后撤回链接消失。
- [ ] 运行 `uv run pytest tests/test_daily.py -q`，核对红灯。
- [ ] 加入限量内存缓存，最多保留 32 个资源条目，服从 no-store、max-age 和 must-revalidate。使用按 URL 的请求合并。429/503 有 Retry-After 时等待其指定期限，无有效值时使用 60 秒冷却。过期后重检失败显示异常和来源链接。
- [ ] 默认页面进入时读取。进程内记住最近成功取得的最新一期日期，在下一次出刊前通过按日接口复查该期；上海时间 08:05 起，下次打开时查新一期。没有可用日期时允许直接读取 latest。未出刊或网络失败时允许冷却后手动重试。索引只在打开往期时读取，页面关闭不轮询。
- [ ] 运行同一命令，并验证重启后按需重新取得日报。通过后本地提交。

### D3 · 阅读页、往期和实际验收

**Files:** 创建 web/src/features/daily/DailyPage.tsx、web/src/features/daily/DailyPage.test.tsx。修改 web/src/App.tsx、web/src/features/workspace/navigation.ts，新增相应验收记录至 docs/testing。

**Interfaces:** `DailyPage({preview}: {preview: boolean})`。工作区导航建议使用 `/daily`，消费三个本机接口。最新与往期共用阅读组件。

- [ ] 写 Vitest 用例覆盖实际出刊日期、来源与原文链接、按日打开、无新闻与缺刊、错误重试、预览零请求。浏览器长标题、空栏目和键盘操作列入验收。
- [ ] 运行 `pnpm --dir web exec vitest run src/features/daily/DailyPage.test.tsx`，核对红灯。
- [ ] 实现日报展示，保留 AIHOT 排版数据中的头条、今日看点、栏目和快讯。往期按日期倒序，可跳转 AIHOT 的完整往期。站点不依赖模型设置，日报只读取并按需查看。
- [ ] 执行 `uv run pytest -q`、`pnpm --dir web exec vitest run`、`pnpm --dir web build`。浏览器检查首次进入、按日切换、刷新、仿真上游失败和恢复，再使用真实匿名端点验证一次。记录各项实测并提交。

## 待确认的产品选择

1. 入口建议放在「工作区 → AI 日报」，独立于用户生成的「简报与总结」。
2. 建议只在查看时同步。当天上海时间 08:05 后首次打开检查新一期，异常或缺刊时可按提示手动重试。
3. 建议首版阅读 AIHOT 的原有摘要和栏目，提供最近 30 期索引。往期正文按需加载。若需要个性化总结或将日报带入聊天，再确认模型外发与内容使用范围。
