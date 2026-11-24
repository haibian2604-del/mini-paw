# AI 日报（AIHOT Daily）实际验收记录（2026-11-24）

分支 `feat/aihot-daily`（含 7279ec7、5ab656c、561e9ef）。验收方式：真实匿名 aihot.news 上游 + 本机服务 API 实测；浏览器交互项列入「待人工执行」清单。

**结论统计：通过 7 · 待人工 8（合并为浏览器清单执行）· 待完成 0。**

## 服务操作序列

```bash
# 1. 停掉旧代码服务并确认拒绝连接（本分支改动前遗留）
pkill -f "uvicorn server.app"        # 随后 curl /api/health 失败，exit=7（连接拒绝）

# 2. 重建前端（daily 页面产出到 web/dist）
pnpm --dir web build                 # ✓ built in 290ms

# 3. 从本工作树启动服务
(nohup bash -c 'source "$HOME/Library/Application Support/mini-paw/settings.env" \
  && export MINI_PAW_SOURCE_DIR="$HOME/Library/Application Support/mini-paw/sources" \
  MINI_PAW_DATA_DIR="$HOME/Library/Application Support/mini-paw/data" \
  && cd /Users/kk/code/project/mini-paw \
  && exec uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000' \
  > /tmp/mini-paw.log 2>&1 &)

# 4. 轮询 /api/health 直至 {"status":"ok"}（2 秒后即绪）
```

全部 GET 请求均为 plain `curl http://127.0.0.1:8000/...`，Host 中间件直接放行，无需额外头。**验收结束后服务保持运行**（用户日常使用该应用）。

## 逐项结果

### 1. 首次进入显示出刊日期与「最近一期」标记 — 通过（API 侧）/ 待人工（浏览器侧）

```bash
curl -s -D - http://127.0.0.1:8000/api/ai-daily/latest
```

实测：HTTP 200，`cache-control: no-store`；payload 为 `{schemaVersion: 1, report}`，`report.date = 2026-11-24`（上海今日，即上游当日实际出刊），含 `lead`、5 个 `sections`（共 12 条）、`flashes`（4 条）、`highlights`（3 条）、`links.aihot` 与 `attribution`。「最近一期」标记逻辑由 `web/src/features/daily/dailyView.test.ts` 自动化覆盖；打开非今日期的浏览器观感列入待人工。

### 2. 往期索引与往期打开、缓存命中 — 通过

```bash
curl -s http://127.0.0.1:8000/api/ai-daily/archive          # 200，no-store，count=30
curl -s http://127.0.0.1:8000/api/ai-daily/issues/2026-11-23 # 200，no-store
```

实测：archive 返回 30 期（2026-11-24 → 2026-10-26）；`issues/2026-11-23` 200，2 个栏目 3 条。

缓存命中证据（`curl -w "%{time_total}"`，上游 latest max-age 60s 内连续请求）：

| 请求 | 耗时 | 说明 |
| --- | --- | --- |
| `GET /api/ai-daily/latest` #1 | 0.314s | 冷启动，打上游 |
| 同 URL #2 | 0.0016s | 内存缓存命中 |
| 同 URL #3 | 0.0013s | 缓存命中 |
| `GET /api/ai-daily/issues/2026-11-23` 连续两次 | 0.0011s / 0.0014s | 首次已在更早请求中取回，均为命中 |

服务端日志（/tmp/mini-paw.log）中重复 URL 仅各一条业务请求记录、无新增上游调用。缓存语义（新鲜期不打上游、304 重验、并发单飞、容量淘汰）由 `tests/test_daily.py` 的 `test_cache_serves_fresh_without_upstream_call`、`test_revalidate_pairs_304_with_same_url`、`test_concurrent_requests_share_one_upstream_call`、`test_capacity_evicts_oldest_entry` 覆盖。

### 3. 条目原文 / AIHOT 链接与 attribution — 通过

从 latest 真实响应抽取 3 条，全部字段为合法 https URL：

| 条目 | links.original | links.aihot | attribution |
| --- | --- | --- | --- |
| 智谱发布GLM-5.4 | `https://mp.weixin.qq.com/s/D-IZr-QaT1or_chminK8IQ` | `https://aihot.news/items/d4hhqnlmrclsx7d6idtvq95wz` | AIHOT / 同 aihot 链接 |
| Claude Ship 测试版 | `https://claude.com/blog/introducing-claude-ship` | `https://aihot.news/items/t7jlbaldqf2zcliuva1sofoks` | AIHOT / 同上 |
| GPT-6.2 日常对话优化 | `https://x.com/thsottiaux/status/2124998553856844186` | `https://aihot.news/items/gl6fl6hsisrt26tg83li0j4gk` | AIHOT / 同上 |

非 http(s) 链接清洗由 `test_unsafe_links_are_sanitized`、`test_sanitize_url_rejects_non_http` 覆盖；null 链接渲染为纯文本由 dailyView.test.ts 覆盖。

### 4. 缺刊、非法格式与无新闻日 — 通过

```bash
curl -s http://127.0.0.1:8000/api/ai-daily/issues/2026-11-27   # 上海今日+3
# → HTTP 404 {"error":{"code":"daily_not_found","message":"上游没有该日报"}}

curl -s http://127.0.0.1:8000/api/ai-daily/issues/20261124
# → HTTP 422 {"error":{"code":"http_422","message":"日期格式应为 YYYY-MM-DD"}}

curl -s http://127.0.0.1:8000/api/ai-daily/issues/2026-10-26   # archive 中的安静日
# → HTTP 200，sections=[]（0 条目），lead=「今日安静，无大事发生」
```

无需另找上游空刊样本：archive 末尾恰好存在真实安静期 2026-10-26，实测渲染为空栏目合法载荷。补充覆盖：`test_missing_issue_maps_404`、`test_invalid_dates_are_rejected_locally`、`test_empty_day_report_is_valid`。

### 5. 仿真上游失败 — 待人工

API 层无法用本实现模拟（上游主机硬编码为 aihot.news，见 `test_only_aihot_host_is_requested`）。连接失败映射 503 由 `test_upstream_connection_failures_map_503` 自动化覆盖。人工步骤：DevTools 屏蔽 `aihot.news` → 打开日报应显示错误提示与重试按钮 → 解除屏蔽后点重试应恢复。

### 6. Retry-After 真机触发 — 通过（按约定放弃触发，记录如下）

从 archive 取 20 个不同日期快速连发（每个日期独立缓存键、必然打上游），5.1 秒内 20 请求全部 200，未出现 429（限额约 60 req/min，20 发远未触及），按约定放弃继续加压。Retry-After 解析与冷却（秒数 / HTTP 日期 / 非法值回退默认 60s）由 `test_retry_after_seconds_and_http_date_cooldown`、`test_invalid_retry_after_uses_default_cooldown` 覆盖。

### 7. 浏览器手工清单 — 待人工（见下节）

### 8. 重启自愈 — 通过

```bash
pkill -f "uvicorn server.app"   # curl → exit=7 拒绝连接
# 按上方命令重启 → /api/health 2 秒后 {"status":"ok"}
curl -s -o /dev/null -w "%{http_code} %{time_total}s" http://127.0.0.1:8000/api/ai-daily/latest
# → 200，0.104s（内存缓存已清空，冷启动重新取上游），payload 完整：date=2026-11-24，5 栏目 12 条
```

## 待人工执行清单（浏览器项）

环境：服务运行于 127.0.0.1:8000（本分支代码 + web/dist 已构建），浏览器访问 `http://127.0.0.1:8000/#/daily`。

来自 brief Step 1 的浏览器项：

1. 打开 `#/daily`：自动显示最新一期 `2026-11-24`；顶部状态条显示本机服务在线。
2. 键盘走查：Tab 至「查看往期」→ Enter 打开往期列表 → 选某期 Enter 打开（出现「最近一期 · 2026-11-24」标记）→ Tab 至「返回最新一期」→ Enter 回到最新。
3. 往期缓存观感：打开过往期后回到最新期，页面下方直接显示往期列表，可继续点选其他日期。
4. 链接：条目原文 / AIHOT 链接新标签页打开且带 `rel="noreferrer"`；null 链接条目只显示纯文本、无锚点；页脚 attribution（AIHOT）保留。
5. 溢出：375px 与 1440px 下长标题/长摘要换行不横向溢出；打开安静期 `2026-10-26` 显示「本期无条目。」。
6. 刷新：在某一期刷新页面后返回最新一期（设计行为，无 per-date 深链）。
7. 预览模式：`?preview=1#/daily` 渲染示例日报与往期列表，DevTools Network 对 `/api/ai-daily/*` 零请求，页头显示「页面预览 · 示例数据」。
8. 错误与恢复：DevTools 屏蔽 `aihot.news` 后打开日报 → 红色错误条 +「（N 秒后可重试）」+ 重试按钮；解除屏蔽点重试恢复（上游失败仿真，对应第 5 项）。

来自 brief Step 1 第 6 项的补充观察（可选）：

9. 若上游返回带 Retry-After 的 503（真机极难触发，第 6 项已注明），确认倒计时文案与按钮禁用态。

## 未尽事项

- 无待完成项。浏览器 8+1 项待人工执行后本批次即完全闭环。
