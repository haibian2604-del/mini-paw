# GitHub 个人工作区 · Task 5（工作台摘要卡、消息流与整体验收）验收记录（2026-11-26）

- 环境：本机 macOS，分支 `feat/github-personal`（基线 dd7772c + 本任务提交）。前端 React 19 + TS（vitest 无 jsdom，纯控制器单测 + `renderToStaticMarkup`）；后端 FastAPI + SQLite。
- 自动化口径：`pnpm --dir web exec vitest run` → **32 个文件 217 passed**（基线 205/30；本任务 +2 文件 +12 用例：工作台摘要卡 6、消息流 6）；`pnpm --dir web build`（`tsc --noEmit` + vite）通过；`uv run pytest -q` → **506 passed**（后端本任务零改动）。
- RED/GREEN 证据：先写测试后实现。RED 运行 `vitest run src/features/dashboard src/features/trending` → `Tests 6 failed | 15 passed`，dashboard 失败原因为 `Cannot find module …/GithubSummaryCard`（功能缺失），trending 失败原因为 `toFeedItems is not a function` 等导出缺失；实现后同命令 66 passed，全量 217 passed。
- 本轮验收**未绑定任何真实 PAT、未产生任何真实业务数据行**；真实钥匙串、真实 GitHub 查询与浏览器操作为待人工项，命令与清单见下文。
- 服务端 Host 校验固定 `127.0.0.1:8000` 等（`server/app.py`）；**非 GET** 请求需带 `Origin: http://127.0.0.1:8000`，GET 无需 Origin。

## 结论汇总

| # | 场景 | 结果 |
| --- | --- | --- |
| 一 | 工作台摘要卡：连接后显示「N 条未读通知 · M 个待办 Issue · K 个待审 PR」，各链到 `#/connections/github?view=notifications|issues|pulls`；未连接/请求失败整卡隐藏；`reauth_required`/`forbidden` 显示单行横幅「GitHub 需要重新连接」/「GitHub 授权受限」 | 通过（自动化，`Dashboard.test.tsx`） |
| 一 | 工作台预览模式：静态示例卡（3 条未读通知 · 2 个待办 Issue · 1 个待审 PR），零控制器构建、零网络请求（fetch spy 断言） | 通过（自动化） |
| 一 | 摘要仅挂载时请求一次 `GET /api/github/summary`，不轮询 | 通过（自动化，单次构建断言） |
| 二 | 消息流：GitHub 未读通知（`local_read=unread`）并入 `/connections/activity` 动态区，每条带「GitHub」来源徽标与 reason 标签（提到我/等待审阅/指派给我…） | 通过（自动化，`TrackingActivity.test.tsx`） |
| 二 | 外链校验：仅 `https://github.com` 前缀渲染为链接，其余（如 `https://evil.example`）降级纯文本保留标题 | 通过（自动化） |
| 二 | 单来源失败：GitHub 拉取失败仅显示「GitHub 同步失败，站内提醒不受影响」，同页 `Reminders`（站内提醒）照常渲染 | 通过（自动化，页组合断言） |
| 二 | 未连接（409 `github_not_connected`）：消息流整块隐藏；已连接零未读显示「GitHub 暂无未读通知」 | 通过（自动化） |
| 三 | 旧公开追踪回归：`TrackingActivity` 原有仓库动态/追踪管理渲染不变，`TrendingPage.test.tsx` 6 用例保持通过；刷新按钮同时刷新通知、追踪与动态 | 通过（自动化） |
| 四 | 真实钥匙串：保存 PAT 的钥匙串弹窗、锁定/拒绝重试、重启恢复 | **待人工**（见第二节） |
| 五 | 真实 GitHub 查询：真实 PAT 的通知/Issue/PR 与摘要计数逐项比对 | **待人工**（见第三节，含可复制命令） |
| 六 | 浏览器操作：375px、键盘、预览零请求、平台卡、工作台卡、消息流 | **待人工**（见第四节清单） |

## 一、自动化假服务（vitest 217 + pytest 506 钉住的行为）

前端用例在无 jsdom 的纯 Node 环境运行：控制器（`createGithubCard`、`createGithubFeed`）以注入依赖的假服务驱动，呈现组件用 `renderToStaticMarkup` 断言：

- **工作台摘要卡**（`web/src/features/dashboard/Dashboard.test.tsx`，6 用例）
  - 连接时：卡片含「GitHub」与三个计数文案，`href` 分别为 `#/connections/github?view=notifications|issues|pulls`。
  - `GET /summary` 返回 409 `github_not_connected` 或网络失败（TypeError）：渲染为空串（整卡隐藏）。
  - 401 `github_reauth_required` → 单行横幅「GitHub 需要重新连接」，链接 `#/connections/github`；403 `github_forbidden` → 「GitHub 授权受限」；横幅状态下不出现计数。
  - 预览模式：`createGithubCard` 不被构建、`fetch` 零调用，卡片渲染示例数据（`exampleSummary`）。
  - 非预览模式：`createGithubCard` 恰构建一次（单次摘要请求，无轮询）。
- **消息流**（`web/src/features/trending/TrackingActivity.test.tsx`，6 用例）
  - 数据来源钉死为共享列表客户端 `githubApi.list("notifications", { local_read: "unread" }, 1)`（与 GitHub 页共用同一后端缓存/查询键，多页共用刷新入口）。
  - 每条通知渲染一次（同标题在标记中出现且仅出现一次），来源徽标「GitHub」按条计数；reason 映射「提到我」「等待审阅」等标签；非 github.com 链接降级纯文本。
  - GitHub 失败 → 失败提示 + `<Reminders />` 同页照常渲染（站内提醒不依赖 GitHub 来源）；未连接 → 整块隐藏；已连接零未读 → 静默占位。
  - 线程去重由服务端按 query_key/线程完成（后端 `de4beaf` 已钉），前端断言逐条渲染一次。
- **后端（506 passed，本任务零改动）**继续钉住 `GET /api/github/summary` 契约：未连接 409、`reauth_required` 401、`forbidden` 403、按已同步范围计数并按线程去重、`partial`/`stale` 标记；通知列表 `local_read=unread` 为独立查询键；所有连接与私有数据响应 `no-store`。

## 二、真实钥匙串（待人工）

前置：本机服务已启动（`/api/health` → `{"status":"ok"}`），浏览器可访问 `http://127.0.0.1:8000/#/connections/platforms`。

1. 准备一个带有效期的 classic PAT（scope：`repo` + `notifications`），在「平台与集成」页 GitHub 卡片粘贴令牌 → **首次保存应弹出 macOS 钥匙串访问确认**，允许后保存成功。
2. `security find-generic-password -s mini-paw`（或按服务实现的服务名）确认钥匙串项存在；数据库内确认无 token 正文：
   ```bash
   sqlite3 "$HOME/Library/Application Support/mini-paw/data/mini-paw.db" \
     'select id,user_id,state,keychain_ref from github_connection;' \
   ; sqlite3 "$HOME/Library/Application Support/mini-paw/data/mini-paw.db" ".tables"
   ```
   预期：只有 `keychain_ref` 与账号元数据，无 `ghp_`/`github_pat_` 字样（可再对整库做 `strings | grep -c ghp_` 抽查）。
3. 重启服务（停掉 uvicorn 再按原命令启动）→ 工作台摘要卡与 GitHub 页仍显示已连接账号（钥匙串恢复连接）。
4. 故障路径：钥匙串锁定/拒绝访问时保存应显示重试提示且原连接不受影响；更换 PAT 生成新 `connection_id`，旧账号缓存被清理。

## 三、真实 GitHub 查询（待人工，可直接复制）

> curl 需真实 PAT；`PUT/POST` 必须带 `Origin`，GET 不需要。令牌只在请求体中出现一次且不落库不进日志。

```bash
# 1) 候选令牌测试（无持久化）：返回 login、能力与 warnings
curl -s -X POST http://127.0.0.1:8000/api/github/connection/test \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  --data '{"token":"ghp_替换为真实令牌"}'

# 2) 保存连接（服务端重新校验后写入钥匙串）
curl -s -X PUT http://127.0.0.1:8000/api/github/connection \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  --data '{"token":"ghp_替换为真实令牌"}'

# 3) 同步概览分区（通知、待审 PR、分配给我的 Issue、重点仓库动态）
curl -s -X POST http://127.0.0.1:8000/api/github/sync \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  --data '{"resource":"overview","filter":{},"page":1}'

# 4) 工作台摘要（与 GitHub 网页逐项比对三个计数）
curl -s -D - http://127.0.0.1:8000/api/github/summary

# 5) 消息流同源数据（本地未读）
curl -s 'http://127.0.0.1:8000/api/github/notifications?local_read=unread&page=1'

# 6) 未连接/失效对照（解绑后执行，预期 409 github_not_connected）
curl -s -D - http://127.0.0.1:8000/api/github/summary
```

比对点：GitHub 网页的通知未读数、分配给我的 open Issue 数、等待我审阅的 open PR 数与 `/summary` 三个计数一致；`html_url` 均为 `https://github.com/...`；在 GitHub 上更新一条已读线程后重新同步，该线程恢复本地未读且计数 +1。

## 四、浏览器操作（待人工清单）

- [ ] **预览零请求**：打开 `http://127.0.0.1:8000/?preview=1#/`，DevTools Network 无任何 `/api/github/*` 请求；摘要卡显示示例计数。
- [ ] **工作台摘要卡**：连接后 `/` 显示「GitHub」卡与三个计数链接，点击分别落到通知/Issue/PR 筛选视图；解绑后卡片消失且无残留私有数据；令牌失效后显示单行「GitHub 需要重新连接」，授权受限显示「GitHub 授权受限」，均链接到 GitHub 页。
- [ ] **消息流**：`#/connections/activity` 通知条目带「GitHub」徽标与 reason 标签，链接新窗口打开 GitHub 原文；站内提醒区域始终可见；刷新按钮同时更新通知、追踪与仓库动态。
- [ ] **平台与集成**：`#/connections/platforms` 平台卡显示连接状态、能力、同步时间；测试/更换/解绑与待清理重试流程可用。
- [ ] **375px**：工作台摘要卡与消息流条目不溢出、可读、可点击；徽标与时间戳换行不遮挡链接。
- [ ] **键盘**：Tab 顺序可到达摘要卡三个链接、横幅链接、消息流条目链接；横幅有 `role="status"`、卡片有 `aria-label="GitHub 待处理摘要"`、消息流列表有 `aria-label="GitHub 消息"`。

## 五、数据清理

- 本轮验收**未创建任何真实数据行**：未保存连接、未写钥匙串、未同步任何真实账号缓存；`github_connection`、`github_cache_pages`、`github_local_read`、`github_repo_preferences` 均无新行。前端用例与后端用例均使用注入依赖或临时目录，不触碰本机数据目录。无需清理。

## 六、未完成与风险（诚实标记）

- 真实 PAT、真实钥匙串、真实 GitHub 查询、浏览器操作四组均为**待人工**（本文第二~四节已给出可复制命令与清单）；自动化无法覆盖钥匙串弹窗、真实上游限流行为与真实浏览器渲染。
- 工作台摘要卡按裁决只在挂载时请求一次，不做窗口聚焦刷新；用户需进入 GitHub 页或消息流刷新以更新计数（属预期行为，非缺陷）。
- 消息流对 `reauth_required`/`forbidden` 复用「GitHub 同步失败」提示；权威的重新连接/授权受限横幅在工作台摘要卡与 GitHub 页展示。
- 本轮结论基于假服务与静态渲染断言；「预览零请求」已在组件层用 fetch spy 证明，浏览器层的最终确认归第四节清单。
