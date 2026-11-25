# GitHub 热榜实际验收记录（2026-11-25）

分支 `feat/github-trending`（后端 `9fabed1`，页面为本分支 Task 2 提交）。验收方式：真实托管源 `trend.doforce.dpdns.org` + 本机服务 API 实测；浏览器交互项列入「待人工执行」清单。

**结论统计：通过 6 · 待人工 1 组（浏览器清单）· 待完成 0。**

## 服务操作序列

```bash
# 1. 停掉旧代码服务并确认拒绝连接（旧进程对 /api/github-trending 返回 404）
pkill -f "uvicorn server.app"        # 随后 curl /api/health → http=000，exit=7（连接拒绝）

# 2. 重建前端（热榜页面产出到 web/dist）
pnpm --dir web build                 # ✓ built in 291ms（tsc --noEmit 通过）

# 3. 从本工作树启动服务
(nohup bash -c 'source "$HOME/Library/Application Support/mini-paw/settings.env" \
  && export MINI_PAW_SOURCE_DIR="$HOME/Library/Application Support/mini-paw/sources" \
  MINI_PAW_DATA_DIR="$HOME/Library/Application Support/mini-paw/data" \
  && cd /Users/kk/code/project/mini-paw \
  && exec uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000' \
  > /tmp/mini-paw.log 2>&1 &)

# 4. 轮询 /api/health 直至 {"status":"ok"}（2 秒后即绪，PID 82508）
```

全部 GET 请求均为 plain `curl http://127.0.0.1:8000/...`，无需 Origin 等额外头，功能不需要任何密钥。**验收结束后服务保持运行**（运行的是本分支代码 + 最新 `web/dist`）。

## 自动化基线

| 命令 | 结果 |
| --- | --- |
| `pnpm --dir web exec vitest run` | 21 文件 · **92 passed**（基线 78 + 热榜 14） |
| `pnpm --dir web build` | exit 0 |
| `uv run pytest -q` | **239 passed**（后端未改动） |

## 逐项结果

### 1. 三周期真实上游榜单 — 通过

```bash
curl -s -D - -o /tmp/tr-<period>.json -w "%{http_code} %{time_total}s" \
  "http://127.0.0.1:8000/api/github-trending?since=daily|weekly|monthly"
```

| 周期 | HTTP | 耗时 | `fetched_at`（UTC） | `stale` | 条数 | 前 3 条 `full_name`（语言 · stars · +gained） |
| --- | --- | --- | --- | --- | --- | --- |
| daily（见第 2 项，第 4 次请求才成功） | 200 | 8.640s | `2026-11-25T01:32:17.163411+00:00` | false | **16** | `elementalsouls/Claude-BugHunter`（Python · 21505 · +1826）<br>`obra/superpowers`（Shell · 325838 · +1003）<br>`HKUDS/CLI-Anything`（Python · 64820 · +1074） |
| weekly | 200 | 1.580s | `2026-11-25T01:30:53.718023+00:00` | false | **13** | `backnotprop/plannotator`（TypeScript · 14896 · +1956）<br>`google-labs-code/stitch-skills`（TypeScript · 12662 · +2626）<br>`GoogleChrome/modern-web-guidance-src`（TypeScript · 10823 · +2494） |
| monthly | 200 | 5.803s | `2026-11-25T01:30:59.539829+00:00` | false | **19** | `Nutlope/hallmark`（CSS · 60580 · +29170）<br>`cloudflare/security-audit-skill`（JavaScript · 77979 · +35068）<br>`milind-soni/OpenMausBot`（TypeScript · 27522 · +22073） |

条数与预期的「约 16 / 13 / 19」一致（上游条数随抓取时刻浮动）。三份响应均为 `cache-control: no-store`，顶层键恰为 `since,fetched_at,stale,items`，条目键恰为 `full_name,url,description,language,stars,stars_gained`。

**外链校验（脚本逐条）**：三个周期共 48 条，`url` 不以 `https://github.com/` 开头的条数 = 0；`url ≠ "https://github.com/" + full_name` 的条数 = 0。前 3 周期各自第一条链接用 `curl -I -L` 实测 GitHub：`elementalsouls/Claude-BugHunter`、`backnotprop/plannotator`、`Nutlope/hallmark` 均 **200** 且无重定向 —— 「托管源 → 本机 API → 仓库链接」链路在 API 侧打通。

### 2. 失败与回退 — 失败路径真机实测通过；缓存回退由自动化覆盖（见说明）

本机到上游的延迟在本时段波动明显（直连探测 `since=daily` 的 TTFB 分别为 5.18s 与 2.03s），因此**真实触发了**无缓存时的失败路径（下表为**修复前观察**：`d6c151e` 之前冷却期内不回源，已不是现行契约，现行行为见文末「修订记录 · 2026-11-25」）：

| 请求 | 时刻（本机） | HTTP | 耗时 | 响应 |
| --- | --- | --- | --- | --- |
| 修复前观察 · daily #1 | 09:30:53 | **503** | **10.038s**（撞上 `TIMEOUT = 10.0`） | `{"error":{"code":"trending_unavailable","message":"上游榜单暂不可用"}}`，`cache-control: no-store` |
| 修复前观察 · daily #2（冷却期内） | ≈09:31:12 | 503 | **0.0016s** | 同上；未打上游（服务日志无新请求） |
| 修复前观察 · daily #3（仍在冷却窗内，我起初把窗口起点估早了 10s） | 09:31:45 | 503 | 0.0018s | 同上 |
| 修复前观察 · daily #4（冷却 60s 结束后） | 09:32:08 | **200** | 8.640s | 16 条，见第 1 项 |

服务日志 `GET /api/github-trending` 共 9 条业务请求：6×200 + 3×503，与上表一致。前端对应行为：503 → 页面显示 `上游榜单暂不可用` +「重试」按钮（`trendingView.test.ts`「failure surfaces the message and retry reloads the current period」+ `TrendingPage.test.tsx`「panel shows the failure with a retry button」）。

说明：`stale: true`（有 ≤24h 缓存 **且** 上游失败）需要「缓存超过 600s 后上游恰好失败」，真机无法按需复现，本时段未捕获到 `stale: true` 的真实响应。该路径由 `tests/test_trending.py::test_trending_falls_back_without_overwriting_success`（后端）和 `TrendingPage.test.tsx`「TrendingList marks a cached feed as stale」（「缓存」标签 + 提示文案 + 保留原始 `fetched_at`）覆盖；浏览器观感列入待人工。

### 3. 缓存命中（600s 内不回源） — 通过

| 请求 | 首次耗时 | 二次耗时（01:32:32 UTC，均在 600s 内） | `fetched_at` 是否一致 | 整份 payload 是否一致 |
| --- | --- | --- | --- | --- |
| daily | 8.640s | **0.0023s** | 是 | 是 |
| weekly | 1.580s | **0.0015s** | 是 | 是 |
| monthly | 5.803s | **0.0015s** | 是 | 是 |

省略 `since` 的 `GET /api/github-trending` → 200，`since=daily`，`fetched_at` 与 daily 缓存相同（默认周期且命中缓存）。

### 4. 非法周期 → 422 — 通过

```bash
curl -s -D - "http://127.0.0.1:8000/api/github-trending?since=bad"
# HTTP/1.1 422 Unprocessable Entity · cache-control: no-store
# {"error":{"code":"http_422","message":"周期应为 daily、weekly 或 monthly"}}
```

白名单在本机强制，不打上游（`test_trending_rejects_invalid_since` 的 handler 为 `pytest.fail`）。

### 5. 页面产物与导航 — 通过（构建侧）

- 服务返回的 `index.html` 引用最新 bundle `assets/index-BOIsvNZo.js`，其中包含路由 `/connections/trending`、标题「GitHub 热榜 · 」、缓存提示「上游暂不可用，显示最近一次成功获取的榜单。」与 App 导语「按日、周、月查看 GitHub 上新增星标最多的公开仓库。」。
- 侧栏「连接与动态」组新增「GitHub 热榜」（`Star` 图标，排在「平台与集成」之前）。
- 预览零请求：`TrendingPage.test.tsx`「preview renders the daily example and never fetches」以 `vi.spyOn(globalThis, "fetch")` 断言 `fetch` 未被调用，且渲染出的全部 `href` 均以 `https://github.com/` 开头。

### 6. 请求交错（Review Focus） — 通过（自动化）

`trendingView.test.ts`：daily 晚于 weekly 返回 → 最终视图为 weekly 且无残留 error/loading；切换时上一请求的 `AbortSignal` 已 aborted、abort 拒绝不产生错误；周期不匹配的响应被丢弃并报错。变异验证（逐个 sed/perl 改坏实现后运行，文件已字节一致还原）：去掉成功/失败分支的序号守卫、去掉 abort、反转 `since` 守卫、锚定全部 url、隐藏缓存提示、删除空榜文案 —— 7 项变异各自恰好让对应用例失败。

## 待人工执行清单（浏览器项）

环境：服务运行于 127.0.0.1:8000（本分支代码 + `web/dist` 已构建），浏览器访问 `http://127.0.0.1:8000/#/connections/trending`。

1. 打开页面：默认加载日榜，标题「GitHub 热榜 · 日榜」，列表显示排名、仓库名、描述、语言、★ 总星标与「+新增」；顶部更新行显示「更新于 <本机时区时间>」。
2. 点击「周榜」「月榜」：切换瞬间标题即变为对应周期并显示「正在读取周榜…」，加载完成后列表替换；快速连点三个周期，最终界面与最后一次点击的周期一致（旧请求晚到不覆盖）。
3. 键盘：Tab 到三个周期按钮，Enter/Space 触发切换；读屏/检查器确认当前按钮 `aria-pressed="true"`；Tab 到仓库名链接，Enter 在新标签打开 GitHub（带 `rel="noreferrer"`）。
4. 375px 宽度：仓库名与「+新增」始终可见，长描述与长仓库名折行，无横向溢出。
5. 预览模式：`?preview=1#/connections/trending` 渲染示例日榜，DevTools Network 对 `/api/github-trending` 零请求，周期按钮为禁用态。
6. 失败与重试（可选，需在上游慢时）：若页面出现「上游榜单暂不可用」+「重试」，**直接点击重试即再次回源**（`d6c151e` 起无缓存时不再等待 60 秒冷却；每次点击一次上游请求），上游恢复后应显示榜单；若出现「缓存」标签，应同时显示「上游暂不可用，显示最近一次成功获取的榜单。」且更新时间为原始获取时间。

## 未尽事项

- 无待完成项。观察（非本任务范围）：上游 TTFB 本时段在 2–8.6s 间波动，10s 超时余量不大，慢时用户会先看到一次 503，点击「重试」即立刻再次回源（`d6c151e` 起无缓存不再等待 60s 冷却）；如需缓解可在后续计划调整 `TIMEOUT`/冷却（与 AI 日报共用常量，需一起评估）。

## 修订记录 · 2026-11-25

本修订对应提交：分支 `feat/github-trending` 上的 `fix: clear trending cooldown on success`（父提交 `914d4e5`）。整分支终审的 4 项发现一次修完；本节只记录与上文不同的部分，上文其余内容仍有效。

### 行为变更

1. **无缓存时「重试」立即回源**（`d6c151e`，早于本修订）。冷却只用于兜底旧榜：仅当存在 ≤24h 缓存**且**上游失败时，冷却窗内才返回 `stale: true`；**没有可服务的缓存时，重试不再等待 60 秒冷却，每次点击直达上游一次**（并发点击仍由 inflight 合并为一次）。上文「等待 60 秒冷却后点击重试」的描述（待人工清单第 6 项、未尽事项）已过时，已就地改正。
2. **成功清空冷却**（终审 Important 1）。此前一轮失败的 `Retry-After` 会跨过之后的成功继续生效：t=0 无缓存 429（`Retry-After: 1800`）→ 503；t=10 重试成功；t=611 TTL 过期后仍按旧冷却返回 `stale: true`，直到 t=1800。现在 `_refresh` 成功写入缓存时同步 `pop` 该周期的冷却。回归测试：`test_trending_success_clears_a_long_cooldown`（修复前 `stale: true` / 上游仅 2 次调用，RED→GREEN）。
3. **深层嵌套 JSON → 503 信封**（终审 Minor 3）。`"[" * 1_000_000` 让 `response.json()` 抛 `RecursionError`，此前逃逸为裸 500；现与 `ValueError` 一同映射为 503 `trending_unavailable`。回归用例：`test_trending_upstream_failures_without_cache_map_503[deep_nesting]`。
4. **读屏标签去重**（终审 Minor 4）。列表 `aria-label` 由「日榜榜单」改为「日榜」（`periodLabels[feed.since]`）；无静态测试断言旧字符串。

### 自动化基线（修复后）

| 命令 | 结果 |
| --- | --- |
| `uv run pytest tests/test_trending.py -q` | **44 passed**（42 + 2） |
| `uv run pytest -q` | **242 passed**（240 + 2） |
| `pnpm --dir web exec vitest run` | 21 文件 · **93 passed**（不变） |
| `pnpm --dir web build` | exit 0 |

### 真机复验（修复后按上文「服务操作序列」重启，PID 91458）

连续请求 `GET /api/github-trending?since=daily`：

| 请求 | 时刻（UTC） | HTTP | 耗时 | `fetched_at` | `stale` | 条数 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| daily #1 | 01:58:18 | 503 | 10.042s | — | — | 0 | 无缓存，上游超时（`TIMEOUT = 10.0`） |
| daily #2（#1 后 10s，仍在 60s 冷却内） | 01:58:28 | 503 | 10.018s | — | — | 0 | **耗时 10s 而非修复前的 0.0016s：无缓存时重试已直达上游**（变更 1 的真机证据），上游再次超时 |
| daily #3 | 01:59:00 | 200 | 10.445s | `2026-11-25T01:59:11.005155+00:00` | false | 16 | 上游恢复；成功已清除 #1/#2 留下的冷却（该项只有自动化可观察） |
| daily #4 | 01:59:11 | 200 | 0.0014s | 同上 | false | 16 | 600s 内命中缓存 |

同一时段直连探测上游 TTFB 为 4.10s / 0.54s（`curl` 200，3256 字节 gzip），#1/#2 的 503 来自上游瞬时慢而非本机服务异常。`GET /api/github-trending?since=bad` → 422 不变。验收后服务保持运行。
