# mini-paw 助手优先前端重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 mini-paw 改为默认打开 AI 助手的四入口应用，完成现有页面的布局、交互、组件和状态优化。

**Architecture:** 保留 Vite 应用及 hash 路由，由 App 负责路由与跨页交接，由各业务页面持有读取、编辑和执行状态。复用现有 shadcn/ui 组件及 Tailwind CSS v4 语义令牌，先迁移共享壳层，再逐页替换布局并回归真实数据流程。

**Tech Stack:** React、TypeScript、Vite、shadcn/ui（现有 Base UI 实现）、Tailwind CSS v4、Lucide React、pnpm、Vitest。

**Spec:** [本计划的设计约定](#设计约定)、[现行 PRD](../../product/mini-paw-prd.md)、[产品路线图](../../product/mini-paw-roadmap.md)、[功能收敛方案](2026-12-01-mini-paw-feature-consolidation.md)。用户确认的「AI 助手默认入口、去掉独立工作台」作为本次导航变更要求，任务 1 同步产品文档。

## Global Constraints

- 正式页面以实际内容量、已确认业务流程和实机验收确定布局。独立原型只用于大致风格与配色参考。交互、文案状态、组件尺寸与可访问性在正式页面内验证。
- 复用 `web/src/components/ui/` 现有组件及 Tailwind 工具类。对共享组件补齐所需变体；页面级响应式与布局通过 Tailwind 表达。沿用现有依赖、构建工具、路由、请求和状态管理。
- 维持 API、数据库、后端权限、既有数据及已下线模块的行为。正式页面读取现有服务，测试夹具只用于自动化验证。已确认片段仍按当前业务流程与时点发送。
- 主入口为「AI 助手、文档资料、随记、设置」。助手默认对话，使用页内按钮切换任务。资料、简报和历史记录可各自回查。
- 单项实施通过后做聚焦的本地提交。浏览器验收使用隔离验证工作区和明确允许外发的测试资料。

## Review Focus

1. 用户正在用中文输入法选词时触发快捷键，保留组字行为且发送计数为零（任务 2）。
2. Agent 目录任务与普通任务的片段确认分属规划和执行阶段，失败或拒绝响应时保持已确认来源的真实状态（任务 2）。
3. 简报历史刷新、旧链接和无来源的新建直达均能到达正确页面，且不会触发生成（任务 3）。
4. 375px 用户可创建、改名和删除目录，删除目录沿用已有资料处理规则（任务 3）。
5. 随记未保存时通过主导航或浏览器后退离开，取消离开后标题和正文可继续编辑（任务 4）。

---

## 设计约定

- **助手**：空白页突出输入区，桌面历史与主导航共享左侧区域，窄屏从助手顶部打开历史。对话与任务切换紧邻输入区。已有会话与任务进入阅读布局，计划、执行和结果依次呈现。
- **资料与简报**：桌面采用列表与详情分区，宽度不足时进入独立详情。评审宽度为 1440×900、768×900、375×900、667×375。初始设计以 768px 切导航、960px 切列表与详情布局，允许按实际内容压测调整并记录最终值。
- **视觉**：暖白画布 `#FAF9F7`、近白面板 `#FDFCFB`、细分隔 `#EAE8E5`、炭黑主操作 `#18181B` 配白字。粉紫 `#ECDFF6` 与浅杏 `#F8E4DF` 用于助手空白页或局部选中反馈。初始圆角层级为 8/12/16px，分别用于控件、面板与弹窗。选中、错误、焦点与禁用各有可辨识状态，正常文本对比度目标 4.5:1，关键控件边界与焦点目标 3:1。
- **路由**：保留正式 `#/chat`、`#/task` 及现有记录定位信息，根地址解析到对话。定义 `#/documents?tab=briefs` 为简报历史地址，旧 `#/briefs` 落到该地址。保留 `#/briefs/{id}`，`#/briefs/new` 有已确认资料时继续生成流程，无资料时进入选材。保留 `#/documents?doc=…`、Prompt、Skills 及已下线地址的既有处理。
- **交互**：窄屏常用控件命中区至少 44px。弹窗使用现有 Dialog 的键盘、焦点和关闭机制。内容区就近呈现加载、空、失败和重试状态。阅读返回时恢复对应筛选与滚动。纯装饰动效可跟随减少动态效果偏好停止。

## 文件归属与依赖

| 任务 | 文件和职责 | 依赖 |
| --- | --- | --- |
| 1 | `web/src/App.tsx` 管入口与交接，`features/workspace/{navigation.ts,WorkspaceNavigation.tsx,assistantTabs.tsx}` 管导航与模式，`index.css` 和 `components/ui/dialog.tsx` 管主题与弹窗。同步 PRD、路线图、协作指南的当前导航说明。 | 当前应用、现有组件 |
| 2 | `features/chat/ChatPage.tsx` 与 `features/tasks/TaskPage.tsx` 持有各自编辑和执行状态，`features/assistant/Controls.tsx` 承载共享控件，`workspace/handoff.ts` 保留一次性交接。 | 1 |
| 3 | `features/documents/{DocumentsPage.tsx,SourcePicker.tsx}` 管资料与选材，`features/briefs/{BriefPages.tsx,BriefComposer.tsx,useBriefHistory.ts}` 管历史与生成，`App.tsx` 管简报兼容入口。 | 1、2 |
| 4 | `features/{notes/NotesPage.tsx,prompts/PromptPage.tsx,skills/SkillsPage.tsx,settings/SettingsPage.tsx}` 优化各页布局和业务状态。 | 1、2 |
| 5 | 新建 `docs/testing/2026-12-03-assistant-first-acceptance.md`，记录全量回归、真实环境与待验项。 | 1–4 |

表中省略的前端路径前缀均为 `web/src/`。下文的 Vitest 相对路径以 `web/` 为根。

### Task 1：应用入口、语义主题与共享组件

**Files:** `web/src/App.tsx`、`web/src/index.css`、`web/src/features/workspace/{navigation.ts,WorkspaceNavigation.tsx,assistantTabs.tsx}`、`web/src/components/ui/{dialog.tsx,button.tsx}`。测试用 `App.test.tsx`、`WorkspaceNavigation.test.tsx`、`assistantTabs.test.ts`。现有 Dashboard 代码及测试仅在确认无剩余调用后随本任务清理。

**Interfaces:** 保留 `resolveWorkspaceRoute(path: string): string`、`assistantBase(path: string): "/chat" | "/task" | null`。根路径在路由解析阶段映射至 `/chat`，保留 query 并避免重复重定向。

- [ ] 在现有 App 与导航测试加根地址、四入口、旧下线链接以及 query 断言，例如 `expect(resolveWorkspaceRoute("/")).toBe("/chat")`、`expect(assistantBase("/task")).toBe("/task")`。根地址渲染 Chat，导航里没有独立工作台。
- [ ] 运行 `pnpm --dir web exec vitest run src/App.test.tsx src/features/workspace`，确认新增的根地址或导航断言在旧实现失败。
- [ ] 实现路由和壳层，搜索 Dashboard、HomeComposer、交接和「最近工作」的调用，迁移仍在使用的入口后撤下独立工作台。使用 Tailwind 断点共享四入口。弹窗统一标题、关闭按钮、滚动区域与按钮变体，同步 PRD、路线图和 AGENT.md 的当前导航文字，历史阶段记录保留。
- [ ] 复跑上述命令与 `pnpm --dir web build`。验证导航、焦点与窄屏历史结构可供后续任务使用。
- [ ] 聚焦提交 `feat: make assistant the default workspace entry`。

### Task 2：对话和任务体验

**Files:** `web/src/features/chat/{ChatPage.tsx,ChatPage.test.tsx}`、`web/src/features/tasks/{TaskPage.tsx,TaskPage.test.tsx,taskFlow.test.ts}`、`web/src/features/assistant/Controls.tsx`、`web/src/features/workspace/{assistantTabs.tsx,handoff.ts,handoff.test.ts}`。保留 `ChatPage` 和 `TaskPage` 的 `preview`、`initialGoal`、`initialSources` 及对应历史 ID 参数。

- [ ] 新增「切换对话/任务保留各自草稿与材料」「应用模板保留原草稿」「选词快捷键发送次数为零」「目录在规划确认片段、普通任务在执行确认片段」「拒绝执行后仍显示服务器接受的来源」断言。例：`expect(send).not.toHaveBeenCalled()`；历史回查断言计划、步骤、结果及来源可见。
- [ ] 运行 `pnpm --dir web exec vitest run src/features/chat src/features/tasks src/features/workspace/handoff.test.ts`，确认至少一项新交互断言在改动前失败，已通过的保留为回归。
- [ ] 以共享壳层承载两种模式。真实对话消息和任务列表用于历史。模式草稿分别保存，角色、技能和选材按需展开。复用现有执行、停止、错误重试、文件差异审批、归档与恢复流程，并继续读取后端的历史任务结果。执行中保持原有并发保护；失败保留计划与可重试状态。
- [ ] 复跑上述测试与构建。浏览器从空白页走到历史回查，验证快速切换、确认边界和窄屏主操作。
- [ ] 聚焦提交 `feat: refine chat and agent workflows`。

### Task 3：文档资料与简报

**Files:** `web/src/App.tsx`、`web/src/App.briefs.test.tsx`、`web/src/features/documents/{DocumentsPage.tsx,DocumentsPage.test.tsx,SourcePicker.tsx}`、`web/src/features/briefs/{BriefPages.tsx,BriefComposer.tsx,useBriefHistory.ts}`。

**Interfaces:** 将 `#/documents?tab=briefs` 纳入资料页签状态，保留 `focusDocument` 与 `onContinue` 的资料预览及一次性交接；`briefsRedirectTarget(route: string, confirmedCount: number): string | undefined` 继续用于兼容落点。

- [ ] 在 `App.briefs.test.tsx` 加 `expect(briefsRedirectTarget("/briefs", 0)).toBe("/documents?tab=briefs")`、`expect(briefsRedirectTarget("/briefs/new", 0)).toBe("/documents")`、`expect(briefsRedirectTarget("/briefs/new", 1)).toBeUndefined()`，验证具体 ID 不变。资料测试覆盖目录管理触发器、已归档但源不可用及失败重试。浏览器任务补 375px 真实目录操作和刷新检查。
- [ ] 运行 `pnpm --dir web exec vitest run src/App.briefs.test.tsx src/features/documents src/features/briefs`，确认旧简报落点断言失败。
- [ ] 用共享内容面板整合资料列表与预览。让新建、改名和删除目录从窄屏可达，保留一级目录、未分类、重新关联和删除确认语义。简报历史页签读取 URL，列表返回保持筛选和滚动，生成沿用片段确认、流式结果、取消和下载。更新历史页对深链、失效来源和加载失败的呈现。
- [ ] 复跑上述命令与构建。用临时目录测试删除前后资料仍可查，检查 PDF/Markdown 预览、来源确认、预设 ID 和真实历史刷新。
- [ ] 聚焦提交 `feat: refine document and brief navigation`。

### Task 4：随记、Prompt、Skills、设置

**Files:** `web/src/features/{notes/NotesPage.tsx,prompts/PromptPage.tsx,skills/SkillsPage.tsx,settings/SettingsPage.tsx}` 及同目录现有 `*Page.test.tsx`。复用 Notes 的离开守卫、Prompt 变量渲染、Skills 导入预览与设置保存逻辑。

- [ ] 各页加代表性断言：空随记只有一个新建按钮，取消离开保留原标题与正文；模板变量应用后保留原草稿；技能导入取消或校验失败保留已有项；设置保存失败保留编辑值。随记和设置验证快捷键、焦点顺序与可访问名称。
- [ ] 运行 `pnpm --dir web exec vitest run src/features/notes src/features/prompts src/features/skills src/features/settings`，确认新增的布局或交互预期能检出旧设计的缺口。
- [ ] 统一列表、分区、编辑和确认层级。窄屏选择一项后可直接到详情。Prompt 保留变量预览与插入，Skills 保留导入预览、导出、删除及角色绑定。设置按现有能力分组，保存反馈随对应区域显示，密钥显示操作有明确名称。
- [ ] 复跑上述测试与构建。浏览器检查窄屏下从助手进入模板与技能、取消离开随记，以及设置失败后重试。
- [ ] 聚焦提交 `feat: refine notes assets and settings pages`。

### Task 5：全站验收

**Files:** 新建 `docs/testing/2026-12-03-assistant-first-acceptance.md`。

- [ ] 运行 `pnpm --dir web exec vitest run` 和 `pnpm --dir web build`。要求退出码为 0，记录执行日期、提交、结果与跳过项。
- [ ] 使用 README 的启动方式和隔离工作区，在 1440×900、768×900、375×900、667×375 检查八个活动入口。记录截图和可复现步骤，验证 44px 命中区、键盘可达、Esc/focus 复位、IME、长正文、无横向溢出和旧地址兼容。
- [ ] 用现有服务检查 Chat 发送、Agent 计划至结果与文件变更确认、简报生成与刷新、目录和随记持久化。真实模型验证受凭据或授权限制时，记录未验证场景及原因。
- [ ] 汇总验收矩阵，每个回归点记录证据及状态，阻断性回归回到对应任务修复并复测。
- [ ] 聚焦提交 `docs: record assistant-first redesign acceptance`。
