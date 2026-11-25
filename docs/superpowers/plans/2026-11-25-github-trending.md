# GitHub Trending Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task by task. Track execution with the checkboxes below.

**Goal** · 在「连接与动态 → GitHub 热榜」查看公开仓库的日榜、周榜和月榜，点击仓库名打开 GitHub。

**Architecture** · mini-paw 后端通过现有 httpx 调用 doforce 托管的 `/repo`，按周期缓存通过校验的榜单。React 仅请求同源 FastAPI，预览模式使用本地示例。

**Tech Stack** · FastAPI、httpx、pytest、React、TypeScript、Vitest、shadcn/ui。

**Spec** · [PRD](../../product/mini-paw-prd.md) · [上游接口](https://github.com/doforce/github-trending#readme) · [上游源码基线](https://github.com/doforce/github-trending/tree/43f8ab04b6259911b5fecab990ce454b1731e018)

## Global Constraints

- 筛选周期为 `daily | weekly | monthly`，默认 `daily`。仓库榜保留上游顺序，显示排名、仓库名、描述、语言、总星标数及所选周期的新增星标数。语言筛选与开发者榜留待后续独立计划。
- 上游固定为 `https://trend.doforce.dpdns.org/repo`，仅发送白名单周期，无需 GitHub 账号或 Token。热榜与个人账号动态分别交付。
- 沿用单人本机模式和现有网络依赖。缓存驻留在当前服务进程，每个周期一份数据。
- 推荐每期缓存 10 分钟。仅页面打开、切换周期、主动重试时访问本机接口。上游失败时可展示最近 24 小时内的同周期有效缓存，标明更新时间和缓存状态。
- API 仅返回页面使用的字段。仓库原始路径按 GitHub 仓库名的安全字符校验，链接由服务端拼接固定 GitHub 域名。标题、描述与语言按纯文本渲染。

## Review Focus

- 上游的 200 空数组可能表示抓取异常，也可能表示暂时无数据。它不覆盖有效缓存，界面显示「上游暂无可用榜单」。
- 日期周期间缓存隔离，并发打开同一周期时只有一次上游请求。
- 恶意路径或畸形字段不生成外链；整份响应无有效条目时沿用失败处理。
- 周期切换较快时，旧请求晚到不能覆盖新周期界面。
- 预览不访问真实接口。热榜失败不影响 AI 日报、提醒或其它导航。

### Task 1 · 后端只读榜单与缓存

**Files** · 新建 `server/trending/client.py`、`server/trending/routes.py`、`tests/test_trending.py`。修改 `server/app.py` 注册路由和进程内客户端。

**Interface** · `GET /api/github-trending?since=daily` 返回 `{since, fetched_at, stale, items}`。时间为 UTC ISO 8601。条目包含 `full_name, url, description, language, stars, stars_gained`，分别由上游路径、固定链接、`desc`、`lang`、`stars`、`change` 得到。HTTP 422 表示无效周期。无可用缓存时，上游超时、限流、异常正文或空榜单统一为现有结构化 503。

- [ ] 写 `test_trending_maps_repo_rows` 与 `test_trending_rejects_unsafe_rows`，用 MockTransport 断言固定主机、周期和字段映射，保留上游顺序。拒绝绝对 URL、额外路径段、非整数或负星数，单条异常可跳过。
- [ ] 写 `test_trending_cache_by_period`、`test_trending_falls_back_without_overwriting_success`，固定时钟检查 600 秒缓存、同周期并发合并、跨周期隔离、空数组与限流时保留上一份数据，超过 24 小时返回 503。
- [ ] 执行 `uv run pytest tests/test_trending.py -q`，确认待实现行为失败。
- [ ] 实现客户端和路由。复用 httpx 与现有错误格式。设置 10 秒总时限、最大 1 MiB 解压正文和禁止重定向。失败后短暂冷却 60 秒，有较长的有效 Retry-After 时遵守该时限。前端收到 no-store 响应，由服务端控制缓存。
- [ ] 重跑目标测试，验证通过后独立提交。

### Task 2 · GitHub 热榜页面与发布验证

**Files** · 新建 `web/src/features/trending/TrendingPage.tsx`、`web/src/features/trending/TrendingPage.test.tsx`。修改 `web/src/App.tsx`、`web/src/features/workspace/navigation.ts`。

**Interface** · `TrendingPage({preview}: {preview: boolean})` 使用 Task 1 响应。侧栏路由为 `#/connections/trending`。周期控件提供「日榜」「周榜」「月榜」，加载时明确当前周期。真实仓库链接在新标签打开，更新时间按本机时区展示。

- [ ] 写页面测试，覆盖默认日榜、周月切换、请求交错、缓存提示、失败重试、预览零请求及外链指向 GitHub。先运行 `pnpm --dir web exec vitest run src/features/trending/TrendingPage.test.tsx` 验证红灯。
- [ ] 使用现有组件实现清单、周期控件、加载与失败反馈。切换时终止上一轮请求或忽略已过期结果。窄屏保留仓库名和新增星标，长描述折行。
- [ ] 执行 `uv run pytest -q`、`pnpm --dir web exec vitest run`、`pnpm --dir web build`，要求全部通过。浏览器验证三种周期、键盘操作和 375px 宽度，并使用真实托管源验证一次榜单到仓库链接的完整流程。记录失败与缓存回退的实测证据后独立提交。
