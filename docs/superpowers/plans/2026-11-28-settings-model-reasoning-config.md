# 设置页模型配置修正实施计划（Anthropic 预设 + 思考模式开关）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除设置页中不可用的 Anthropic 协议预设，把"思考模式支持"从前后端两份硬编码白名单改为保存在模型配置里的开关字段。

**Architecture:** `ModelInput`（聊天模型）与默认模型配置各增加 `supports_reasoning` 布尔字段，随现有 JSON 配置文件持久化；后端 `with_reasoning` 改按字段校验，删除 `supported_efforts` 白名单；前端 `reasoningOptions` 改读字段，旧白名单降级为表单预填种子函数。顺带删除 `Settings.reasoning_effort` 载体字段，思考程度改为 `model_stream` 显式参数。

**Tech Stack:** FastAPI + pydantic（后端），React + TypeScript + vitest（前端），uv / pnpm 工具链。

**Spec:** 本文件"背景与决策"节（2026-11-28 设置配置面审查结论：死预设误导用户；自定义 OpenAI 兼容端点因白名单写死而无法开启思考；白名单在前后端各一份需同步维护）。

## 背景与决策（Spec）

审查发现的问题与已确定的决策：

1. **Anthropic 预设是死选项。** `SettingsPage.tsx` 的 `modelPresets` 含 `DeepSeek · Anthropic`、`GLM · Anthropic` 两个预设，但生成与连接测试只走 OpenAI 兼容协议，选中即弹红色警告。决策：**删除这两个预设**；手动输入 `/anthropic` 结尾 URL 的警告保留（防御自填地址）。
2. **思考白名单改为模型字段。** 现状：前端 `reasoningOptions()`（`web/src/features/assistant/reasoning.tsx`）与后端 `supported_efforts()`（`server/models/reasoning.py`）各维护一份 host+model 白名单，自定义端点永远无法开启思考。决策：**`supports_reasoning` 布尔字段是唯一事实来源**，白名单数据降级为前端预填种子。
3. **字段为 true 时提供全部五档**（default/off/low/high/max），不再区分"某模型缺 off 档"等子集差异（GLM 同样接受 `thinking.type=disabled` 载荷）。字段为 false 时仅 default。
4. **旧白名单 → 种子函数 `guessReasoningSupport(base_url, model_id)`**，仅用于设置表单在 base_url/model_id 变化时预填开关初值，用户可覆盖。
5. **升级兼容（明确不做自动迁移）：** 已保存配置缺字段 → 默认 `false` → 思考档位消失，需在设置中重新保存该模型（表单预填使这一步近乎无感）。不做加载时自动播种。
6. **字段卫生：** `Settings.reasoning_effort` 无 env 来源、无 UI、仅作请求载体，删除；思考程度改为 `model_stream` 的显式参数，简报/简历生成显式传 `"default"`。
7. **`POST /model/import` 批量导入的模型一律 `false`**，用户需要时逐个编辑开启。

## Global Constraints

- 后端验证：`uv run pytest`；前端验证：`pnpm --dir web exec vitest run` 与 `pnpm --dir web build`（含 `tsc --noEmit`）。
- 提交风格：无前缀祈使句英文短句（参照 `git log`，如 "Remove duplicate assistant mode tabs"）；每任务一提交，仅暂存本任务文件。
- 密钥永不回显：所有 public 载荷只带 `key_configured` 布尔，不带 key 本身。
- `ModelInput` 保持 `extra="forbid"`；旧 JSON 文件缺新字段必须能加载（pydantic 默认值已满足）。
- 本机单用户部署；不改数据库 schema（字段存 JSON 配置文件，无需迁移）。
- 中文用户可见文案。

## Review Focus

实现者最可能踩的输入/条件，及期望行为（每条已钉进对应任务的测试）：

1. **旧配置文件缺 `supports_reasoning` 字段** → 必须正常加载且值为 `false`，不报错（Task 2 测试）。
2. **未开启字段的模型发非 default 思考档** → 后端 422 拒绝，不静默降级（Task 3 测试）。
3. **`reasoning_effort: "off"` 的载荷形状** → 仍为 `{"extra_body": {"thinking": {"type": "disabled"}}}` 且不带 `reasoning_effort` 键；其余档位为 `{"extra_body": {"thinking": {"type": "enabled"}}, "reasoning_effort": <档位>}`（Task 3 测试，现有断言原样保留）。
4. **设置页表单在 base_url / model_id 变化后** → 开关按种子函数重置预填值，用户手动切换的值在保存前不被覆盖（Task 4 测试）。
5. **切换模型 profile 后思考档位越界** → ChatPage/TaskPage 发送前 `reasoningOptions(...).includes(effort)` 守卫回落 `"default"`，现有行为不变（Task 5 现有测试保住）。

---

### Task 1: 删除 Anthropic 协议预设

**Files:**
- Modify: `web/src/features/settings/SettingsPage.tsx:15-23`（`modelPresets` 常量）
- Test: `web/src/features/settings/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: 无。
- Produces: `modelPresets` 仅含 OpenAI 兼容端点；无导出变化，后续任务不依赖本任务。

- [ ] **Step 1: 写失败测试**

在 `SettingsPage.test.tsx` 增加测试：渲染设置页（沿用该文件现有渲染辅助），断言"服务预设"下拉的选项集合不含 `Anthropic` 字样（`screen.queryAllByText(/Anthropic/)` 为空，且不出现 `https://api.deepseek.com/anthropic` 值）。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --dir web exec vitest run src/features/settings/SettingsPage.test.tsx`
Expected: FAIL（预设列表当前含两个 Anthropic 项）。

- [ ] **Step 3: 删除预设项**

从 `modelPresets` 数组删除 `{ value: "https://api.deepseek.com/anthropic", ... }` 与 `{ value: "https://open.bigmodel.cn/api/anthropic", ... }` 两项。保留 `endsWith("/anthropic")` 红色警告块不动。

- [ ] **Step 4: 全量验证**

Run: `pnpm --dir web exec vitest run && pnpm --dir web build`
Expected: 全部 PASS，构建通过。

- [ ] **Step 5: Commit**

```bash
git add web/src/features/settings/SettingsPage.tsx web/src/features/settings/SettingsPage.test.tsx
git commit -m "Remove unusable Anthropic protocol presets"
```

---

### Task 2: 后端配置面增加 supports_reasoning 字段

**Files:**
- Modify: `server/config.py:7-16`（`Settings`）
- Modify: `server/settings.py`（`ModelInput`、`ModelInput.resolve`、`save_settings`、`public_model`、`public_settings`）
- Test: `tests/test_settings.py`

**Interfaces:**
- Consumes: 现有 `Settings`/`ModelInput` 定义与 JSON 持久化函数（`load_settings`/`save_settings`/`load_chat_models`/`persist_chat_models`）。
- Produces（Task 3/4 依赖）:
  - `Settings.model_supports_reasoning: bool = False`
  - `ModelInput.supports_reasoning: bool = False`
  - `GET /api/settings` 返回：`model.supports_reasoning: bool`、`models[].supports_reasoning: bool`
  - 持久化载荷：`model-settings.json` 键 `{"base_url", "model_id", "api_key", "supports_reasoning"}`；`chat-models.json` 每项含 `supports_reasoning`
  - `ModelInput.resolve(current: Settings) -> Settings` 把 `supports_reasoning` 写入结果的 `model_supports_reasoning`

- [ ] **Step 1: 写失败测试**（追加到 `tests/test_settings.py`，沿用现有 `config` fixture 与客户端风格）

```python
def test_reasoning_support_flag_persists_and_round_trips(config):
    # PUT /api/settings/model 带 supports_reasoning=True → GET 返回 model.supports_reasoning is True
    # 重启（重新 load_settings）后仍为 True；保存的 JSON 文件含该键
def test_reasoning_support_defaults_false_for_legacy_files(config):
    # 手写不含 supports_reasoning 的 model-settings.json / chat-models.json
    # → GET 返回两者均为 False，请求不报错
def test_imported_models_default_reasoning_false(config):
    # POST /api/settings/model/import → 新项 supports_reasoning is False
```

- [ ] **Step 2: 运行测试确认失败**

Run: `uv run pytest tests/test_settings.py -v`
Expected: 新增 3 个测试 FAIL（字段不存在 / 载荷无该键）。

- [ ] **Step 3: 实现**

- `server/config.py`：`Settings` 增加 `model_supports_reasoning: bool = False`（`from_env` 不读它）。
- `server/settings.py`：`ModelInput` 增加 `supports_reasoning: bool = False`；`ModelInput.resolve` 的最终 `model_copy(update={...})` 加 `"model_supports_reasoning": self.supports_reasoning`（`resolve_endpoint` 不动，list/import 探测路径无关）；`save_settings` 载荷加 `"supports_reasoning": settings.model_supports_reasoning`；`public_model` 返回值加 `"supports_reasoning": model.supports_reasoning`；`public_settings` 的 `model` 字典加同名键。

- [ ] **Step 4: 运行测试确认通过**

Run: `uv run pytest`
Expected: 全部 PASS（既有测试不改即过：缺字段文件走默认值）。

- [ ] **Step 5: Commit**

```bash
git add server/config.py server/settings.py tests/test_settings.py
git commit -m "Persist per-model reasoning support flag"
```

---

### Task 3: 后端校验改读字段，思考程度显式传参

**Files:**
- Modify: `server/models/reasoning.py`（删 `supported_efforts`；`with_reasoning`、`reasoning_parameters` 签名）
- Modify: `server/models/client.py:9-20`（`stream_model` 签名）
- Modify: `server/app.py:123`（`model_stream` 契约注释）
- Modify: `server/briefs/service.py:42,47,65,70`、`server/careers/suggestions.py:45`、`server/chat/routes.py:103,127`、`server/chat/service.py:33,39`、`server/tasks/routes.py:42,84,136,148`、`server/tasks/service.py:76,83,132,156`
- Modify: `server/config.py`（删 `Settings.reasoning_effort`）
- Test: `tests/test_reasoning.py`（重写）

**Interfaces:**
- Consumes: Task 2 的 `Settings.model_supports_reasoning`。
- Produces（Task 4/5 及运行时依赖）:
  - `with_reasoning(settings: Settings, effort: ReasoningEffort = "default") -> Settings`：`effort != "default"` 且 `not settings.model_supports_reasoning` 时抛 `HTTPException(422, "该模型尚未支持思考模式，请先在设置中开启")`；通过则原样返回 settings（不再 model_copy）。
  - `reasoning_parameters(effort: ReasoningEffort) -> dict`（载荷形状不变，见 Review Focus 3）。
  - `stream_model(settings, messages, effort: ReasoningEffort = "default")`；`app.state.model_stream(settings, messages, effort)`。
  - 简报与简历建议链路显式传 `"default"`。

- [ ] **Step 1: 重写 `tests/test_reasoning.py` 为失败状态**

保留三个测试的意图，按新契约改写：

```python
# test_reasoning_reaches_provider_payload: Settings(..., model_supports_reasoning=True)，
#   adapter.stream_model(settings, messages, effort) 直传档位；参数化载荷断言原样保留。
# test_reasoning_flag_gates_efforts: flag=True 接受全部五档；flag=False（默认）发 "high"/"off" 抛 HTTPException，"default" 放行。
# test_chat_and_agent_apply_selected_effort_and_agent_keeps_it:
#   假模型签名 (config, messages, effort)，seen.append(effort)；断言 seen == ["off", "max", "max"] 不变。
```

- [ ] **Step 2: 运行测试确认失败**

Run: `uv run pytest tests/test_reasoning.py -v`
Expected: FAIL（签名/字段不匹配）。

- [ ] **Step 3: 实现**

- `server/models/reasoning.py`：删 `supported_efforts` 与 `urlparse` 导入；`with_reasoning` 按上述契约；`reasoning_parameters(effort)`。
- `server/models/client.py`：`stream_model(settings, messages, effort="default")`，`**reasoning_parameters(effort)`。
- `server/config.py`：删 `reasoning_effort` 字段。
- 调用点机械替换：`briefs/service.py`、`careers/suggestions.py` 的 `model_stream(settings, messages)` → `(settings, messages, "default")`；`chat/service.py`、`tasks/service.py` 增加 `effort` 形参并下传；`chat/routes.py:103`、`tasks/routes.py:42,136` 在 `with_reasoning(...)` 校验后把 `selection.reasoning_effort` / `task["reasoning_effort"]` 作为独立实参传给 service。

- [ ] **Step 4: 运行测试确认通过**

Run: `uv run pytest`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add server/models/reasoning.py server/models/client.py server/app.py server/config.py server/briefs/ server/careers/suggestions.py server/chat/ server/tasks/
git commit -m "Gate thinking efforts by model flag and pass effort explicitly"
```

---

### Task 4: 前端设置页"支持思考模式"开关与预填

**Files:**
- Modify: `web/src/features/assistant/reasoning.tsx`（新增 `guessReasoningSupport`，文件末尾；不改动本任务中 `reasoningOptions`）
- Modify: `web/src/features/settings/SettingsPage.tsx`（`ModelConfig` 类型、`example`、`modelDraft`、表单）
- Test: `web/src/features/settings/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: Task 2 的 API 载荷（`model.supports_reasoning`、`models[].supports_reasoning`）。
- Produces（Task 5 依赖）:
  - `ModelConfig` 增加 `supports_reasoning: boolean`（`SavedChatModel`、`ModelSettings` 随之）。
  - `guessReasoningSupport(base_url: string, model_id: string): boolean` — 数据来自 Task 5 将删除的前端白名单（deepseek-flash / deepseek-v4-pro / glm-5.3 系 / glm-5.2 同表），未知组合返回 `false`。

- [ ] **Step 1: 写失败测试**（`SettingsPage.test.tsx`）

```tsx
// test: 表单渲染"支持思考模式"开关；保存时 PUT/POST 请求体含 supports_reasoning
// test: 选择已知组合（api.deepseek.com + deepseek-flash）→ 开关预填为开；
//       手动关掉后保存 → 请求体 supports_reasoning=false（用户覆盖优先）
// test: 未知组合默认关
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --dir web exec vitest run src/features/settings/SettingsPage.test.tsx`
Expected: FAIL（无开关、无字段）。

- [ ] **Step 3: 实现**

- `reasoning.tsx` 末尾新增 `guessReasoningSupport`（host+model 判定表）。
- `SettingsPage.tsx`：`ModelConfig` 加 `supports_reasoning: boolean`；`example.model` 与测试 fixture 补 `supports_reasoning: false`（`tsc` 会暴露所有遗漏点）；`modelDraft` 增加 `supports_reasoning` 字段；`edit()` 中 `field !== "model_id"` 分支不变，另在 base_url / model_id 变化时 `draft.supports_reasoning = guessReasoningSupport(base_url, model_id)`；`selectProfile` 的 `modelDraft(...)` 同样带出已存值；表单 model_id 下方加 Switch（label「支持思考模式」，help 文案「开启后可在 Chat 与任务中选择思考程度」）；三个保存分支的请求体透传 `draft.supports_reasoning`。

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --dir web exec vitest run && pnpm --dir web build`
Expected: 全部 PASS，构建通过（fixture 类型缺漏由 tsc 全量暴露）。

- [ ] **Step 5: Commit**

```bash
git add web/src/features/assistant/reasoning.tsx web/src/features/settings/SettingsPage.tsx web/src/features/settings/SettingsPage.test.tsx
git commit -m "Add reasoning support toggle to model settings"
```

---

### Task 5: 前端思考选项改读字段，删除 host 白名单

**Files:**
- Modify: `web/src/features/assistant/reasoning.tsx:20-29`（`reasoningOptions`）
- Test: `web/src/features/assistant/reasoning.test.ts`（重写）

**Interfaces:**
- Consumes: Task 4 的 `ModelConfig.supports_reasoning`（`guessReasoningSupport` 仅被 Task 4 的设置表单使用，本任务不消费）。
- Produces: `reasoningOptions(settings?: ModelSettings, profile?: string): ReasoningEffort[]` 签名不变；命中 profile 且其 `supports_reasoning` 为真 → `["default", "off", "low", "high", "max"]`，否则 `["default"]`。`ReasoningSelect`、`ChatPage.tsx:242,442`、`TaskPage.tsx:524,652` 无需改动。

- [ ] **Step 1: 重写 `reasoning.test.ts` 为失败状态**

```ts
// fixture: 默认模型与 models[] 均带 supports_reasoning
// test: routing 指向 flag=true 的 profile → 全部五档
// test: flag=false / 缺字段的 profile（undefined 容错）→ ["default"]
// test: assistant_profile="global" 跟随 global_profile 的行为保持（现有断言语义保留）
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --dir web exec vitest run src/features/assistant/reasoning.test.ts`
Expected: FAIL（现按 host 白名单推导，fixture 无该 host 命中）。

- [ ] **Step 3: 实现**

`reasoningOptions` 删除 URL/模型名判定，改为：`const model = assistantModel(settings, profile); return model?.supports_reasoning ? ["default","off","low","high","max"] : ["default"];`

- [ ] **Step 4: 全量验证**

Run: `pnpm --dir web exec vitest run && pnpm --dir web build && uv run pytest`
Expected: 全部 PASS，构建通过（前后端契约最终对齐）。

- [ ] **Step 5: Commit**

```bash
git add web/src/features/assistant/reasoning.tsx web/src/features/assistant/reasoning.test.ts
git commit -m "Derive thinking options from model reasoning flag"
```

---

## 明确不做（审查结论维持）

- 不做 Anthropic 协议后端支持（需要新协议适配层，另立项目）。
- 不把服务预设挪到后端配置（个人项目，改前端常量即可）。
- 不迁移侧边栏 localStorage 偏好到服务端（UI 已声明"当前浏览器"边界）。
- 不做已存模型的自动播种迁移：升级后思考档位消失属预期，用户在设置中重新保存即恢复（表单预填使其无感）。
