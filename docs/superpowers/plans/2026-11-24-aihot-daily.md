# AIHOT Daily Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户从 mini-paw 阅读最新与近期往期 AI 日报，可回查 AIHOT 版面和第三方原文。

**Architecture:** 服务端 `server/daily/client.py` 用 httpx 匿名读取 aihot.news 三个日报端点，校验 `schemaVersion` 与必需字段、清洗不安全链接，进程内按 URL 缓存（ETag 再验证、请求合并、Retry-After 冷却）；路由转发校验后的载荷并以 `no-store` 供本机浏览器。前端 `DailyPage` 为薄组件，读取行为抽成可注入依赖的纯状态机 `dailyView.ts`，预览模式用示例数据。

**Tech Stack:** Python、FastAPI、httpx、pytest；React、TypeScript、Vite、shadcn/ui、Vitest（无 jsdom，纯函数 + renderToStaticMarkup）。

**Spec:** [产品 PRD §AI 日报](../product/mini-paw-prd.md) · [上游 OpenAPI](https://aihot.news/openapi-v1.json) · [AIHOT 公开使用规则](https://aihot.news/terms) · [日报页面](https://aihot.news/daily)

## Global Constraints

- 现有个人 Mac、本机单用户范围。匿名读取无需 AIHOT 账号、API Key 或云模型配置，使用正常的客户端 User-Agent，匿名统计标识可省略。
- 只请求固定主机 `aihot.news` 与三个官方路径：`/api/v1/dailies/latest`、`/api/v1/dailies?limit=30`、`/api/v1/dailies/{date}`。请求总时限 10 秒，解压后正文上限 1 MiB，禁止跟随重定向（含旧域名 301）。
- 日期为 YYYY-MM-DD 且必须是真实日历日（上海日历）。非法日期 422（`http_422`），缺刊 404 `daily_not_found`，上游不可用 503 `daily_unavailable`，响应不合契约（含超限/重定向/JSON/schemaVersion≠1）502 `daily_invalid`；带 Retry-After 时透传该响应头。
- 上游契约：`schemaVersion` 恒为 1；`DailyResponse{schemaVersion, report, notice?}`；report 必有 `date, generatedAt, windowStart, windowEnd, links.aihot, lead, sections, flashes`，可选 `attribution{name,url}` 与 `highlights`（≤3）；section 条目必有 `title, summary, source.name, links{aihot?, original}`；无新闻日 sections/flashes/highlights 为空数组且 lead 仍描述覆盖时段。archive 为 `DailiesResponse{schemaVersion, count, items[]}`，条目必有 `date, generatedAt, leadTitle?, leadParagraph?, links.aihot`。未知可选字段不丢弃。
- 页面显示来源、AIHOT 当期链接和条目原文；`attribution`、`links` 保留（URL 仅接受 http/https，否则置空不展示）。日报内容只留阅读流程，不落库、不进模型上下文。
- 缓存只在进程内存：最多 32 个资源条目，服从 no-store / max-age / must-revalidate；最新与索引 max-age 60 秒、按日期 300 秒（以响应 Cache-Control 为准）；过期先重检，304 仅配对同 URL 缓存正文。429/503 服从 Retry-After（秒数或 HTTP 日期），无有效值冷却 60 秒。
- 已确认的产品默认（按评审稿建议执行）：入口「工作区 → AI 日报」（`/daily`），独立于「简报与总结」；只在查看时同步——上海时间 08:05 后下次打开查新一期，出刊前复查已知最新期，索引只在打开往期时读取，页面关闭不轮询；首版原样阅读 AIHOT 摘要与栏目，最近 30 期索引，往期正文按需加载。
- 每项验证后独立本地提交，仅暂存任务涉及文件。

## Review Focus

- 最新一期尚未更新时，页面显示上游实际出版日期，并标记为最近一期（C3）→ Task 3 `load marks a report from a previous day as latest available`。
- 304 只与同路径、同查询的缓存正文配对；过期内容先重检。200 替换整期，条目撤回时随更新消失（C2）→ Task 2 `test_revalidate_pairs_304_with_same_url`、`test_200_replaces_issue_and_withdrawn_link_disappears`。
- 429 或 503 遵循 Retry-After（秒数与 HTTP 日期）。同一资源并发请求合并，暂时失败由页面显示重试状态（C2）→ Task 2 `test_retry_after_seconds_and_http_date_cooldown`、`test_concurrent_requests_share_one_upstream_call`；Task 3 错误重试用例。
- 无新闻、没有该期、上游出错各有独立结果。未知可选字段不妨碍阅读（C1）→ Task 1 `test_empty_day_report_is_valid`、`test_missing_issue_maps_404`、`test_contract_violations_map_502`、`test_unknown_optional_fields_pass_through`。
- 日报功能独立于模型、GitHub 和工作区资料。预览模式仅显示示例且请求计数为零（C3）→ Task 3 `preview renders examples and never fetches`。

---

### Task 1: 服务端日报读取（D1）

**Files:**
- Create: `server/daily/__init__.py`（空）、`server/daily/client.py`、`server/daily/routes.py`、`tests/test_daily.py`
- Modify: `server/app.py`

**Interfaces:**
- Consumes: 现有错误信封 `{"error": {"code", "message"}}`；`server/app.py` lifespan 状态注入惯例（对齐 `app.state.model_stream` 的测试替换方式）。
- Produces（Task 2、3 依赖的精确签名）:
  - `UPSTREAM_BASE = "https://aihot.news"`、`TIMEOUT = 10.0`、`MAX_BODY = 1_048_576`
  - `class DailyUnavailable(Exception): def __init__(self, code: Literal["daily_unavailable","daily_invalid","daily_not_found","daily_rate_limited"], message: str, retry_after: int | None = None)`
  - `def sanitize_url(value: object) -> str | None`：仅接受 `http://`/`https://` 且带主机名的 str，否则 None。
  - `class DailyClient:` 构造 `__init__(self, transport: httpx.AsyncBaseTransport | None = None, clock: Callable[[], float] = time.time)`；方法 `async def latest(self) -> dict`、`async def archive(self) -> dict`、`async def issue(self, date: str) -> dict`，均返回已校验、已清洗的上游 JSON（原样保留未知字段）。Task 1 的实现直接逐次请求；缓存/合并/冷却/换新策略由 Task 2 在同类内部加入，不改动这三个签名。
  - 路由：`GET /api/ai-daily/latest`、`GET /api/ai-daily/archive`、`GET /api/ai-daily/issues/{date}`，成功响应均带 `Cache-Control: no-store`；`DailyUnavailable` 映射 `daily_not_found`→404、`daily_invalid`→502、`daily_unavailable`/`daily_rate_limited`→503（带 `Retry-After` 头当 `retry_after` 非 None）。
  - app.py：lifespan 内 `app.state.daily_client = DailyClient()`；注册 `daily_router`。

- [ ] **Step 1: 写失败测试 `tests/test_daily.py`（前半：路由与契约）**

测试文件顶部定义可复用的最小合法载荷；测试写法沿用 `tests/test_brief_stream.py`：`settings` fixture（tmp_path 建空 source 目录与 data 目录）；每个用例 `with TestClient(create_app(settings), base_url=ORIGIN) as client:` 进入后替换 `app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler), clock=clock)`（clock 为返回可变浮点的闭包，默认 `time.time`），再用 `client.get(…, headers={"Origin": ORIGIN})` 请求；并发用例用 `asyncio.run(scenario())` 直调 `client_method`。

```python
import json
import time
import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.daily.client import MAX_BODY, DailyClient, sanitize_url

ORIGIN = "http://127.0.0.1:8000"

@pytest.fixture
def settings(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    return Settings(source_dir=root, data_dir=tmp_path / "data")

def report_payload(date="2026-11-24", **overrides):
    payload = {
        "schemaVersion": 1,
        "report": {
            "date": date, "generatedAt": f"{date}T00:30:00+08:00",
            "windowStart": f"{date}T08:00:00+08:00", "windowEnd": f"{date}T08:00:00+08:00",
            "links": {"aihot": f"https://aihot.news/daily/{date}"},
            "attribution": {"name": "AIHOT", "url": f"https://aihot.news/daily/{date}"},
            "lead": {"title": "头条标题", "leadParagraph": "导语正文。"},
            "sections": [{"label": "模型发布/更新", "items": [{
                "id": "it1", "title": "条目标题", "summary": "条目摘要。",
                "source": {"id": "s1", "name": "公众号：示例"},
                "links": {"aihot": "https://aihot.news/items/it1", "original": "https://example.com/post"},
                "attribution": {"name": "AIHOT", "url": "https://aihot.news/items/it1"},
            }]}],
            "flashes": [{"title": "快讯标题", "source": {"name": "快讯来源"},
                         "links": {"aihot": None, "original": "https://example.com/flash"},
                         "publishedAt": f"{date}T01:00:00+08:00"}],
            "highlights": [{"title": "看点标题", "summary": "看点摘要。"}],
        },
    }
    payload["report"].update(overrides)
    return payload

def archive_payload():
    return {"schemaVersion": 1, "count": 1, "items": [{
        "date": "2026-11-24", "generatedAt": "2026-11-24T00:30:00+08:00",
        "leadTitle": "头条标题", "leadParagraph": "导语正文。",
        "links": {"aihot": "https://aihot.news/daily/2026-11-24"},
    }]}
```

进入客户端的方式（每个用例）：

```python
app = create_app(settings)
with TestClient(app, base_url=ORIGIN) as client:
    calls = []
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"', "Cache-Control": "max-age=60, must-revalidate"})
    app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
    response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
```

用例（全部先红）：
- `test_three_routes_pass_through_validated_payload`：handler 记录请求 method/host/path，三个路由各自 200；latest 请求路径 `/api/v1/dailies/latest`、archive 为 `/api/v1/dailies` 且 `limit=30`、issue 为 `/api/v1/dailies/2026-11-24`；响应头含 `Cache-Control: no-store`；响应 JSON 与上游逐字一致（含 `attribution`、未知字段）。
- `test_only_aihot_host_is_requested`：handler 断言 `request.url.host == "aihot.news"` 与 `request.url.scheme == "https"`，构造指向其他主机的场景（base 固定即可满足——以 handler 收到的实际 URL 断言收尾）。
- `test_invalid_dates_are_rejected_locally`：`/api/ai-daily/issues/2026-13-40`、`/api/ai-daily/issues/not-a-date` → 422 且不触上游（handler 内 `pytest.fail`）。
- `test_missing_issue_maps_404`：issue 路由上游返回 404 → 本机 404 `daily_not_found`。
- `test_empty_day_report_is_valid`：`lead=None`、`sections=[]`、`flashes=[]`、`highlights=[]` → 200。
- `test_contract_violations_map_502`：参数化 `schemaVersion=2`、缺 `report`、缺 `links`、响应体非 JSON、`content` 超过 `MAX_BODY`（`"x" * (MAX_BODY + 1)`）、handler 返回 301、handler 返回 500 → 全部 502 `daily_invalid`，且 301 场景上游只被调用一次（不跟随重定向）。
- `test_upstream_connection_failures_map_503`：handler 抛 `httpx.ConnectError("boom")` 与 `httpx.ReadTimeout("slow")` 各一例 → 503 `daily_unavailable`。
- `test_unsafe_links_are_sanitized`：条目 `links.original="javascript:alert(1)"`、flash `links.original="ftp://x"` → 200，响应中对应值为 `null`，`title/summary` 保留。
- `test_unknown_optional_fields_pass_through`：report 与条目附加 `"extraField": {"k": 1}` → 200 响应含该字段。
- `test_sanitize_url_rejects_non_http`：`sanitize_url("javascript:alert(1)") is None`、`sanitize_url("ftp://x") is None`、`sanitize_url("//no-scheme") is None`、`sanitize_url("https://aihot.news/daily") == "https://aihot.news/daily"`。

- [ ] **Step 2: 运行确认红灯**

Run: `uv run pytest tests/test_daily.py -q`
Expected: FAIL — `ModuleNotFoundError: server.daily`。

- [ ] **Step 3: 实现 `server/daily/client.py`、`server/daily/routes.py`，接入 `server/app.py`**

client：`_fetch(url, params)` 用 `httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False, transport=self._transport)` 发 GET（头 `Accept: application/json`、`Accept-Encoding: gzip`、默认 UA）；`response.status_code` 404→`daily_not_found`、429/503→`daily_rate_limited`（解析 Retry-After）、3xx→`daily_invalid`、其余非 200→`daily_invalid`；`json()` 失败、`schemaVersion != 1`、缺必需键、正文超 `MAX_BODY`、连接/超时异常→`daily_invalid`/`daily_unavailable`。`_validate_daily`/`_validate_archive` 校验必需键并递归 `sanitize_url` 清洗 `links.original/aihot` 与 `attribution.url`（不安全置 None），保留其余字段。D1 版 `latest/archive/issue` 各自直接 `_fetch` + 校验返回。routes：三个 GET，`DailyUnavailable` 按上述映射为 JSONResponse；日期用 `date.fromisoformat` 校验（失败 `HTTPException(422, "日期格式应为 YYYY-MM-DD")`）。app.py lifespan 加 `app.state.daily_client = DailyClient()`，注册路由。

- [ ] **Step 4: 运行确认绿灯与全量回归**

Run: `uv run pytest tests/test_daily.py tests/test_app.py -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/daily/ tests/test_daily.py server/app.py
git commit -m "feat: read aihot daily from upstream"
```

### Task 2: 缓存、撤稿重检、冷却与按需同步（D2）

**Files:**
- Modify: `server/daily/client.py`、`tests/test_daily.py`

**Interfaces:**
- Consumes: Task 1 的 `DailyClient`、`DailyUnavailable`、载荷校验。
- Produces:
  - 内部状态（均在 `DailyClient` 实例内）：`_cache: dict[url, _Entry]`（`_Entry = (etag: str | None, payload: dict, fetched_at: float, fresh_until: float)`，容量 `CACHE_CAPACITY = 32`，超出按 `fetched_at` 最旧驱逐）；`_cooldown: dict[url, float]`（冷却截止时刻）；`_inflight: dict[url, asyncio.Task]`（请求合并）；`_last_issue_date: str | None`。
  - `no-store` 响应不入缓存；`max-age`（无则 `s-maxage`，无则 0）决定 `fresh_until`；`must-revalidate`（本上游恒有）下过期必重检，绝不直接回陈旧正文。
  - 再验证：仅对同 URL 发 `If-None-Match: <etag>`；304 无正文→保留原 payload、`etag` 与来源不变，仅顺延 `fresh_until`；200→整体替换 payload 与 etag（撤回条目随之消失）。304 到达但无对应缓存条目→`daily_invalid`。
  - 冷却期内同 URL 请求不触上游，立即抛 `DailyUnavailable("daily_rate_limited", …, retry_after=剩余秒)`；Retry-After 解析秒数或 HTTP 日期（GMT），无效值用 `DEFAULT_COOLDOWN = 60`。
  - 同步策略并入 `latest()`：`_last_issue_date` 存在且上海下次出刊时刻（该日期 +1 天 08:05，即 UTC 00:05，固定偏移）未到→改走 `issue(_last_issue_date)` 复查该期；否则请求 latest，成功后 `_last_issue_date = max(_last_issue_date, report.date)`；`issue()` 成功同样推进（不回退）。

- [ ] **Step 1: 写失败测试（后半，追加到 `tests/test_daily.py`）**

- `test_cache_serves_fresh_without_upstream_call`：固定 `clock`（可变浮点）；首次 200 后推进 clock 30 秒再请求 → handler 调用计数仍为 1。
- `test_revalidate_pairs_304_with_same_url`：过期后（+61s）请求，handler 断言收到 `If-None-Match` 等于首次响应 ETag 且 URL 不变，回 304 空 body → 200 响应、payload 逐字不变、clock 再推进 30s 内不再触上游（fresh_until 顺延）。
- `test_200_replaces_issue_and_withdrawn_link_disappears`：issue 首取（etag A，含条目 it1）；过期重检回 200 新 etag B、sections 抽掉该条目 → 响应不再含 `it1`；再过期重检 handler 断言 `If-None-Match: B`。
- `test_304_without_cached_body_is_invalid`：直接（无首取）让 handler 回 304 → 502 `daily_invalid`。
- `test_retry_after_seconds_and_http_date_cooldown`：429 + `Retry-After: 120` → 首次 503 且 `Retry-After` 头存在；冷却期内再请求不上游（计数不变）仍 503；冷却后重检成功。第二个用例用 `Retry-After: <HTTP 日期 GMT>`（取 clock+90s 格式化）验证解析。
- `test_invalid_retry_after_uses_default_cooldown`：`Retry-After: banana` → 冷却按 60 秒。
- `test_concurrent_requests_share_one_upstream_call`：handler 内 `await gate.wait()` 放行；`asyncio.gather` 两个 `latest()` → handler 计数 1，两结果一致。
- `test_capacity_evicts_oldest_entry`：对 33 个不同日期 issue 逐个请求（handler 返回对应 payload），第 1 个日期的缓存被驱逐——过期后重检它时 handler 收到 `If-None-Match` 为空（无缓存可配对时客户端发无 If-None-Match 的普通 GET）。实现提示：驱逐只影响缓存，响应仍成功。
- `test_latest_rechecks_known_issue_before_publish_time`：clock 为 UTC `2026-11-24T07:00:00Z`（上海 15:00，11-25 期未到点）；先成功 `latest()`（date=2026-11-24，`_last_issue_date` 记账）；清空缓存后再 `latest()` → 上游收到 `/api/v1/dailies/2026-11-24` 而非 `/latest`。
- `test_latest_checks_new_issue_after_shanghai_publish`：同上但 clock 为 UTC `2026-11-25T00:06:00Z`（上海 08:06）→ 上游收到 `/api/v1/dailies/latest`。
- `test_no_store_responses_are_not_cached`：latest 响应带 `Cache-Control: no-store` → 连续两次请求都触上游且不发 If-None-Match。

- [ ] **Step 2: 运行确认红灯**

Run: `uv run pytest tests/test_daily.py -q`
Expected: Task 1 用例仍绿，本步新用例红（缓存行为缺失）。

- [ ] **Step 3: 在 `DailyClient` 内实现缓存、合并、冷却与同步策略**

`_resource(url, params)`：冷却中→立即 `daily_rate_limited`；有新鲜缓存→返回；有过期缓存→带 If-None-Match 再验证；无缓存→普通 GET；进行中请求→`_inflight` 共享同一 Task（异常各自传播）。Cache-Control 解析仅需 `no-store`、`max-age`、`s-maxage`、`must-revalidate` 的存在性/数值。`latest()` 头部加入同步策略分支。保持 Task 1 全部用例语义不变。

- [ ] **Step 4: 运行确认绿灯与全量回归**

Run: `uv run pytest tests/test_daily.py -q && uv run pytest -q`
Expected: 全部 PASS（116+ 新增）。

- [ ] **Step 5: Commit**

```bash
git add server/daily/client.py tests/test_daily.py
git commit -m "feat: cache and revalidate aihot daily"
```

### Task 3: 阅读页、往期与预览（D3）

**Files:**
- Create: `web/src/features/daily/api.ts`、`web/src/features/daily/dailyView.ts`、`web/src/features/daily/dailyView.test.ts`、`web/src/features/daily/DailyPage.tsx`、`web/src/features/daily/DailyPage.test.tsx`
- Modify: `web/src/App.tsx`、`web/src/features/workspace/navigation.ts`、`web/src/features/workspace/examples.ts`

**Interfaces:**
- Consumes: Task 2 的三个本机接口；ChatPage 已确立的「纯控制器 + 薄组件 + 静态测试」模式；`navigation.ts` ready 标记；`examples.ts` 预览数据。
- Produces:
  - `api.ts` 类型：`DailyLink = { aihot: string | null; original: string | null }`、`DailySource = { id?: string; name: string }`、`DailyItem = { id?: string | null; title: string; summary: string; source: DailySource; links: DailyLink }`、`DailySection = { label: string; items: DailyItem[] }`、`DailyFlash = { title: string; source: DailySource; links: DailyLink; publishedAt: string }`、`DailyHighlight = { title: string; summary?: string; source?: DailySource; links?: DailyLink }`、`DailyReport = { date: string; generatedAt: string; lead: { title: string; leadParagraph: string } | null; sections: DailySection[]; flashes: DailyFlash[]; highlights?: DailyHighlight[]; links: { aihot: string }; attribution?: { name: string; url: string } }`、`DailyArchiveEntry = { date: string; leadTitle: string | null; leadParagraph: string | null; links: { aihot: string } }`。
  - `api.ts` 函数：`shanghaiToday(): string`（`new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date())`）；`getLatest(): Promise<DailyReport>`、`getArchive(): Promise<DailyArchiveEntry[]>`（解 `{"items": …}`）、`getIssue(date: string): Promise<DailyReport>`；503 时读取 `Retry-After` 响应头（秒），抛 `DailyError { message: string; retryAfter?: number }`，其余沿用 `payload?.error?.message` 约定。
  - `dailyView.ts`：`createDailyView(deps: DailyDeps, notify: () => void)`，`DailyDeps = { latest(): Promise<DailyReport>; archive(): Promise<DailyArchiveEntry[]>; issue(date: string): Promise<DailyReport> }`；`view(): DailyView`，`DailyView = { mode: "latest" | "archive" | "issue"; report?: DailyReport; entries?: DailyArchiveEntry[]; loading: boolean; error?: { message: string; retryAfter?: number } }`；方法 `load()`（进页取 latest）、`openArchive()`、`openDate(date)`、`retry()`（重发上一个动作）。不 import React。
  - `DailyPage({ preview }: { preview: boolean })`（App.tsx 在 `path === "/daily"` 渲染）；展示组件独立导出：`DailyIssueView({ report, isLatest }: { report: DailyReport; isLatest: boolean })`（lead、今日看点 highlights、各栏目 items、快讯 flashes、页脚 attribution+AIHOT 链接；`!isLatest` 时显示「最近一期 · {report.date}」标记）、`DailyArchiveList({ entries, onOpen }: …)`（日期倒序由上游保证，渲染为按钮列表）。
  - `examples.ts` 新增 `exampleDailyReport: DailyReport` 与 `exampleDailyArchive: DailyArchiveEntry[]`（链接指向 aihot.news 真实版面，无危险 URL）。
  - `navigation.ts` 工作区组新增 `{ path: "/daily", icon: Newspaper, name: "AI 日报", ready: true, description: "阅读 AIHOT 每日 AI 日报与近期往期。" }`（放在「简报与总结」之后）。

- [ ] **Step 1: 写失败测试（控制器 `dailyView.test.ts` + 静态 `DailyPage.test.tsx`）**

控制器用例（fake deps + 可拒绝对象）：
- `load` 后 `mode==="latest"` 且 report 就绪；report.date 早于 `shanghaiToday()`（deps 注入 `today` 常量或比较项由测试传）→ `DailyPage` 层的 isLatest 判定输入 `view.report.date === view.today` 为 false。（`DailyView` 增加 `today: string` 字段，由控制器取 `shanghaiToday()`——为可测性允许 deps 注入 `today?: string`。）
- `openArchive` 切 mode 并装 entries；`openDate("2026-11-20")` 调 `deps.issue` 并切 mode；`retry()` 重放失败前的动作。
- deps.reject 场景：`error.message` 就绪、`retryAfter` 透传，`retry()` 清 error 重新加载。
- `loading` 状态在动作进行中为 true、结束为 false。

静态用例（`renderToStaticMarkup` + `vi.spyOn(globalThis, "fetch")`）：
- `preview renders examples and never fetches`：`<DailyPage preview />` 不发 fetch；包含示例头条标题、「AIHOT 日报」attribution 文案、`/daily` 侧的往期入口文案。
- `DailyIssueView` 渲染：lead 标题/导语、「今日看点」、栏目 label 与条目标题+摘要+来源名、「快讯」、原文与 AIHOT 链接的 `href` 为合法 http(s)；`isLatest={false}` 时含「最近一期 · 2026-11-24」；`isLatest={true}` 时不含该标记。
- `DailyArchiveList` 渲染日期列表并可点击（button + 文本）。
- 空栏目日（sections=[]、lead=None）渲染「本期无条目」提示文案且不崩溃。

- [ ] **Step 2: 运行确认红灯**

Run: `pnpm --dir web exec vitest run src/features/daily/`
Expected: FAIL — 模块不存在。

- [ ] **Step 3: 实现 api.ts、dailyView.ts、DailyPage 与接线**

`DailyPage` 非 preview 用 `useReducer` 计数 + `useMemo(createDailyView(realDeps, force))`，挂载 `load()`（同 ChatPage 的 booted ref 守卫），卸载不再有流需要中止（纯 GET）。阅读版式沿用 shadcn + Tailwind；链接 `target="_blank" rel="noreferrer"` 仅当 href 合法（api 已保证 http/https，前端对 null 链接渲染纯文本）。App.tsx 增 `/daily` 分支与 intro 文案；navigation 新增条目。预览分支用 `exampleDailyReport/exampleDailyArchive` 渲染，零 fetch。

- [ ] **Step 4: 运行测试与构建确认绿灯**

Run: `pnpm --dir web exec vitest run src/features/daily/ && pnpm --dir web exec vitest run && pnpm --dir web build`
Expected: PASS，`tsc --noEmit` 无错误。

- [ ] **Step 5: 浏览器手工核查清单（写入 Task 4 验收文档草稿）**

键盘走查：进页自动出最新期 → Tab 到往期 → 打开某期 → 返回最新；长标题与空栏目不溢出（375px/1440px）；刷新后仍在当前期；预览 `?preview=1#/daily` Network 零请求。

- [ ] **Step 6: Commit**

```bash
git add web/src/features/daily/ web/src/App.tsx web/src/features/workspace/navigation.ts web/src/features/workspace/examples.ts
git commit -m "feat: add ai daily reading page"
```

### Task 4: 实际验收与文档

**Files:**
- Create: `docs/testing/2026-11-24-aihot-daily-acceptance.md`

**Interfaces:**
- Consumes: Task 1–3 全部交付；真实匿名端点（无需任何配置）。

- [ ] **Step 1: 起本地服务，按验收清单逐项执行并记录实际结果**

1. 首次进入 `/daily`：显示上游实际出刊日期；若非今日上海日期，出现「最近一期」标记。
2. 打开往期索引与任一往期，返回最新；重复进入不重复打上游（服务端日志/计数验证缓存命中）。
3. 条目原文与 AIHOT 链接可点击且为 http(s)；attribution 页脚保留。
4. 无新闻日与缺刊：合成日期（如尚未存在的明天）打开 → 404 提示；无新闻期正常渲染空栏目。
5. 仿真上游失败（DevTools 屏蔽 aihot.news）→ 重试状态与提示；恢复后重试成功。
6. 真实匿名端点验证 `Retry-After` 行为可选（不易触发 429 则注明「未触发，由自动化测试覆盖」）。
7. 浏览器手工清单（Task 3 Step 5）逐项执行。
8. 重启服务后再次进入 → 按需重新取得日报（内存缓存清空后自愈）。

- [ ] **Step 2: 记录验收文档**

逐条写实际命令/操作、现象与结论（通过 / 待人工 / 待完成+原因）；不记录任何密钥（本功能无密钥）。

- [ ] **Step 3: Commit**

```bash
git add docs/testing/2026-11-24-aihot-daily-acceptance.md
git commit -m "docs: record aihot daily acceptance"
```

## 交付与后续

D1–D4 完成后形成独立功能版本。RSS/MCP 接入、个性化总结或日报进聊天上下文属后续批次，需另行确认模型外发与内容使用范围后再立计划。

---

## 附件：接入选型记录（2026-11-24 评审稿原文摘要）

| 方式 | 能力和适用位置 |
| --- | --- |
| REST API · 推荐 | 匿名 GET 取得结构化日报、按日详情和日期索引，保留来源、摘要、栏目和链接。 [API 文档](https://aihot.news/agent?tab=api) |
| RSS | 头条导语与整期目录，保留最近 30 期，适合阅读器订阅。 |
| MCP | `aihot_get_daily` 适合以后把日报作为 AI 对话工具，需另行定义工具执行与上下文规则。 |
| Agent Skill | 面向 Codex 等宿主的自然语言查询。 |

2026-11-24 实测：三个日报 JSON 接口均 200；按日期接口带同 URL ETag 重检返回 304；latest/索引 max-age 60 秒、日期详情 300 秒，均 must-revalidate；每天 08:00（Asia/Shanghai）出刊。

## 附件：产品默认（开发按此执行）

1. 入口「工作区 → AI 日报」，独立于「简报与总结」。
2. 只在查看时同步：08:05 后首次打开检查新一期，异常或缺刊可手动重试。
3. 首版原样阅读 AIHOT 摘要与栏目 + 最近 30 期索引；个性化总结或带入聊天需再确认模型外发范围。
