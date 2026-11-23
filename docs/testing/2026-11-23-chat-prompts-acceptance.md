# AI 对话与 Prompt 模板验收记录（2026-11-23）

- 环境：本机 macOS，`uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000`，模型配置来自 `~/Library/Application Support/mini-paw/settings.env`（GLM 系列，密钥未记录）。
- 真实模型：全部流式请求打到已配置的真实云端模型，以下「delta」均为模型实际输出。
- 所有 POST 请求携带 `Origin: http://127.0.0.1:8000`（中间件校验）；SSE 用 `curl -sN`。
- 结论汇总：4 项通过、1 项部分通过（API 层通过，浏览器表单部分待人工）、1 项浏览器部分整体待人工。详见各项判定与文末「待人工执行清单」。
- 本次验收在真实库中产生的数据（可删除）：会话 `7591bea3-e4a6-4bf2-98f8-395719477fcb`（验收-上下文-20261123，7 轮）、`78759862-78fb-4b17-a1e3-d4a9c4bf4df0`（验收-资料-20261123，2 轮）、`24095929-5fba-4c1d-bf2c-66fb9401ce5b`（验收-模板-20261123，1 轮）；模板 `验收模板-20261123` 已在验收中删除，无残留。

## 1. 上下文：两轮引用 + 超过十轮只带最近十个 — 通过（十轮窗口为自动测试覆盖）

命令（同一会话内连续三轮，真实模型）：

```bash
SID=$(curl -s -X POST http://127.0.0.1:8000/api/chat/sessions -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' -d '{"title":"验收-上下文-20261123"}' | jq -r .id)
curl -sN -X POST "http://127.0.0.1:8000/api/chat/sessions/$SID/stream" \
  -H 'Origin: http://127.0.0.1:8000' -H 'Content-Type: application/json' \
  -d '{"request_id":"acc-t1-001","text":"请记住数字 42，下一轮我会问你。现在只回复：好的。"}'
curl -sN … -d '{"request_id":"acc-t1-002","text":"我请你记住的数字是多少？只回答数字本身。"}'
curl -sN … -d '{"request_id":"acc-t1-003","text":"把我请你想住的数字乘以 10，只回答结果。"}'
```

实际输出：第 1 轮 delta `好的。`；第 2 轮 delta `42`；第 3 轮 delta `420`。第二轮与第三轮均正确引用第一轮内容。

11 轮截断验证：对真实模型跑 11 轮成本过高，未执行（标记为可选）。窗口逻辑由自动测试覆盖：`tests/test_chat_stream.py::test_context_window_keeps_last_ten_turns`（`server/chat/service.py` 中 `completed_turns[-CONTEXT_TURNS:]`，`CONTEXT_TURNS = 10`）。界面「最近十条范围」提示属浏览器渲染，列入待人工清单。

## 2. 失败/取消轮次不入上下文；同 request_id 重发不重复调模型 — 通过

- 同 request_id 重发（复用第 1 项会话，重放 `acc-t1-002` 同文）：

```bash
curl -sN -o /dev/null -w '%{http_code}\n' -X POST "…/stream" -H 'Origin: …' \
  -d '{"request_id":"acc-t1-002","text":"我请你记住的数字是多少？只回答数字本身。"}'
```

实际输出：`HTTP 409`，响应体 `{"error":{"code":"request_exists","message":"该请求已提交过，请勿重复发送。"},"turn_id":"be99eb5a-…"}`。随后 sqlite 校验 `SELECT request_id, COUNT(*) FROM chat_turns WHERE session_id=… GROUP BY request_id` 三条均为 `1`——模型只被调用过一次。
- 失败/取消轮次不入上下文：本次验收实际产生了 `cancelled`（acc-stop-001）与 `failed/interrupted`（acc-kill-002）轮次，其后的 acc-stop-002 轮流式回答正常（`只回复：插槽已释放。` 语义正确），未见把取消/失败轮当上下文的迹象。精确断言由自动测试覆盖：`test_failed_and_cancelled_turns_excluded_from_context`、`test_duplicate_request_id_returns_existing_turn`。

## 3. 带资料一轮使用片段；下一轮不再引用；库中无片段原文 — 通过

- 会话 `验收-资料-20261123`。第 1 轮携带真实资料 `sources/mini-paw-cloud-acceptance-2026-11-23.md` 的前 400 字符（`source_id: S1`，`name` 为真实文件名），提问「用一句话概括它讲了什么」。实际输出：模型正确概括「题为 "Cloud acceptance" 的验收说明，要求本工作台保留来源引用并支持可重复的浏览器下载」——使用了片段内容。
- 第 2 轮不带 sources，问「请完整引用 Cloud acceptance 资料片段的第一句英文原文…」。实际输出：`本轮无资料。`——片段不跨轮泄漏。
- sqlite 抽查：`SELECT COUNT(*) FROM chat_turns WHERE user_text LIKE '%preserve source references%'` 与 `'%This workstation must preserve%'` 均为 **0**——片段原文未入库（第 1 轮 assistant_text 中出现的 "Cloud acceptance" 是模型概括输出，非存储的片段原文）。资料选择/确认弹窗属浏览器流程，列入待人工清单。

## 4. 模板创建、搜索、编辑、删除、带入草稿；编辑后旧消息正文不变 — 通过（API 层）

```bash
curl -s -X POST http://127.0.0.1:8000/api/prompts -H 'Origin: …' -H 'Content-Type: application/json' \
  -d '{"name":"验收模板-20261123","content":"验收用：请只回复收到。","tags":["验收","sql"]}'
# → {"id":"8e147fde-…","tags":["验收","sql"],…}
curl -sG http://127.0.0.1:8000/api/prompts -H 'Origin: …' --data-urlencode 'q=验收'   # 按名称命中
curl -sG http://127.0.0.1:8000/api/prompts -H 'Origin: …' --data-urlencode 'q=SQL'    # 按标签命中（大小写不敏感）
curl -sG http://127.0.0.1:8000/api/prompts -H 'Origin: …' --data-urlencode 'q=nomatch-xyz'  # → {"items":[]}
curl -s -X PATCH http://127.0.0.1:8000/api/prompts/8e147fde-… -d '{"content":"验收用（已编辑）：…"}'
curl -s -X DELETE http://127.0.0.1:8000/api/prompts/8e147fde-…   # → {"ok":true}；再删 → 404
```

旧消息正文不变：先用模板原文「验收用：请只回复收到。」发起真实对话轮（`acc-tpl-001`），PATCH 修改模板后再 `GET /api/chat/sessions/{id}`，该轮 `user_text` 仍为 `'验收用：请只回复收到。'`（未随模板变化）。
「带入草稿」跨页流转、编辑/删除确认弹窗、标签展示属浏览器流程，列入待人工清单。

## 5. 停止生成、刷新回查、重启后 running → 失败（interrupted） — 通过

- 停止生成：对长输出请求 `curl -sN --max-time 2 …`（模拟用户点停止断开 SSE）。2 秒后查询会话：最后一轮 `"status": "cancelled"`；随后立即发起新一轮成功流式完成——并发插槽已释放。
- 重启回查：发起长文流式请求（acc-kill-002），3 秒后 `kill -TERM <uvicorn-pid>` 杀掉服务（health 检查确认 DOWN），重新执行启动命令，`GET /api/chat/sessions/{id}` 返回最后一轮：

```json
{"status": "failed", "error_code": "interrupted", "request_id": "acc-kill-002"}
```

由 lifespan 启动钩子 `interrupt_chat_running`（`server/chat/repository.py` 将 running 批量置 `failed/interrupted`）实现。浏览器「刷新后失败态展示与重试按钮」列入待人工清单。

## 6. 保存新模型设置后新轮次使用新配置 — 待人工（机制已代码验证 + 自动测试覆盖）

- 代码验证：chat/briefs 流式路由每请求读取 `request.app.state.settings`（`server/chat/routes.py:89`）；设置保存端点直接替换 `app.state.settings = candidate`（`server/settings.py:131`），新轮次即刻用新配置，进行中的生成持旧快照不受影响（与 README「进行中的生成保持原配置」一致）。
- 自动测试覆盖配置加载/保存路径（`uv run pytest`，settings 相关套件）。
- 未做实机验证原因：验收不得改动真实模型配置（唯一存储即用户现用配置，无可隔离的沙箱写入点）。**人工步骤**：设置页改一个可观察的值（如模型名）→ 发起新轮 → 观察新配置生效（会话详情 `model` 字段变化）→ 改回。

## 待人工执行清单（浏览器项，按 Task 4 / Task 6 报告汇总）

准备：`uv run uvicorn server.app:app_factory --factory --host 127.0.0.1 --port 8000` + `pnpm --dir web dev`，打开 `http://127.0.0.1:5173`。逐项勾选：

### AI 对话（#/chat）
- [ ] 键盘 Tab 顺序可达：会话列表 → 新建 → 重命名 → 资料 checkbox → 「查看待发送片段」→ 弹窗编辑/确认 → 输入框 → 发送。
- [ ] 勾选资料 → 确认片段 → 计数「已确认片段 N / 4」与上下文提示出现；再改选资料 → 「已选资料变化…」提示并要求重新确认。
- [ ] Enter 发送、流式逐字输出、「停止生成」生效且输入框恢复、状态标签「已停止」。
- [ ] IME（macOS 拼音）：组词时 Enter 只上屏候选不发送；候选上屏后 Enter 发送；鼠标点发送始终可用。
- [ ] 失败轮「重试」：改错模型配置制造失败 → 「失败」标签 + 「重试」重发同一问题，草稿不丢。
- [ ] 375px：单列无横向溢出，长标题/长正文 wrap-anywhere，SourcePicker 不撑破。
- [ ] 1440px：左列表右双列，流式输出正常换行，确认弹窗居中不超屏。
- [ ] 生成中切换会话/页面 → 「停止当前生成？」弹层：「继续生成」留在原地流不断；「停止并切换/离开」流停、路由切换、草稿不串。
- [ ] 生成中刷新/关标签 → beforeunload 确认。
- [ ] 上下文范围提示（最近十条）与失败轮 failed/interrupted 状态在界面的展示。

### Prompt 模板（#/assets/prompts）
- [ ] 新建模板：名称/内容/标签；标签逗号分隔去空去重（上限 10）保存。
- [ ] 搜索框按名称与标签过滤（大小写不敏感），清空恢复全部，空结果显示「没有匹配的模板。」。
- [ ] 编辑：改内容 → 「保存修改」确认弹窗；取消保留表单值；确认后列表更新。
- [ ] 删除：确认弹窗；取消不动；确认后移除；（可选）停后端删除失败提示且列表仍在。
- [ ] 「带入对话」：跳转 /chat 新会话、输入框预填模板内容、提示「已带入模板，请确认后发送。」；不自动发送；再次进入 /chat 无残留提示。

### 零请求与 StrictMode
- [ ] `/?preview=1#/chat` 与 `/?preview=1#/assets/prompts`：控件禁用、显示示例数据、Network 面板 0 个 `/api/chat/*`、`/api/sources`、`/api/prompts` 请求。
- [ ] 页面间前进/后退草稿保留（React StrictMode 双挂载不丢状态）。
