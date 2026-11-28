# mini-paw 前端页面重构开发计划

> 实施时使用 superpowers:subagent-driven-development 或 superpowers:executing-plans，按复选框逐项交付。

**Goal**　按定稿重构全站视觉和导航，重点交付工作台、AI 助手与求职管理，并保留现有业务入口和操作。

**Architecture**　以现有 hash 路由、页面组件和业务控制器为基础。先落地全局视觉变量和导航，再逐页改造内容布局。用既有 API 和组件接通原型中的操作。

**Tech Stack**　React、TypeScript、Vite、shadcn/ui、Tailwind CSS、Lucide、pnpm、Vitest。

**Spec**　[UI 重构规范](../../design/ui-redesign-spec.md) · [交互预览](../../design/redesign-preview.html)

## 全局约束

- 以规范确定生产路由、设计值与业务范围，以 HTML 预览对照布局、层次和状态样式。预览专用切页按钮、Tokens 展示页、样本公司和固定数字仅用于设计核对。
- 冷雾背景 `#EAF0F6`，正文 `#162032`，辅助文字 `#5C6B80`，主色渐变 `#3B527E → #263859`，Hero 渐变 `#3B527E → #1E2E4A`。卡片使用 80% 白色与 `blur(16px)`，关键正文在实际背景上达到 4.5:1。状态同时显示文字。
- 外框圆角 28px，主卡 22–24px，内部列表项和输入框 16px，胶囊 9999px。使用系统字体、中文优先 PingFang SC，时间、字数与统计采用等宽数字。
- 保留业务路由、请求契约、数据操作、错误恢复、确认外发与未保存内容离开保护。保持 `?preview=1` 使用本地样例且不请求 API。
- 桌面使用 76px 图标轨与顶部二级胶囊。视口 ≤1024px 使用可键盘操作的模块选择器和横向可滚动的二级导航，主内容单列。表格可在自身容器滚动，整页避免横向溢出。
- 每项验证后只提交该项文件。前端执行 `pnpm --dir web exec vitest run` 和 `pnpm --dir web build`，浏览器按任务验收。范围以现有前端与接口为基线，指标字段见各任务。

## 重点复核场景

1. 直接打开带查询参数的 GitHub 子视图、旧集成链接、简报或岗位详情，模块和胶囊定位正确。覆盖 Task 1。
2. 窄屏及导航偏好关闭后，仍可操作可见模块，浏览器前进后退和离开确认有效。覆盖 Task 1。
3. 时间戳缺失、零记录、上游失败和未加载状态不会误显示为真实 KPI。覆盖 Task 2、4。
4. Chat 与 Agent 中打开选材后取消或移除片段，右栏和实际发送内容一致。覆盖 Task 3。
5. 同一岗位多条投递或跟进时，选中详情与表格摘要对应，取消删除保留记录。覆盖 Task 4。

## Task 1 · 视觉变量与双层导航

**文件**　修改 `web/src/index.css`、`web/src/App.tsx`、`web/src/features/workspace/navigation.ts`，新增 `web/src/features/workspace/WorkspaceNavigation.tsx` 和相邻路由测试。

**契约**　导航读取现有 `getPage(path)` 与路由表。新增导航组件接收当前路径、求职与消息流可见偏好及收藏数量。渲染标准 hash 链接和当前项的 `aria-current`，沿用 `acceptHashChange` 与路由切换后的焦点行为。

- [ ] 补充路由断言。访问 `/briefs/new`、`/briefs/{id}` 高亮简报，`/jobs/{id}` 高亮求职，`/jobs/resumes` 高亮简历，`/connections/github?view=notifications` 高亮 GitHub，旧 `/connections/platforms` 进入设置的集成区。现有 Chat 和 Agent 都能直接到达。
- [ ] 在全局语义变量及现有工作区样式落地规范，提供玻璃卡片和深海 Hero 样式。减少旧暖色硬编码。实现五组图标轨及当前组的二级胶囊，保留求职和消息流显隐偏好及收藏数量。设置固定在轨底。
- [ ] 顶栏搜索先实现本地页面名称与关键词跳转，使用「搜索页面」提示。通知铃铛跳转消息流，偏好隐藏该入口时仍可由明确的通知入口打开。状态徽章依据现有健康检查，加载与失败有各自提示。
- [ ] 运行 workspace 测试及构建。在桌面与 375px 测全部模块、Tab/Enter、返回键、焦点与表单离开保护。通过后提交。

## Task 2 · 工作台 Bento 与行动栏

**文件**　修改 `web/src/features/dashboard/Dashboard.tsx`、`Dashboard.test.tsx` 和 `web/src/index.css`。

**契约**　延用 `Dashboard({ briefs, preview })`。数据复用资料、简报、GitHub 摘要和现有提醒请求。快捷入口复用现有 Chat 草稿交接、文件输入、简报新建及随记编辑器。

- [ ] 扩展工作台测试，覆盖四个快捷操作的实际目标、已到期与即将到来的分组、预览零请求及 GitHub 不可用提示。
- [ ] 将中央 8 列和行动区 4 列接入实际数据。Hero 的「问 AI」保留指令交接与资料确认提示。资料／简报计数和最近记录使用现有状态与时间。索引状态按已归档资料的实际可用性展示。GitHub 区提供通知、热榜与连接设置入口。
- [ ] 将原型的「专注节奏」实现为「近 7 天简报产出」，按本地日期汇总现有已完成简报时间，时间缺失的记录不参与统计。数据未加载用占位，读取失败说明原因，有效空结果显示 0。
- [ ] 右区安排本地工作站名片、记随记、传资料、新简报、问 AI 及提醒时间线。保留上传验证、随记草稿保护、创建提醒与标记完成，文件区支持现有选择文件和拖拽。隐私文案使用「仅发送你确认的片段」。
- [ ] 运行 Dashboard 测试及构建。用样例和本地测试资料核对 URL、刷新、错误、窄屏顺序及四个快捷入口，通过后提交。

## Task 3 · AI 对话、Agent 与确认资料栏

**文件**　修改 `web/src/features/chat/ChatPage.tsx`、`web/src/features/tasks/TaskPage.tsx`、`web/src/features/assistant/Controls.tsx`、`web/src/features/workspace/assistantTabs.tsx` 及现有 Chat、Task 页面测试。

**契约**　保留 ChatPage、TaskPage 与 SourcePickerModal 接口。新增共享确认资料栏，接收已确认片段及现有选择动作。内容由页面原状态导出，字符数取提交时使用的片段文本。

- [ ] 增加用例确认空状态、确认资料后的名称和字符数、取消选材、移除片段，以及 Agent 执行阶段的资料绑定。保留现有角色、模型、思考程度、Prompt、会话历史、流式和停止行为断言。
- [ ] 接入 8:4 助手布局、深蓝用户气泡和玻璃回复。窄屏把资料区放入可展开区域。页内页签继续区分 AI 对话和 Agent，保留已有 URL 与草稿交接。
- [ ] Chat 展示本轮确认片段。Agent 在审阅和执行阶段显示本次选材，规划态解释发送范围。选择、移除与发送沿用现有控制器，资料卡只读派生，已完成历史按其现有数据展示。
- [ ] 运行 chat/tasks/workspace 测试及构建。浏览器验证 Chat 完成一轮与 Agent 规划、资料确认、执行、停止、历史回查，核对外发提示及键盘操作，通过后提交。

## Task 4 · 求职管理 KPI 与表格

**文件**　修改 `web/src/features/careers/JobBoard.tsx`、`Jobs.tsx`、`Resumes.tsx` 相关布局及页面测试，按需扩展现有提醒读取。沿用 `web/src/features/careers/api.ts` 类型。

**契约**　表格呈现公司／岗位、当前阶段、简历版本、下次跟进和操作。简历列使用现有岗位数据中的简历标签及版本引用，详情继续显示投递时绑定的快照。下次跟进用现有提醒列表按 job_id 归组，取最早未完成的跟进，避免逐行单独请求。

- [ ] 增加 fixture 覆盖多阶段、多提醒、无简历和缺失数据，验证筛选后详情仍对应当前记录。浏览器用例覆盖新建、编辑、取消删除与确认删除。
- [ ] 增加四枚 KPI。进行中取待投递、已投递、面试中；面试中按状态计数；本周待跟进取本地周一至下周一之前的未完成求职跟进；简历数取已保存的版本。每个 KPI 区分加载失败与真实零值。
- [ ] 用现有 Table 和玻璃容器呈现岗位列表，保留搜索、阶段筛选、登记、编辑、删除、详情及简历建议。窄屏采用可滚动表格与下方操作区，长标题可换行。简历版本页应用同一视觉和反馈样式。
- [ ] 运行 careers 相关测试和构建，核对带简历快照与提醒的样例，确认历史投递仍能打开对应快照，通过后提交。

## Task 5 · 其余页面统一与发布验收

**文件**　检查 `web/src/index.css` 与现有 `features/briefs/`、`documents/`、`daily/`、`notes/`、`prompts/`、`skills/`、`collections/`、`feed/`、`trending/`、`github/`、`settings/` 中各入口的页面组件。新增验收记录 `docs/testing/2026-11-28-frontend-redesign-acceptance.md`。

- [ ] 利用全局变量和现有组件统一页面标题、侧面板、卡片、表格、表单、弹窗及空／加载／错误状态。逐页清理影响新版色彩的旧样式，保留独有的阅读和操作布局。
- [ ] 用 1440px、1024px、768px、375px 对照预览与规范，记录工作台、AI 助手、求职管理截图，核对所有现存路由、长内容、键盘焦点、滚动范围和对比度。预览稿与真实页面的差异按本计划确认。
- [ ] 执行全量 Vitest 与前端构建，记录实际通过数。浏览器回归至少覆盖文档导入后交给 Chat 或简报、简报回查、随记保存、Prompt 使用、Skill 导入、GitHub 与集成设置、消息流及求职流程。涉及真实模型或 GitHub 授权的用例按证据记录通过、失败或阻塞。
- [ ] 核对所有高影响交互及数据回归已验收后提交。验收记录附检查版本、尺寸、截图位置和待复验项。
