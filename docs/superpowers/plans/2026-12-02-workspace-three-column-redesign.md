# 三栏工作台重构开发计划

> 实施时使用 superpowers:subagent-driven-development 或 superpowers:executing-plans，按复选框交付。

**Goal**　按 [三栏工作台 Demo](../../design/three-column-dashboard-demo.html) 与 [重构设计方案](../../design/workspace-redesign-spec.md)，把主导航收敛为工作台、文档资料、随记、设置四组，工作台首页改为「画布 + 最近工作」三栏布局，Chat 与 Agent 成为工作台子视图（`/chat`、`/task`）。

**Architecture**　保留现有 hash 路由与页面组件，只重排归属与样式：`/chat`、`/task` 归入工作台组（导航高亮工作台）；首页 composer 持有分模式草稿与选材，经 App 层一次性交接（goal + sources + sessionId/taskId）带入子视图；「最近工作」面板复用现有会话、任务、资料、简报查询，点击用真实记录 ID 落到对应视图。视觉令牌（base/ink/muted/line/accent/wash）随首页任务引入 `web/src/index.css`，后续任务推广到其余页面。

**Tech Stack**　React、TypeScript、Tailwind CSS + `index.css` 设计令牌、shadcn/ui、vitest、pnpm。

**Spec**　[工作台重构设计方案](../../design/workspace-redesign-spec.md)。Demo 中的回复、任务结果、模型选项与简报正文均为示意；正式页面沿用现有服务、模型配置和数据读写流程。

## Global Constraints

- 主导航四组：工作台、文档资料、随记、设置。`/chat`、`/task` 仍为真实路由（子视图），侧栏高亮工作台，顶栏工作台组显示「工作台 / Chat / Agent」页签。
- 现有路由与重定向行为不变：`/briefs`→`/documents`、`/briefs/:id` 详情保留、`/assets/prompts`、`/assets/skills` 保留、旧下线路径「功能已下线」提示页保留。
- 页内数据流不变：Chat 流式与失败恢复、Agent 计划审阅/勾选执行/停止/文件变更确认、简报片段确认边界、目录管理（全部资料／未分类／自建目录，用户已确认保留）、随记 notesFlow、设置读写。向模型发送仍经现有确认。
- 无障碍与输入：44px 命中、focus-visible 焦点样式、键盘完成选材/关闭弹窗/发送/勾选执行；`⌘ / Ctrl + Enter` 提交、普通 Enter 换行、输入法组字期间不提交。
- 响应式：约 940px 以下「最近工作」收起、经顶栏「最近」按钮展开；约 690px 侧栏横向排布；375px 为最小验收宽度；文档列表与预览窄屏纵向。
- 测试命令：`pnpm --dir web exec vitest run`（全量）、`pnpm --dir web build`（含 tsc）、`uv run pytest -q`（后端不动，作回归保险）。

## Review Focus

1. 首页 Chat/Agent 模式草稿与选材互不串扰，切模式后各自草稿仍在。由 Task 2 验证。
2. 最近工作四类记录点击落到正确视图并使用真实记录 ID；空态、加载、失败与重试齐全。由 Task 2 验证。
3. 子视图收起右栏；返回首页保留原草稿；新建进入空白流程；刷新与前进／后退回到对应视图。由 Task 1、3 验证。
4. 文档页资料与简报切换、列表与预览并列、目录栏保留、窄屏纵向。由 Task 4 验证。
5. `⌘/Ctrl+Enter` 提交、Enter 换行、组字期间不提交。由 Task 2（首页 composer）与 Task 3（子视图沿用 Chat 既有发送语义）验证。
6. 旧会话、旧任务、已有简报的历史回查不受重构影响。由 Task 3、6 验证。

## 实施约定（评审依据）

- **交接机制**：App 持有一次性 `handoff = { mode?, goal?, sources?, sessionId?, taskId? }`；首页提交/最近点击写入后跳转，子视图挂载时消费并清空。`sources` 复用 `ConfirmedSource` 类型（片段已确认），Chat 走现有 `initialSources` 通道。
- **首页选材**：复用 Chat 现有 SourcePicker 弹窗（片段级确认），选材结果即 `ConfirmedSource[]`，不新增外发边界。
- **文档目录栏保留**：列表列含「全部资料／未分类／自建目录」与搜索；预览改为并列右栏，行点击切换预览并 `aria-pressed` 高亮。
- **「最近」按钮**：挂在顶栏（仅首页显示），App 持有开合状态；桌面隐藏（CSS 断点控制），≤940px 生效。
- **视觉令牌**：按 Demo 终态在 `index.css` 定义 `--base/--ink/--muted/--line/--accent/--wash` 与 canvas 光晕、prism、composer、activity、面板样式；首页任务先行，Task 5 推广。

## Task 1 · 导航四组与子视图归位

**文件**　修改 `web/src/features/workspace/navigation.ts`、`WorkspaceNavigation.tsx`、`web/src/App.tsx`、`web/src/features/workspace/assistantTabs.tsx`（如需），调整 `WorkspaceNavigation.test.tsx`、`App.test.tsx`。

**接口**　`navigation` 变为四组；工作台组 `pages: [/, /chat, /task]`；`getPage` 对 `/chat`、`/task` 直接命中工作台组；`entryForPath` 其余映射不变；`offlineNoticeRoute` 不变。顶栏在工作台组渲染三个页签；侧栏仍每组建一项。

- [x] 增加用例：侧栏恰四项（工作台/文档资料/随记/设置）；访问 `/chat`、`/task` 时侧栏高亮工作台、顶栏出现「工作台 / Chat / Agent」三页签且当前页签 `aria-current="page"`；`/assets/prompts`、`/assets/skills`、`/briefs/:id`、下线路径的高亮与提示行为不变。先跑 `pnpm --dir web exec vitest run src/features/workspace src/App.test.tsx` 确认新断言失败。
- [x] 重写 `navigation.ts` 四组结构；更新 `WorkspaceNavigation.tsx`（无 AI 助手组；topbar 页签来自当前组 pages）；`App.tsx` 的 surface class、`work-intro` 标题与文案按新归属调整（`/chat` 显示 Chat 文案、`/task` 显示 Agent 文案，均不显示「AI 助手」字样）。
- [x] 「最近」按钮接线：App 持有 `recentOpen` state，顶栏右侧渲染「最近」按钮（仅 `path === "/"` 时，`aria-controls`/`aria-expanded`，桌面断点隐藏——CSS 在 Task 2 落地，本任务先挂 DOM），点击切换并回焦。
- [x] 重跑工作区与 App 测试、`pnpm --dir web exec vitest run`、`pnpm --dir web build`、`uv run pytest -q`，通过后提交。

## Task 2 · 三栏首页：画布与最近工作

**文件**　重写 `web/src/features/dashboard/Dashboard.tsx`；修改 `web/src/App.tsx`（handoff state）、`web/src/index.css`（令牌、canvas/prism/actions/composer/activity 样式、940/690 断点）；调整 `Dashboard.test.tsx`、`Dashboard.actions.test.tsx`、`App.test.tsx`。

**接口**　首页 `grid: minmax(0,1fr) + 306px`；画布含 prism 装饰、`今天想处理什么？` 标题、三张行动卡（开始 Agent／导入资料／快速记录）、composer（Chat/Agent 模式切换、textarea、已选资料行、「＋ 选择资料」、「开始 Chat / 开始 Agent ↑」主按钮）；右栏「最近工作」含四页签（对话历史/任务/资料/简报）、每页签独立搜索、记录行（标题/摘要/时间）、底部「新建对话」。数据复用：`api.listSessions`、`api.listTasks`、`/api/documents` + `/api/sources`（现有 useLoad）、App 传入的 briefs history。

- [x] 增加用例（先失败）：composer 模式切换互保草稿并更换占位文案与主按钮；`⌘/Ctrl+Enter` 提交、Enter 换行、IME 组字（`isComposing`）不提交；选择资料打开 SourcePicker 并回填已选行；提交后跳转 `/chat`/`/task` 且 App 交接 goal+sources；四页签各自空态/加载/失败+重试、搜索只作用于当前分类；四类记录点击分别落到 `/chat`（带 sessionId）、`/task`（带 taskId）、`/documents`（定位预览）、`/briefs/:id`；≤940px「最近」按钮展开面板（`aria-expanded`）；导入资料与快速记录复用现有 upload/notesFlow。
- [x] 实现 App 层 `handoff`（写入后跳转、子视图消费后清空——子视图接线在 Task 3，本任务先落 App state 与跳转）。
- [x] 重写 Dashboard：删除命令卡/KPI/近期区块，保留 health 失败横幅、upload、notesFlow、NoteEditor；按 Demo 终态写画布与 activity 样式及设计令牌。
- [x] 重跑 dashboard/workspace 测试、全量 vitest、build、`uv run pytest -q`，通过后提交。

## Task 3 · Chat / Agent 子视图接入

**文件**　修改 `web/src/features/chat/ChatPage.tsx`、`web/src/features/tasks/TaskPage.tsx`、`web/src/features/workspace/assistantTabs.tsx`、`web/src/App.tsx`、`web/src/index.css`（subhead/switcher/surface），调整 `ChatPage.test.tsx`、`TaskPage.test.tsx`、`assistantTabs` 测试。

**接口**　子视图头部：`← 返回工作台首页`、Chat/Agent 切换（`aria-pressed`，沿用现有切换机制）、「历史记录」（现有 ChatSessionList / HistoryDrawer）、「新建对话 / 新建任务」。ChatPage 新增可选 `initialGoal`、`initialSessionId`；TaskPage 新增可选 `initialGoal`、`initialTaskId`、`initialSources`；App 挂载时传入 handoff 并清空。

- [x] 增加用例（先失败）：从首页交接进入 Chat 后草稿与已选资料就位、进入 Agent 后目标预填；最近面板点击旧会话/旧任务进入对应详情（现有 session.load / flow.open 通路）；返回首页后原模式草稿仍在首页 composer 恢复；新建对话/任务进入空白流程；子视图不渲染右栏（activity 不存在）；输入法组字期间 `⌘/Ctrl+Enter` 不提交（`keyCode === 229` / `isComposing`）、普通 Enter 换行。
- [x] 接入 handoff 与 subhead；移除「AI 助手」字样的页内标题（AssistantModeTabs 改造为 subhead switcher）；现有流式、失败恢复、停止确认、文件变更预览与提交流程不动，跑相关回归。
- [x] 重跑 chat/tasks 测试、全量 vitest、build、`uv run pytest -q`，通过后提交。

## Task 4 · 文档资料：切换、并列布局与目录保留

**文件**　修改 `web/src/features/documents/DocumentsPage.tsx`、`web/src/features/briefs/BriefPages.tsx`（BriefHistory 适配为可嵌入列表+阅读器）、`web/src/App.tsx`、`web/src/index.css`（library-layout、940px 纵向），调整 `DocumentsPage.test.tsx`、`App.briefs.test.tsx`。

**接口**　页头下「全部资料 / 简报历史」切换（`aria-pressed`）；桌面 `grid-template-columns: minmax(0,1fr) minmax(0,1.25fr)`——列表列 = 目录栏 + 搜索 + 资料行（简报切换时为简报列表），预览列 = 资料 chunks 预览或 BriefReader（正文/来源/下载/带入 Chat/生成简报）；行点击切换预览、`aria-pressed` 高亮、预览标题聚焦；≤940px 单列纵向（列表上、预览下）。目录管理（新建/改名/删除、回收站）行为不变；`/briefs/:id` 详情路由不变。

- [x] 增加用例（先失败）：切换器两态列表正确且搜索互不影响；行点击右栏预览更新并高亮；简报切换下行点击右栏显示正文、来源、下载；带入 Chat / 生成简报仍走现有确认边界；目录栏新建/改名/删除回归；预览标题可聚焦（键盘）；窄屏断言纵向布局类。
- [x] 实现：DocumentsPage 拆列表/预览两列并接切换器；BriefHistory 改为输出列表+阅读器组合（移除独立 section 包装）；App 中 documents surface 的结构相应调整。
- [x] 重跑 documents/briefs 测试、全量 vitest、build、`uv run pytest -q`，通过后提交。

## Task 5 · 随记与设置面板统一

**文件**　修改 `web/src/features/notes/NotesPage.tsx`、`web/src/features/settings/SettingsPage.tsx`（样式与反馈为主）、`web/src/index.css`（surface/field/primary/焦点样式统一、断点核对），调整对应测试。

**接口**　三页复用同一面板语言：圆角 surface、`.field` 输入、深色 primary、`focus-visible` 轮廓；设置保存成功与失败均有明确反馈（现有机制保留，补齐文案与角色 `role="status"`）；随记搜索/编辑行为不变；690px 断点侧栏横向、375px 无横向溢出。

- [x] 增加用例（先失败）：设置保存成功显示反馈、失败显示错误；随记页主要面板类名与焦点样式存在（className 断言）。
- [x] 按令牌统一两页面板样式；核对 940/690/375 断点的布局类与横向溢出（CSS 审查 + 测试断言）。
- [x] 重跑 notes/settings 测试、全量 vitest、build、`uv run pytest -q`，通过后提交。

## Task 6 · 验收与记录

**文件**　新增 `docs/testing/2026-12-02-workspace-redesign-acceptance.md`；如有小修一并提交。

- [x] 自动化门禁：`uv run pytest -q`、`pnpm --dir web exec vitest run`、`pnpm --dir web build` 全绿，数字记入验收记录。
- [x] 用临时实例（隔离端口与数据目录，参照 `docs/testing/2026-11-29-document-folders-acceptance.md` 的做法，零写入真实库）走五条路径：首页发起 Chat、首页发起 Agent、打开最近对话、打开最近任务、从文档带入资料；核对 Chat/Agent 中侧栏高亮工作台、模式草稿互保、返回首页草稿恢复、新建进入空白流程、刷新与前进/后退落对视图。假模型或可用真实模型证据记入记录；浏览器细节（375px、横屏、键盘、焦点、横向溢出、空态）无法自动化的列入待人工。
- [x] 用旧会话、旧任务、已有简报验证历史回查与简报来源核对/下载；确认目录管理与回收站不受影响。
- [x] 随记/设置与文档、简报搜索输入的 field/focus/690px 面板语言统一（Task 5 遗留：documents/briefs surface 的搜索输入与目录下拉未加 `.field`，focus/690px 规则未覆盖该 surface）。
- [x] 提交验收记录与小修。

实施取值：目录功能保留、首页选材复用 SourcePicker 片段确认、交接经 App 层一次性 handoff、「最近」按钮挂顶栏。这些约定用于让现有数据流不被重构破坏、行为可核对。

> 2026-12-02 全部任务完成：验收记录见 [docs/testing/2026-12-02-workspace-redesign-acceptance.md](../../testing/2026-12-02-workspace-redesign-acceptance.md)。浏览器侧细节（375px、横屏、键盘、焦点、横向溢出、空态、刷新/前进后退实测）与真实实例重启仍待人工，清单在验收记录「五、待人工清单」。
