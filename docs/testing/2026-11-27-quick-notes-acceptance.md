# 随记功能验收记录（Task 2 · 随记页与工作台快捷入口）

日期：2026-11-27　分支：`feat/quick-notes`　提交：`318689d feat: add the notes page and quick capture`

## 自动化证据

### 前端（vitest，无 jsdom：控制器单测 + renderToStaticMarkup 静态断言）

- `pnpm --dir web exec vitest run src/features/notes src/features/dashboard` → **4 files / 32 passed**
  - `notesFlow.test.ts`（12 项）：换搜索词后迟到响应被 seq 丢弃；加载更多追加、新搜索重置回第 1 页；加载更多失败保留已加载条目并单独报错；保存失败保留草稿并显示服务端消息，重试成功后关闭弹窗、出通知、按当前搜索词刷新第 1 页；保存中重复提交只发一次请求；空白正文本地拦截不发请求；干净草稿直接关、脏草稿关时确认「丢弃未保存的内容？」，继续编辑保留输入，丢弃后关闭；草稿改回基线后 dirty 复位不再拦截；编辑先取详情、保存走 PUT 且标题去空格；删除失败条目与对话框保留可重试，成功后移除并出通知，删除中重复点击只发一次；阅读视图失败保留 readingId 供重试；beforeunload 守卫的唯一输入（dirty）随草稿翻转。
  - `NoteEditor.test.tsx` / `NotesPage.test.tsx`：标题可选（maxLength 120，无 aria-required）、正文 aria-required（maxLength 20000）、表单 `noValidate`、服务端错误 `role="alert"` 且输入保留、保存中锁全部按钮；丢弃确认含「继续编辑 / 丢弃」；删除确认按「标题或摘要」命名、失败 `role="alert"`、删除中锁定；空列表 / 无匹配 / 加载中 / 失败重试 / 加载更多各状态；阅读区复用 `SafeMarkdown`：原始 HTML 被丢弃、远程图片以 `[图片：alt]` 呈现；**预览模式零控制器构建（vi.mock createNotesFlow）+ 零 fetch**，示例随记渲染、变更按钮禁用。
  - `Dashboard.test.tsx`：预览下 createGithubCard 与 createNotesFlow 均 **不构建**、零 fetch，「快速记录」按钮照常渲染；live 模式构建一次 notesFlow，且 deps.createNote 与随记页用的 `notesApi.createNote` 是同一函数（同一条 POST 链路）。
- 全量 `pnpm --dir web exec vitest run` → **35 files / 245 passed**（基线 219 + 新增 26）
- `pnpm --dir web build`（含 `tsc --noEmit`）→ 通过

### 后端（未改动，回归确认）

- `uv run pytest -q` → **539 passed**（HEAD `5803b44` 基线即为 539：Task 1 报告记录 538 + 边界补充提交 1；任务书写的 541 有出入，已核对无遗漏）

### API 往返（临时数据库的 dev test client，不触真实 DB）

`POST create → GET list（按 updated_at 降序）→ GET list?q=中文 → GET list?q=%_\（通配符按普通字符）→ GET detail → PUT 修改 → 按新正文搜索命中 → DELETE 204 → 列表更新 → DELETE 404（找不到该随记。）→ POST 空白正文 422`，全部符合契约；`Cache-Control: no-store` 响应头确认。

## 待人工浏览器走查（ brief 检查单）

- [ ] 工作台「快速记录」无标题新建：写正文即保存，弹窗关闭并出现「已保存随记。」与「前往随记查看 →」
- [ ] 侧栏「工作区 → 随记」回查刚保存的随记（列表第一位，无标题显示正文首行摘要）
- [ ] 中文搜索（标题与正文各试一例；回车或移开焦点提交；改词后从第 1 页开始）
- [ ] 编辑：修改正文保存后列表与阅读区更新，更新时间刷新
- [ ] 取消丢弃：编辑有改动后按「取消」/Escape → 「丢弃未保存的内容？」；「继续编辑」保留输入，「丢弃」关闭；浏览器刷新出现原生离开提示
- [ ] 刷新页面后随记仍在（本机 SQLite 长期保留）
- [ ] 取消删除（列表不变）与确认删除（条目移除）
- [ ] 窄屏：列表/阅读单列堆叠，弹窗宽度 `sm:max-w-lg` 不溢出
- [ ] 键盘：搜索框、新建、列表打开/编辑/删除（aria-label 可达）、弹窗内 Tab 顺序、Escape 关闭路径
- [ ] 保存失败反馈：空正文提交仅出现「请填写正文。」（不发请求）；接口错误显示服务端消息且输入保留
- [ ] Markdown 预览：标题/列表/加粗渲染正常，原始 HTML 被忽略，远程图片显示为 `[图片：alt]`

## 已知边界（记录在案）

- 搜索为「回车 / 移开焦点」提交（无 300ms 防抖），输入框 placeholder 已向用户说明。
- 弹窗式编辑器不拦站内路由离开（App 切页会卸载页面组件）；浏览器关闭/刷新的原生提示仅在草稿 dirty 时挂载（`beforeunload`），由控制器 dirty 断言钉住（无 jsdom 无法直接测 DOM 事件注册）。
- base-ui Dialog 内容走 Portal，`renderToStaticMarkup` 渲染不出；静态断言针对导出的弹窗内容组件（`NoteEditorFields` / `NoteEditorConfirm` / `DeleteNoteConfirm`），并已在测试内注释说明。
